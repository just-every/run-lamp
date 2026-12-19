import { z } from "zod";
import { ToolRefusal, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { CommunicationPerformanceService } from "../features/communication-performance";
import { ulidSchema } from "../shared/ids";
import { requireOperatorAction, standard } from "./catalogue-schema";
import { readInput, schema } from "./incident-inputs";
import { withReadEffect } from "./read-effect";

const input = z.strictObject({ id: ulidSchema, update_id: ulidSchema });
const count = z.number().int().nonnegative().nullable();
const channel = z.strictObject({
  channel: z.enum(["email", "webhook"]), coverage: z.enum(["known", "partial", "unknown"]),
  committed: count, provider_accepted: count, delivered: count, failed: count, uncertain: count,
  pending: count, bounced: count, complained: count, suppressed: count,
});

export function incidentReachTool(performance: CommunicationPerformanceService): ToolDefinition {
  return withReadEffect({
    name: "lamp.incidents.reach", title: "Read subscriber reach for an update",
    description: "Read aggregate email and webhook outcomes for one public incident update. Provider acceptance can overlap pending or final outcomes. Only delivered counts confirmed delivery.",
    scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["NOTIFY-015", "AGENT-008"],
    inputSchema: schema(input), outputSchema: z.toJSONSchema(input.extend({ channels: z.array(channel) })),
    classify(args, ctx) {
      const { id } = readInput(input, args);
      requireOperatorAction(ctx, "GET", `incidents/${id}/reach`);
      return [standard];
    },
    async run(args, ctx) {
      const { id, update_id } = readInput(input, args);
      requireOperatorAction(ctx, "GET", `incidents/${id}/reach`);
      const channels = await performance.publicUpdateReach(id, update_id);
      if (!channels) throw new ToolRefusal("incident_not_found");
      return { result: { id, update_id, channels: channels.map(row => ({
        channel: row.channel, coverage: row.coverage, committed: row.committed, provider_accepted: row.providerAccepted,
        delivered: row.delivered, failed: row.failed, uncertain: row.uncertain, pending: row.queued,
        bounced: row.bounced, complained: row.complained, suppressed: row.suppressed,
      })) } };
    },
  });
}
