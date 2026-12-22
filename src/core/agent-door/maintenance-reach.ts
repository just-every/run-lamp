import { z } from "zod";
import { ToolRefusal, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import { MAINTENANCE_STATES } from "../shared/domain";
import { ulidSchema } from "../shared/ids";
import { requireOperatorAction, standard } from "./catalogue-schema";
import { readInput, schema } from "./incident-inputs";
import { maintenanceReach, REACH_CHANNELS } from "./maintenance-reach.repository";
import { withReadEffect } from "./read-effect";

const input = z.strictObject({ id: ulidSchema });
const count = z.number().int().nonnegative().nullable();
const output = z.strictObject({
  id: ulidSchema, reference: z.string(), state: z.enum(MAINTENANCE_STATES),
  notices: z.array(z.strictObject({
    id: z.string(), kind: z.string(),
    extension: z.boolean().describe("True when a rescheduled notice moved the end of work that was already running."),
    published_at: z.string(), coverage: z.enum(["known", "unknown"]),
    channels: z.array(z.strictObject({
      channel: z.enum(REACH_CHANNELS), committed: count, provider_accepted: count, delivered: count, failed: count,
      uncertain: count, pending: count, bounced: count, complained: count, suppressed: count,
    })),
  })),
});

export const maintenanceReachTool: ToolDefinition = withReadEffect({
  name: "lamp.maintenance.reach", title: "Read subscriber reach for maintenance notices",
  description: "Read aggregate outcomes per channel for every public notice of one maintenance window: planned, moved, extended, reminder, started, completed or cancelled. Committed is how many subscriptions the notice was meant for. Provider acceptance can overlap pending or final outcomes. Only delivered counts confirmed delivery. Null is unknown, never zero. Slack and Teams confirm no delivery.",
  scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["NOTIFY-015", "MAINT-001", "AGENT-008"],
  inputSchema: schema(input), outputSchema: z.toJSONSchema(output),
  target(args) {
    return { kind: "maintenance", id: readInput(input, args).id };
  },
  classify(_args, ctx) {
    requireOperatorAction(ctx, "GET", "maintenance");
    return [standard];
  },
  async run(args, ctx) {
    requireOperatorAction(ctx, "GET", "maintenance");
    const result = await maintenanceReach(ctx.db, readInput(input, args).id);
    if (!result) throw new ToolRefusal("not_found");
    return { result };
  },
});
