import { z } from "zod";
import type { ToolContext, ToolDefinition } from "../../../modules/agent-door/index.ts";
import { dryRunAnswer, dryRunInput } from "../features/dry-run/schema";
import type { DryRunService } from "../features/dry-run/service";
import { requireOperatorAction, standard } from "./catalogue-schema.ts";
import { schema } from "./incident-inputs";
import { refusal } from "./refusals";

const refusals = ["dry_run_unavailable", "dry_run_subscribers_required", "dry_run_period_too_long"] as const;

/** The events are long, so a refusal says which part of them is wrong. */
function readInput(args: unknown) {
  const parsed = dryRunInput.safeParse(args);
  if (parsed.success) return parsed.data;
  const [{ path, message }] = parsed.error.issues;
  throw refusal("invalid_arguments", { at: path.join("."), problem: message });
}

export function dryRunTool(dryRuns: Pick<DryRunService, "run">): ToolDefinition {
  const allow = (ctx: ToolContext) => requireOperatorAction(ctx, "POST", "dry-runs");
  return {
    name: "lamp.moving.dry_run", title: "Dry run Lamp over the old status page\u2019s history",
    description: "Replay old status page notices against Lamp’s current rules. Compare page behavior and channel counts with modeled page subscription eligibility. Recipient overlap, unique people, direct incident follows, off-page messages and delivery cannot be verified. Give the period, events using Lamp’s component names and page subscription counts without addresses. Omitted inputs use retained imported history and current active page subscriptions. Each example links to a private saved case. Nothing is published or sent and no live record or figure changes. Owner or admin sponsorship is required.",
    scope: "lamp:draft", readOnly: false, classes: ["standard"], clauses: ["MOVE-002", "AGENT-008"], untrusted: true,
    inputSchema: schema(dryRunInput), outputSchema: z.toJSONSchema(dryRunAnswer),
    classify(_args, ctx) {
      allow(ctx);
      return [standard];
    },
    summary(args, ctx) {
      allow(ctx);
      const { period } = readInput(args);
      return { target: { name: "Dry run" }, items: [`Compare the old status page with Lamp from ${period.from} to ${period.to}`, "Save one private report", "Publish nothing and tell nobody"] };
    },
    async run(args, ctx) {
      allow(ctx);
      try { return { result: await dryRuns.run(readInput(args)) }; }
      catch (cause) {
        const code = cause instanceof Error && refusals.find(name => name === cause.message);
        throw code ? refusal(code) : cause;
      }
    },
  };
}
