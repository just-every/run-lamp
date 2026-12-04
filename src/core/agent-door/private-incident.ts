import { z } from "zod";
import { ToolRefusal, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { IncidentsService } from "../features/incidents/service.ts";
import { INCIDENT_LIFECYCLES } from "../shared/domain.ts";
import { ulidSchema } from "../shared/ids.ts";
import { standard } from "./catalogue-schema.ts";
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

export function privateIncidentTools(incidents: IncidentsService): ToolDefinition[] {
  const load = async (id: string, ctx: ToolContext) => {
    const draft = await incidents.findPrivateDraft(id, ctx.person.id);
    if (!draft) throw new ToolRefusal("incident_not_found");
    return draft;
  };
  const draftRevision = (draft: { id: string }) => `${draft.id}:0`;
  const discard = async (args: Record<string, unknown>, ctx: ToolContext) => {
    allowIncidentOperation(ctx.person, true);
    const input = readInput(discardDraft, args);
    const saved = await load(input.id, ctx);
    if (draftRevision(saved) !== input.revision) throw new ToolRefusal("revision_conflict");
    return saved;
  };
  return [{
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
    async run(args, ctx) {
      allowIncidentOperation(ctx.person);
      const draft = await load(readInput(readDraft, args).id, ctx);
      return { result: {
        id: draft.incidentId, revision: draftRevision(draft), title: draft.title,
        body: draft.customerImpact, lifecycle: draft.lifecycle, next_update_at: draft.nextUpdateAt,
      } };
    },
  }, {
    name: "lamp.incidents.discard",
    title: "Discard a private incident draft",
    description: "Discard your own unpublished, unscheduled incident at its current revision without notifying anyone.",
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
