import { z } from "zod";
import type { ToolContext, ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { createApp } from "../app/server.ts";
import { createSubscriberReportingRepository } from "../features/subscriber-reporting/repository.ts";
import { SUBSCRIBER_STATES } from "../shared/domain.ts";
import { ulidSchema } from "../shared/ids";
import { componentUptimeTool } from "./component-uptime.ts";
import { componentTools } from "./components.ts";
import { dryRunTool } from "./dry-run.ts";
import { incidentHistoryTool, incidentInspectTool } from "./incident-history.ts";
import { incidentReachTool } from "./incident-reach.ts";
import { readInput, schema } from "./incident-inputs";
import { pageClock } from "./page-clock";
import { maintenanceReachTool } from "./maintenance-reach.ts";
import { maintenanceTools } from "./maintenance.ts";
import { emptyInput, requireOperatorAction, standard } from "./catalogue-schema.ts";
import { subscriberChangesTool } from "./subscriber-changes.ts";
import { subscriberSilenceTools } from "./subscriber-silence.ts";
import { subscriberStopsTool } from "./subscriber-stops.ts";
import { configuredUptimeMonitors } from "./uptime-monitors.repository";
import { refusal } from "./refusals";

const lookup = z.strictObject({ component_id: ulidSchema });
function requireMonitorRead(ctx: ToolContext) {
  requireOperatorAction(ctx, "GET", "components");
  requireOperatorAction(ctx, "GET", "intake/sources");
}

const uptimeMonitors: ToolDefinition = {
  name: "lamp.alerts.uptime_monitors", title: "Find a component’s Uptime monitors",
  description: "Read current explicit Uptime mappings by component ID, including internal components and healthy components shown only when degraded. Requires native read access to components and alert sources. Each source_id and monitor_id pair is separate. Configuration alone cannot establish past routing, observations, impact or delivery.",
  scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["INTAKE-006", "COMP-005"], untrusted: true,
  inputSchema: schema(lookup),
  outputSchema: z.toJSONSchema(lookup.extend({
    mappings: z.array(z.strictObject({ source_id: ulidSchema, monitor_id: z.string().min(1).max(200) })),
    evidence_limit: z.string(),
  })),
  target(args) {
    return { kind: "component", id: readInput(lookup, args).component_id };
  },
  classify(_args, ctx) {
    requireMonitorRead(ctx);
    return [standard];
  },
  async run(args, ctx) {
    requireMonitorRead(ctx);
    const { component_id } = readInput(lookup, args);
    const mappings = await configuredUptimeMonitors(ctx.db, component_id);
    if (mappings === null) throw refusal("component_not_found");
    return { result: {
      component_id, mappings,
      evidence_limit: "Current Lamp configuration only. Mappings can be stale. No proof of historical routing, an observation, impact or delivery.",
    } };
  },
};

const count = z.number().int().nonnegative();
const subscriberCounts: ToolDefinition = {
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
};

export function catalogueTools(runtime: ReturnType<typeof createApp>, publicOrigin: string, waitUntil: (work: Promise<void>) => void): ToolDefinition[] {
  const { components, maintenance, communicationPerformance, availabilityReports, dryRuns, pageSettings } = runtime.services;
  return [...componentTools(components), componentUptimeTool(availabilityReports), incidentHistoryTool(components, publicOrigin), incidentInspectTool(components),
    incidentReachTool(communicationPerformance), uptimeMonitors,
    ...maintenanceTools(maintenance, components, () => pageClock(pageSettings), publicOrigin, waitUntil), maintenanceReachTool, subscriberCounts, subscriberChangesTool, subscriberStopsTool,
    ...subscriberSilenceTools(runtime.services.subscriberSilence), dryRunTool(dryRuns)];
}
