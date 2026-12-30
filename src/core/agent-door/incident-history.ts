import { z } from "zod";
import type { ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { ComponentsService } from "../features/components/service";
import { COMPONENT_STATES, INCIDENT_LIFECYCLES } from "../shared/domain";
import { ulidSchema } from "../shared/ids";
import { requireOperatorAction, standard } from "./catalogue-schema";
import { drafts, type OperatorRole } from "../features/operators/permissions";
import { checkedWindow, coverage, historyWindow, pageLimit, timing } from "./history-window";
import { incidentProgress, openPublicIncidents, pendingDraft, publishedHistory } from "./incident-history.repository";
import { readInput, revision, schema } from "./incident-inputs";
import { refusal } from "./refusals";

const cursor = z.strictObject({ incident_id: ulidSchema, published_at: z.iso.datetime(), update_id: ulidSchema });
const listCursor = cursor.extend({ window: historyWindow.optional() });
const input = z.strictObject({ window: historyWindow.optional(), cursor: listCursor.optional(), limit: pageLimit });
const lifecycle = z.enum(INCIDENT_LIFECYCLES);
const state = z.enum(COMPONENT_STATES);
const update = z.strictObject({
  id: ulidSchema, published_at: z.string(), lifecycle, body: z.string(), affected_audience: z.string(),
  what_still_works: z.string(), details: z.string(), next_update_at: z.string().nullable(), corrects_update_id: ulidSchema.nullable(),
  component_changes: z.array(z.strictObject({
    component_id: ulidSchema.nullable(), name: z.string(), previous_state: state, new_state: state, remaining_state: state.optional(),
  })),
});
const incident = z.strictObject({
  id: ulidSchema, title: z.string(), reference: z.string(), lifecycle, opened_at: z.string(), resolved_at: z.string().nullable(),
  components: z.array(z.strictObject({ id: ulidSchema.nullable(), name: z.string() })), updates: z.array(update),
});

const listedIncident = incident.extend({
  updates: z.array(update.extend({
    timing: timing.optional(), is_retroactive: z.boolean().optional(), public_url: z.string().optional(),
    recorded_at: z.string().optional(), updated_at: z.string().optional(),
  })),
});

export function incidentHistoryTool(components: ComponentsService, publicOrigin: string): ToolDefinition {
  const pages = new WeakMap<Record<string, unknown>, Awaited<ReturnType<typeof publishedHistory>>>();
  return {
    name: "lamp.incidents.list", title: "List published incident history",
    description: "Read public incidents in ID order, oldest updates first. Optional window selects one component’s public timeline by published_at (UTC) plus prior unresolved context. Check is_retroactive, recorded_at and updated_at before citing backdated or edited entries. remaining_state is what other problems left when this incident ended. Parent lifecycle and resolution are current. Repeat window with next_cursor as cursor until null. Limit counts updates (1–50, default 20).",
    scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["AGENT-008"], untrusted: true,
    inputSchema: schema(input),
    outputSchema: z.toJSONSchema(z.strictObject({ incidents: z.array(listedIncident), next_cursor: listCursor.nullable(), coverage: coverage.optional() })),
    async classify(args, ctx) {
      requireOperatorAction(ctx, "GET", "incidents");
      const { limit, cursor, window } = readInput(input, args);
      const scope = checkedWindow(window, cursor);
      const page = await publishedHistory(ctx.db, components, limit ?? 20, cursor, scope && { window: scope, publicOrigin });
      pages.set(args, page);
      return [{ class: "standard", facts: { measure: page.incidents.reduce((n, row) => n + row.updates.length, 0) } }];
    },
    async run(args, ctx) {
      requireOperatorAction(ctx, "GET", "incidents");
      const result = pages.get(args);
      if (!result) throw refusal("read_plan_missing");
      return { result };
    },
  };
}

const inspect = z.strictObject({ cursor: cursor.optional(), limit: pageLimit, id: ulidSchema });
const progress = incident.omit({ title: true, components: true }).extend({
  state: z.enum(["intake", "active", "resolved"]),
  revision: revision.nullable(),
  next_cursor: cursor.nullable(),
  /** Set for an alert intake: open public notices that already name one of its components. */
  open_public_incidents: z.array(z.strictObject({ id: ulidSchema, reference: z.string() })).optional(),
  /** Why revision is null: a saved draft is waiting on this public incident. */
  pending_draft: z.strictObject({
    revision: revision.nullable(), author: z.enum(["your_operator", "another_operator"]),
    scheduled_publish_at: z.string().nullable(), agent_may_replace: z.boolean(), reason: z.string(),
  }).optional(),
});

export function incidentInspectTool(components: ComponentsService): ToolDefinition {
  return {
    name: "lamp.incidents.inspect", title: "Follow an incident from alert to resolution",
    description: "Read an untouched alert intake for its author or follow one public incident by ID. Use revision to draft, and updates[].id for reach. For an intake, open_public_incidents lists any notices already open on its components. If one covers the same problem, update it instead of declaring a second notice. Pass next_cursor as cursor until null. Only drafting roles can inspect their own untouched intake or obtain a revision. When a saved draft is waiting, revision is null and pending_draft says whose it is and whether you may replace it.",
    scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["INTAKE-002", "AGENT-008"], untrusted: true,
    inputSchema: schema(inspect), outputSchema: z.toJSONSchema(progress),
    target(args) {
      return { kind: "incident", id: readInput(inspect, args).id };
    },
    classify(_args, ctx) {
      requireOperatorAction(ctx, "GET", "incidents");
      return [standard];
    },
    async run(args, ctx) {
      requireOperatorAction(ctx, "GET", "incidents");
      const { id, limit, cursor } = readInput(inspect, args);
      if (cursor && cursor.incident_id !== id) throw refusal("invalid_arguments");
      const current = await incidentProgress(ctx.db, id, ctx.person.id);
      const drafting = drafts(ctx.person.role as OperatorRole);
      if (!drafting) {
        if (!current || current.state === "intake") throw refusal("native_permission_required");
        current.revision = null;
      }
      if (!current) throw refusal("incident_not_found");
      if (current.state === "intake") {
        const open = await openPublicIncidents(ctx.db, id);
        return { result: { ...current, updates: [], next_cursor: null, ...(open.length && { open_public_incidents: open }) } };
      }
      const page = await publishedHistory(ctx.db, components, limit ?? 20, cursor, { incidentId: id });
      const draft = drafting && current.revision === null ? await pendingDraft(ctx.db, id, ctx.person.id) : null;
      return { result: { ...current, updates: page.incidents[0]?.updates ?? [], next_cursor: page.next_cursor, ...(draft && { pending_draft: draft }) } };
    },
  };
}
