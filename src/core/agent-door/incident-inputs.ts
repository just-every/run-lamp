import { z } from "zod";
import { ToolRefusal, type JsonSchemaObject } from "../../../modules/agent-door/index.ts";
import { INCIDENT_LIFECYCLES } from "../shared/domain";
import { ulidSchema } from "../shared/ids";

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
  title: z.string().trim().min(1).max(250).optional(),
  component_ids: z.array(ulidSchema).min(1).max(100)
    .refine(ids => new Set(ids).size === ids.length, "A component may appear only once.").optional(),
  id: ulidSchema.optional().describe("Set to prepare another draft for an existing incident."),
  revision: revision.optional(),
}).refine(args => args.id !== undefined
  ? args.revision !== undefined && args.title === undefined && args.component_ids === undefined
  : args.title !== undefined && args.component_ids !== undefined && args.revision === undefined,
"Provide a title and components for a new incident, or an incident ID and revision for an existing one.");

export const publicationInput = z.strictObject({
  id: ulidSchema,
  revision,
  channels: z.union([z.literal("page_only"), z.array(z.enum(["email", "webhook"])).max(2)]).optional()
    .describe("Use page_only to refuse publication if any delivery would be queued. With an array or omitted channels, native subscriptions still apply."),
});

export function schema(input: z.ZodType): JsonSchemaObject {
  return z.toJSONSchema(input, { io: "input" }) as JsonSchemaObject;
}

export function readInput<Input>(input: z.ZodType<Input>, args: Record<string, unknown>): Input {
  const parsed = input.safeParse(args);
  if (!parsed.success) throw new ToolRefusal("invalid_arguments");
  return parsed.data;
}

export const incidentResult = {
  type: "object",
  additionalProperties: false,
  properties: { id: z.toJSONSchema(ulidSchema), revision: { type: "string" } },
  required: ["id", "revision"],
};
