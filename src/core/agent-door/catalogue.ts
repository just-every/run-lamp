import { z } from "zod";
import type { ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { createApp } from "../app/server.ts";
import { createSubscriberReportingRepository } from "../features/subscriber-reporting/repository.ts";
import { SUBSCRIBER_STATES } from "../shared/domain.ts";
import { componentTools } from "./components.ts";
import { incidentHistoryTool, incidentInspectTool } from "./incident-history.ts";
import { incidentReachTool } from "./incident-reach.ts";
import { maintenanceTools } from "./maintenance.ts";
import { emptyInput, requireOperatorAction, standard } from "./catalogue-schema.ts";
import { withReadEffect } from "./read-effect.ts";

const count = z.number().int().nonnegative();
const subscriberCounts = withReadEffect({
  name: "lamp.subscribers.counts", title: "Read subscriber counts", description: "Read aggregate subscriber counts by channel and consent state.",
  scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["HIST-007"], inputSchema: emptyInput,
  outputSchema: z.toJSONSchema(z.strictObject({
    total: count,
    counts: z.array(z.strictObject({ channel: z.enum(["email", "webhook", "slack", "teams", "sms"]), state: z.enum(SUBSCRIBER_STATES), count })),
  })),
  classify(_args, ctx) {
    requireOperatorAction(ctx, "GET", "subscriber-reporting");
    return [standard];
  },
  async run(_args, ctx) {
    requireOperatorAction(ctx, "GET", "subscriber-reporting");
    const counts = await createSubscriberReportingRepository(ctx.db).currentCounts();
    return { result: { total: counts.reduce((total, row) => total + row.count, 0), counts } };
  },
});

export function catalogueTools(runtime: ReturnType<typeof createApp>, publicOrigin: string, waitUntil: (work: Promise<void>) => void): ToolDefinition[] {
  const { components, maintenance, communicationPerformance } = runtime.services;
  return [...componentTools(components), incidentHistoryTool(components, publicOrigin), incidentInspectTool(components),
    incidentReachTool(communicationPerformance),
    ...maintenanceTools(maintenance, components, publicOrigin, waitUntil), subscriberCounts];
}
