import { z } from "zod";
import type { JsonSchemaObject } from "../../../modules/agent-door/index.ts";
import { COMPONENT_STATES, INCIDENT_LIFECYCLES } from "../shared/domain";
import { INCIDENT_CLAIM_STATES, type IncidentClaimState } from "../shared/incident-component-changes";
import { ulidSchema } from "../shared/ids";
import { refusal } from "./refusals";

export const revision = z.string().regex(/^(?:[0-9A-HJKMNP-TV-Z]{26}|-):\d+$/).max(42)
  .describe("The native incident revision returned by the last incident operation.");
const wording = {
  body: z.string().trim().min(1).max(250).describe("The impact on customers."),
  affected_audience: z.string().trim().max(250).optional(),
  what_still_works: z.string().trim().max(250).optional(),
  details: z.string().trim().max(500).optional(),
  next_update_at: z.iso.datetime().nullable().optional(),
  lifecycle: z.enum(INCIDENT_LIFECYCLES).optional(),
};

export const draftInput = z.strictObject({
  ...wording,
  title: z.string().trim().min(1).max(250).optional()
    .describe("The public title. With an ID, it replaces the title of an incident that has never been published."),
  component_ids: z.array(ulidSchema).min(1).max(100)
    .refine(ids => new Set(ids).size === ids.length, "A component may appear only once.").optional()
    .describe("Components of a new incident. Any without an entry in components is saved as Operational."),
  components: z.array(z.strictObject({ id: ulidSchema, state: z.enum(INCIDENT_CLAIM_STATES) })).min(1).max(100)
    .refine(rows => new Set(rows.map(row => row.id)).size === rows.length, "A component may appear only once.").optional()
    .describe("The state to publish for each affected component. Use Operational for one that is back. On an existing incident, components left out keep their state."),
  opened_at: z.iso.datetime().optional()
    .describe("When the problem began, if you know it. New incidents only, and never in the future. Customers read it as the start, and downtime counts from it. Without it, they read the first publication as the start."),
  id: ulidSchema.optional().describe("Set to prepare another draft for an existing incident."),
  revision: revision.optional(),
  corrects_update_id: ulidSchema.nullable().optional()
    .describe("The published update of this incident that this one corrects. Both stay on the timeline and the page links them. Null removes the link."),
}).refine(args => args.id !== undefined
  ? args.revision !== undefined && args.component_ids === undefined && args.opened_at === undefined
  : args.title !== undefined && args.revision === undefined && args.corrects_update_id === undefined
    && newComponents(args).length > 0 && newComponents(args).length <= 100,
"Provide a title and components for a new incident, or an incident ID and revision for an existing one.");

/** The first claims of a new incident. A component named without a state starts Operational. */
export function newComponents(args: { component_ids?: string[]; components?: Array<{ id: string; state: IncidentClaimState }> }) {
  const chosen = args.components ?? [];
  return [
    ...(args.component_ids ?? []).filter(id => !chosen.some(row => row.id === id)).map(id => ({ id, state: "Operational" as const })),
    ...chosen,
  ];
}

export const publicationInput = z.strictObject({
  id: ulidSchema,
  revision,
  channels: z.union([z.literal("page_only"), z.array(z.enum(["email", "webhook"])).max(2)]).optional()
    .describe("Use page_only to reach no subscriber or responder: publication is refused if any delivery would be queued. Name email, webhook or both to notify this page's subscribers. An empty array or omitted channels leaves them out; only followers of this incident, component subscriptions and linked responders still apply. Lamp can still mail its own operators when a promised next update is due or late, or a report is owed."),
});

export function schema(input: z.ZodType): JsonSchemaObject {
  return z.toJSONSchema(input, { io: "input" }) as JsonSchemaObject;
}

export function readInput<Input>(input: z.ZodType<Input>, args: Record<string, unknown>): Input {
  const parsed = input.safeParse(args);
  if (!parsed.success) throw refusal("invalid_arguments");
  return parsed.data;
}

export const incidentResult = {
  type: "object",
  additionalProperties: false,
  properties: { id: z.toJSONSchema(ulidSchema), revision: { type: "string" } },
  required: ["id", "revision"],
};

export const publicationResult = {
  ...incidentResult,
  properties: {
    ...incidentResult.properties,
    update_id: incidentResult.properties.id,
    components: z.toJSONSchema(z.array(z.strictObject({
      id: ulidSchema.nullable(), name: z.string(), state: z.enum(COMPONENT_STATES),
    }))),
    note: { type: "string" },
    text_customers_not_told: { type: "integer", minimum: 1 },
    text_customers_note: { type: "string" },
  },
  required: [...incidentResult.required, "update_id"],
};
