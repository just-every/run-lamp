import { z } from "zod";
import { ToolRefusal, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { ComponentsService } from "../features/components/service";
import { COMPONENT_STATES, INCIDENT_LIFECYCLES } from "../shared/domain";
import { ulidSchema } from "../shared/ids";
import { requireOperatorAction, standard } from "./catalogue-schema";
import { allowIncidentOperation } from "./incident-drafts";
import { incidentProgress, publishedHistory } from "./incident-history.repository";
import { readInput, revision, schema } from "./incident-inputs";
import { withReadEffect } from "./read-effect";

const cursor = z.strictObject({ incident_id: ulidSchema, published_at: z.iso.datetime(), update_id: ulidSchema });
const input = z.strictObject({ cursor: cursor.optional(), limit: z.number().int().min(1).max(50).optional() });
const lifecycle = z.enum(INCIDENT_LIFECYCLES);
const state = z.enum(COMPONENT_STATES);
const update = z.strictObject({
  id: ulidSchema, published_at: z.string(), lifecycle, body: z.string(), affected_audience: z.string(),
  what_still_works: z.string(), details: z.string(), next_update_at: z.string().nullable(), corrects_update_id: ulidSchema.nullable(),
  component_changes: z.array(z.strictObject({
    component_id: ulidSchema.nullable(), name: z.string(), previous_state: state, new_state: state,
  })),
});
const incident = z.strictObject({
  id: ulidSchema, title: z.string(), reference: z.string(), lifecycle, opened_at: z.string(), resolved_at: z.string().nullable(),
  components: z.array(z.strictObject({ id: ulidSchema.nullable(), name: z.string() })), updates: z.array(update),
});

export function incidentHistoryTool(components: ComponentsService): ToolDefinition {
  const pages = new WeakMap<Record<string, unknown>, Awaited<ReturnType<typeof publishedHistory>>>();
  return withReadEffect({
    name: "lamp.incidents.list", title: "List published incident history",
    description: "Read public incidents in ID order, with oldest updates first. Pass next_cursor as cursor until null. Append updates by incident ID across pages. Limit counts updates (1–50, default 20).",
    scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["AGENT-008"], untrusted: true,
    inputSchema: schema(input),
    outputSchema: z.toJSONSchema(z.strictObject({ incidents: z.array(incident), next_cursor: cursor.nullable() })),
    async classify(args, ctx) {
      requireOperatorAction(ctx, "GET", "incidents");
      const { limit, cursor } = readInput(input, args);
      const page = await publishedHistory(ctx.db, components, limit ?? 20, cursor);
      pages.set(args, page);
      return [{ class: "standard", facts: { measure: page.incidents.reduce((n, row) => n + row.updates.length, 0) } }];
    },
    async run(args, ctx) {
      requireOperatorAction(ctx, "GET", "incidents");
      const result = pages.get(args);
      if (!result) throw new ToolRefusal("read_plan_missing");
      return { result };
    },
  });
}

const inspect = input.extend({ id: ulidSchema });
const progress = incident.omit({ title: true, components: true }).extend({
  state: z.enum(["intake", "active", "resolved"]),
  revision: revision.nullable(),
  next_cursor: cursor.nullable(),
});

export function incidentInspectTool(components: ComponentsService): ToolDefinition {
  return withReadEffect({
    name: "lamp.incidents.inspect", title: "Follow an incident from alert to resolution",
    description: "Read an untouched alert intake for its author or follow one public incident by ID. Use revision to draft, and updates[].id for reach. Pass next_cursor as cursor until null. Requires a drafting role.",
    scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["INTAKE-002", "AGENT-008"], untrusted: true,
    inputSchema: schema(inspect), outputSchema: z.toJSONSchema(progress),
    target(args) {
      return { kind: "incident", id: readInput(inspect, args).id };
    },
    classify(_args, ctx) {
      allowIncidentOperation(ctx.person);
      return [standard];
    },
    async run(args, ctx) {
      allowIncidentOperation(ctx.person);
      const { id, limit, cursor } = readInput(inspect, args);
      if (cursor && cursor.incident_id !== id) throw new ToolRefusal("invalid_arguments");
      const current = await incidentProgress(ctx.db, id, ctx.person.id);
      if (!current) throw new ToolRefusal("incident_not_found");
      if (current.state === "intake") return { result: { ...current, updates: [], next_cursor: null } };
      const page = await publishedHistory(ctx.db, components, limit ?? 20, cursor, id);
      return { result: { ...current, updates: page.incidents[0]?.updates ?? [], next_cursor: page.next_cursor } };
    },
  });
}
