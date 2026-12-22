import { z } from "zod";
import { ToolRefusal, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { AvailabilityReportService } from "../features/availability-reports";
import { COMPONENT_STATES } from "../shared/domain.ts";
import { parseInput, requireOperatorAction, standard } from "./catalogue-schema.ts";
import { checkedWindow, historyWindow } from "./history-window";
import { schema } from "./incident-inputs";
import { withReadEffect } from "./read-effect.ts";

const STATE_LIMIT = 200;
const input = z.strictObject({ window: historyWindow.describe("One component. UTC from inclusive to exclusive, at most 31 days. Use Z and up to millisecond precision.") });
const uptime = z.string().nullable().describe("A percentage rounded down to two decimals, or null without any record.");
const output = z.strictObject({
  window: historyWindow, observed_until: z.string(), uptime,
  downtime_minutes: z.number().nullable(), tracking_since: z.string().nullable(),
  last_90_days: z.strictObject({ uptime, whole_days: z.number().int() }),
  states: z.array(z.strictObject({
    state: z.enum(COMPONENT_STATES), from: z.string(), to: z.string(), minutes: z.number(), counted_minutes: z.number(),
    cause: z.strictObject({ type: z.string(), id: z.string().nullable(), reference: z.string().nullable(), title: z.string().nullable() }),
    correction_reason: z.string().nullable(),
  })),
  earlier_states_omitted: z.number().int(),
  method: z.string(), evidence_limit: z.string(),
});

export function componentUptimeTool(reports: AvailabilityReportService): ToolDefinition {
  const allow = (ctx: ToolContext) => requireOperatorAction(ctx, "GET", "availability-report");
  return withReadEffect({
    name: "lamp.components.uptime", title: "Read a component\u2019s uptime",
    description: "Read one component\u2019s uptime and downtime for a period, the trailing 90-day figure and each stretch it was shown as anything but Operational, with its cause. minutes is how long the state was shown. counted_minutes is how much of that counts as downtime.",
    scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["UPTIME-001", "UPTIME-002", "UPTIME-012"], untrusted: true,
    inputSchema: schema(input), outputSchema: z.toJSONSchema(output),
    target(args) {
      return { kind: "component", id: parseInput(input, args).window.component_id };
    },
    classify(_args, ctx) {
      allow(ctx);
      return [standard];
    },
    async run(args, ctx) {
      allow(ctx);
      const window = checkedWindow(parseInput(input, args).window)!;
      const read = await reports.window({ component: window.component_id, from: window.from, to: window.to });
      if (!read) throw new ToolRefusal("component_not_found");
      return { result: {
        window, observed_until: read.observedUntil, uptime: read.uptime, downtime_minutes: read.downtimeMinutes, tracking_since: read.trackingSince,
        last_90_days: { uptime: read.last90Days.uptime, whole_days: read.last90Days.coverageDays },
        states: read.states.slice(-STATE_LIMIT).map(({ countedMinutes, correctionReason, ...row }) => ({ ...row, counted_minutes: countedMinutes, correction_reason: correctionReason })),
        earlier_states_omitted: Math.max(0, read.states.length - STATE_LIMIT),
        method: read.method,
        evidence_limit: "Based on what the page reported. An incident counts from its recorded start: the time its author or an alert gave, or else its first publication. A state ends when a published update changes it, so a problem that ended sooner is not seen here. Every customer counts the same, so a problem for a few counts like one for all. A person can correct the record.",
      } };
    },
  });
}
