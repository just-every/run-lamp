import { z } from "zod";
import type { ToolDefinition } from "../../../modules/agent-door/index.ts";
import { requireOperatorAction, standard } from "./catalogue-schema";
import { readInput, schema } from "./incident-inputs";
import { CHANGE_CHANNELS } from "./subscriber-changes.repository";
import { STOP_CAUSES, subscriberStops } from "./subscriber-stops.repository";

const cursor = z.strictObject({ stopped_at: z.string().min(1).max(40), id: z.string().min(1).max(64) });
const input = z.strictObject({
  limit: z.number().int().min(1).max(200).optional().describe("How many to read, 100 if left out."),
  after: cursor.optional().describe("The next of the answer before, to read on from there."),
});
const output = z.strictObject({
  stops: z.array(z.strictObject({
    id: z.string().describe("The subscriber's ID in Lamp. An operator finds the address under Subscribers."),
    channel: z.enum(CHANGE_CHANNELS),
    stopped_at: z.string(),
    cause: z.enum(STOP_CAUSES),
  })),
  next: cursor.nullable().describe("Pass it as after to read on. Null when this is the end."),
});

export const subscriberStopsTool: ToolDefinition = {
  name: "lamp.subscribers.stopped", title: "Read who stopped news and how",
  description: "Read who gets no news from Lamp now, latest first: subscriber ID, channel, when they stopped and the cause. It never returns an address. Use it before and after an import, an undo or a restore to check that whoever stopped stays stopped.",
  scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["HIST-007", "AGENT-008"],
  inputSchema: schema(input), outputSchema: z.toJSONSchema(output),
  classify(_args, ctx) {
    requireOperatorAction(ctx, "GET", "subscriber-reporting");
    return [standard];
  },
  async run(args, ctx) {
    requireOperatorAction(ctx, "GET", "subscriber-reporting");
    const { limit = 100, after } = readInput(input, args);
    return { result: await subscriberStops(ctx.db, limit, after) };
  },
};
