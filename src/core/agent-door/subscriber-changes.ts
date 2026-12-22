import { z } from "zod";
import { ToolRefusal, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import { requireOperatorAction, standard } from "./catalogue-schema";
import { readInput, schema } from "./incident-inputs";
import { withReadEffect } from "./read-effect";
import { CHANGE_CHANNELS, LEAVE_CAUSES, subscriberChanges } from "./subscriber-changes.repository";

const DAY = 86_400_000;
const day = z.iso.date();
const input = z.strictObject({
  from: day.describe("First UTC day, YYYY-MM-DD."),
  to: day.describe("UTC day after the last one, YYYY-MM-DD. Use tomorrow to include today."),
}).refine(({ from, to }) => to > from && Date.parse(to) - Date.parse(from) <= 366 * DAY, "Choose 1 to 366 days. The end is exclusive.");
const count = z.number().int().nonnegative().nullable();
const output = z.strictObject({
  from: day, to: day,
  tracking_started_at: z.string().nullable().describe("Joins and departures before this instant were never recorded."),
  counted_from: z.string().nullable().describe("When opening was measured. Later than from if tracking started inside the period."),
  still_counting: z.boolean().describe("True while the period includes today or later days."),
  expired_channel_unknown: count.describe("Unconfirmed requests that expired without a recorded channel. They are inside left_by.unrecorded."),
  channels: z.array(z.strictObject({
    channel: z.enum(CHANGE_CHANNELS),
    opening: count.describe("Pending and active subscriptions at counted_from."),
    joined: count.describe("New or returning subscriptions, confirmed or not, including imported ones."),
    left: count.describe("Every departure, whatever its cause."),
    closing: count.describe("opening + joined - left."),
    confirmed: count.describe("Dated confirmations. Confirming is not a second join."),
    no_confirmation_record: count.describe("Joined in the period and took effect without a dated confirmation: none was needed, or the record is held elsewhere or erased."),
    left_by: z.strictObject({
      ...Object.fromEntries(LEAVE_CAUSES.map(cause => [cause, z.number().int().nonnegative()])) as Record<typeof LEAVE_CAUSES[number], z.ZodNumber>,
      unrecorded: z.number().int().nonnegative().describe("Departures whose cause was not kept, for example because the person came back or was erased later."),
    }).nullable().describe("Adds up to left. Null when the recorded causes do not match the departures."),
  })),
});

export const subscriberChangesTool: ToolDefinition = withReadEffect({
  name: "lamp.subscribers.changes", title: "Read subscriber joins and departures",
  description: "Read how the audience changed between two UTC days, per channel: totals at the start and end, joins, confirmations and departures by cause. Opening + joined - left = closing. Totals count pending and active subscriptions. Null is unknown, never zero. For the current split by state use lamp.subscribers.counts.",
  scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["HIST-007", "AGENT-008"],
  inputSchema: schema(input), outputSchema: z.toJSONSchema(output),
  classify(_args, ctx) {
    requireOperatorAction(ctx, "GET", "subscriber-reporting");
    return [standard];
  },
  async run(args, ctx) {
    requireOperatorAction(ctx, "GET", "subscriber-reporting");
    const { from, to } = readInput(input, args);
    const today = new Date(ctx.now()).toISOString().slice(0, 10);
    if (from > today) throw new ToolRefusal("invalid_arguments", undefined, { reason: `This period has not started. Today is ${today} (UTC).` });
    return { result: await subscriberChanges(ctx.db, from, to, today) };
  },
});
