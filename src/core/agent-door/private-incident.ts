import type { EffectGuard } from "../../../modules/agent-door/effect-types.ts";
import { lampPrincipalGuard } from "./effect-authority";
import { z } from "zod";
import { ToolRefusal, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { IncidentsService } from "../features/incidents/service.ts";
import { COMPONENT_STATES, INCIDENT_LIFECYCLES } from "../shared/domain.ts";
import { ulidSchema } from "../shared/ids.ts";
import { publicIncident, waitingDrafts } from "./incident-history.repository";
import { withReadEffect } from "./read-effect";
import { alertDraft } from "./uptime-monitors.repository";
import { draftEvidence, withGuard } from "./draft-evidence";
import { emptyInput, standard } from "./catalogue-schema.ts";
import { allowIncidentOperation } from "./incident-drafts.ts";
import { readInput, revision, schema } from "./incident-inputs.ts";

const readDraft = z.strictObject({ id: ulidSchema });
const discardDraft = readDraft.extend({ revision });
const readResult = z.strictObject({
  id: ulidSchema,
  revision,
  title: z.string(),
  body: z.string(),
  lifecycle: z.enum(INCIDENT_LIFECYCLES),
  next_update_at: z.string().nullable(),
});

const draftLimit = 50;
const waiting = z.strictObject({
  total: z.number().int().nonnegative(),
  drafts: z.array(z.strictObject({
    id: ulidSchema, reference: z.string(), revision, opened_at: z.string(),
    opened_by_alert: z.boolean(), published_updates: z.number().int().nonnegative(),
    components: z.array(z.strictObject({ id: ulidSchema.nullable(), name: z.string(), state: z.enum(COMPONENT_STATES) })),
  })),
});

const draftsTool = withReadEffect({
  name: "lamp.incidents.drafts",
  title: "List incident drafts waiting for you",
  description: "Find the draft an alert opened, or a draft you saved, with the ID and revision that lamp.incidents.draft needs. Check this before drafting a new incident, because publishing the alert's own draft keeps the incident linked to its monitor. Newest first, up to 50, with the total. An alert's title and other operators' drafts are not listed.",
  scope: "lamp:read",
  readOnly: true,
  classes: ["standard"],
  clauses: ["INTAKE-002", "AGENT-008"],
  untrusted: true,
  inputSchema: emptyInput,
  outputSchema: z.toJSONSchema(waiting),
  classify(_args, ctx) {
    allowIncidentOperation(ctx.person);
    return [standard];
  },
  async run(_args, ctx) {
    allowIncidentOperation(ctx.person);
    return { result: await waitingDrafts(ctx.db, ctx.person.id, draftLimit) };
  },
});

export function privateIncidentTools(incidents: IncidentsService): ToolDefinition[] {
  const load = async (id: string, ctx: ToolContext) => {
    const draft = await incidents.findPrivateDraft(id, ctx.person.id);
    if (!draft) throw new ToolRefusal("incident_not_found");
    return draft;
  };
  /** Say why an incident that lamp.incidents.inspect shows this caller is not a private draft. */
  const undiscardable = async (id: string, ctx: ToolContext): Promise<never> => {
    if (!ctx.scopes.includes("lamp:read")) throw new ToolRefusal("incident_not_found");
    const alert = await alertDraft(ctx.db, id, ctx.person.id);
    if (alert) throw new ToolRefusal("incident_opened_by_alert", undefined, { reason: alert.lifecycle === "Resolved"
      ? "An alert opened this draft and it closed when the alert recovered. It was never public and needs nothing more."
      : "An alert opened this draft, so it stays with that alert. It is not public, and it closes by itself when the alert recovers. A person can delete it in Lamp." });
    if (await publicIncident(ctx.db, id)) throw new ToolRefusal("incident_not_found", undefined, {
      reason: "This incident is already public, so there is no private incident to discard. To close it, draft an update with lifecycle Resolved and use lamp.incidents.resolve.",
    });
    throw new ToolRefusal("incident_not_found");
  };
  const draftRevision = (draft: { id: string }) => `${draft.id}:0`;
  const discard = async (args: Record<string, unknown>, ctx: ToolContext) => {
    allowIncidentOperation(ctx.person, true);
    const input = readInput(discardDraft, args);
    const saved = await incidents.findPrivateDraft(input.id, ctx.person.id) ?? await undiscardable(input.id, ctx);
    if (draftRevision(saved) !== input.revision) throw new ToolRefusal("revision_conflict");
    return saved;
  };
  const read = async (args: Record<string, unknown>, ctx: ToolContext,
    guard?: EffectGuard) => {
    allowIncidentOperation(ctx.person);
    const draft = await incidents.findPrivateDraft(readInput(readDraft, args).id, ctx.person.id, guard);
    if (!draft) throw new ToolRefusal("incident_not_found");
    return { result: {
      id: draft.incidentId, revision: draftRevision(draft), title: draft.title,
      body: draft.customerImpact, lifecycle: draft.lifecycle, next_update_at: draft.nextUpdateAt,
    } };
  };
  return [draftsTool, {
    name: "lamp.incidents.read",
    title: "Read a private incident draft",
    description: "Read your own unpublished, unscheduled incident draft by ID.",
    scope: "lamp:read",
    readOnly: true,
    classes: ["standard"],
    clauses: ["AGENT-008"],
    inputSchema: schema(readDraft),
    outputSchema: z.toJSONSchema(readResult),
    target(args) {
      return { kind: "incident", id: readInput(readDraft, args).id };
    },
    classify(_args, ctx) {
      allowIncidentOperation(ctx.person);
      return [standard];
    },
    effectPolicy: {
      surfaces: ["lamp.incidents.read.private"],
      async prepare(args, ctx) {
        const { result } = await read(args, ctx);
        return { surfaceId: "lamp.incidents.read.private", surface: "business-tool", operation: "ordinary", complete: true,
          effects: [{kind:"internal"}], evidence: { incident: result.id, revision: result.revision } };
      },
      execute(args, ctx, fence) {
        return read(args, ctx, withGuard(lampPrincipalGuard(ctx, fence), {sql: "d.id||':0'=?", values:[String(fence.plan.evidence.revision)]}));
      },
    },
    run: read,
  }, {
    name: "lamp.incidents.discard",
    title: "Discard a private incident draft",
    description: "Discard your own unpublished, unscheduled incident at its current revision without notifying anyone. A draft that an alert opened cannot be discarded here. It closes by itself when the alert recovers.",
    scope: "lamp:draft",
    readOnly: false,
    classes: ["destructive"],
    clauses: ["INCIDENT-012", "AGENT-008"],
    inputSchema: schema(discardDraft),
    outputSchema: z.toJSONSchema(z.strictObject({ id: ulidSchema, discarded: z.literal(true) })),
    target(args) {
      return { kind: "incident", id: readInput(discardDraft, args).id };
    },
    async classify(args, ctx, completed) {
      allowIncidentOperation(ctx.person, true);
      if (completed) return [...completed];
      await discard(args, ctx);
      return [{ class: "destructive", facts: { measure: 1 } }];
    },
    effectPolicy: {
      surfaces: ["lamp.incidents.discard.authored-private"],
      async ownerResponse(args, ctx, owner) {
        // Only the named native owner may decide an original discard of their own private draft.
        if (!owner.active || owner.role !== "owner" || owner.id !== ctx.person.id ||
          !ctx.scopes.includes("lamp:draft") || !ctx.consent || !ctx.clientId || !ctx.grant) return null;
        const draft = await discard(args, ctx);
        const current = await draftEvidence(ctx.db, draft.incidentId, draft.id, owner.id);
        return lampPrincipalGuard(ctx, withGuard(current.guard, {
          sql: `EXISTS(SELECT 1 FROM lamp_sign_in_owner o JOIN bs_settings b
            WHERE o.id=? AND b.singleton=1 AND b.owner_id=? AND b.stopped=0)`,
          values: [owner.id, ctx.grant.subject],
        }));
      },
      async prepare(args, ctx) {
        const draft = await discard(args, ctx);
        const current = await draftEvidence(ctx.db, draft.incidentId, draft.id, ctx.person.id);
        return { surfaceId: "lamp.incidents.discard.authored-private", surface: "business-tool",
          operation: "ordinary", complete: true, evidence: { revision: draftRevision(draft), draft: current.digest },
          effects: [{ kind: "remove", retention: "sole-copy",
            removingResource: `${ctx.origin}/incidents/${draft.incidentId}/drafts/${draft.id}` }] };
      },
      async execute(args, ctx, fence) {
        const draft = await discard(args, ctx);
        const current = await draftEvidence(ctx.db, draft.incidentId, draft.id, ctx.person.id);
        if (current.digest !== fence.plan.evidence.draft) throw new ToolRefusal("approval_evidence_changed");
        const deleted = await incidents.delete(draft.incidentId, "Private draft discarded by agent", ctx.person.id,
          { ...draft, effectGuard: withGuard(lampPrincipalGuard(ctx, fence), current.guard) });
        if (!deleted) throw new ToolRefusal("approval_evidence_changed");
        return { result: { id: draft.incidentId, discarded: true } };
      },
    },
    async summary(args, ctx) {
      const draft = await discard(args, ctx);
      return { target: { id: draft.incidentId, name: draft.title } };
    },
    async run(args, ctx) {
      const draft = await discard(args, ctx);
      const deletedAt = await incidents.delete(draft.incidentId, "Private draft discarded by agent", ctx.person.id, draft);
      if (!deletedAt) throw new ToolRefusal("revision_conflict");
      return { result: { id: draft.incidentId, discarded: true } };
    },
  }];
}
