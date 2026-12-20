import { z } from "zod";
import { CATALOGUE } from "../../../modules/agent-door/policy/catalogue";
import { ToolRefusal, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index";
import type { AppBindings } from "../app/types";
import { createImportDoorRepository } from "../features/statuspage-import/door.repository";
import { sorryPreflight } from "../features/statuspage-import/sorry/preflight.repository";
import { reasons } from "../features/statuspage-import/sorry/preflight-reasons";
import { batchInput, stageInput, receiptSchema, reportSchema } from "../features/statuspage-import/sorry/preference-batch";
import { preferenceRepository } from "../features/statuspage-import/sorry/preference.repository";
import { parseInput, requireOperatorAction } from "./catalogue-schema";
import { readInput, schema } from "./incident-inputs";

export const preflightName = "lamp.subscribers.preflight_sorry_inactive";
export const preflightScope = "lamp:sorry-preflight";
export const stageScope = "lamp:sorry-stage";
export const reconcileScope = "lamp:sorry-reconcile";

const noInput = z.strictObject({});
const reason = z.enum(Object.keys(reasons) as (keyof typeof reasons)[]);
const parity = z.literal("unknown");
const preflightResult = z.union([
  z.strictObject({ status: z.literal("ready_for_input"), parity, groups: z.int().nonnegative(), components: z.int().nonnegative() }),
  z.strictObject({ status: z.literal("blocked"), parity, reason: reason.exclude(["unavailable"]) }),
  z.strictObject({ status: z.literal("unknown"), parity, reason: z.literal("unavailable") }),
]);

function manager(ctx: ToolContext) {
  requireOperatorAction(ctx, "POST", "statuspage-import");
  if (ctx.door !== "mcp" || !ctx.consent) throw new ToolRefusal("native_permission_required");
}

// Recheck the decision at the native transaction boundary, after reading custody.
function authority(ctx: ToolContext, installation: string) {
  manager(ctx);
  if (ctx.decidedPolicy?.source !== "business") throw new ToolRefusal("policy_unset");
  return {
    sql: `EXISTS(SELECT 1 FROM oa_operators o JOIN bs_settings b JOIN agent_door_state s JOIN agent_door_agents a
      WHERE o.id=? AND o.role IN ('owner','admin') AND o.status='active' AND lower(o.email)=lower(?)
      AND b.singleton=1 AND b.stopped=0 AND a.id=? AND a.sponsor=o.id AND a.revoked=0
      AND s.id=1 AND s.local_paused=0 AND json_extract(s.envelope,'$.paused')=0
      AND json_extract(s.envelope,'$.sub')=? AND json_extract(s.envelope,'$.revision')=?
      AND json_extract(s.envelope,'$.exp')>unixepoch() AND json_extract(s.envelope,'$.document.catalogue')=?
      AND NOT EXISTS(SELECT 1 FROM agent_door_effect_head WHERE id=1)
      AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=a.id)
      AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?))`,
    params: [ctx.person.id, ctx.person.email, ctx.agent.id, installation, ctx.decidedPolicy.revision, CATALOGUE, ctx.consent],
  };
}

async function privateResult<T>(load: () => Promise<T>) {
  try { return await load(); }
  catch { throw new ToolRefusal("preference_batch_unavailable"); }
}

export function sorryPreferenceTools(bindings: AppBindings, installation: string, request?: Pick<Request, "json">): ToolDefinition[] {
  const db = bindings.DB;
  const door = createImportDoorRepository(db);
  let original: Promise<{ params: { arguments: unknown } }> | undefined;
  const batches = preferenceRepository(db, installation);
  const clauses = ["MOVE-013", "AGENT-008"];
  const sensitive = (measure: number) => ({ class: "sensitive" as const, facts: { kind: "inactive email preferences", measure } });
  const target = (id: string) => ({ kind: "sorry-preferences", id });
  return [{
    name: preflightName, title: "Check the public Sorry import",
    description: "Check the retained public Sorry import before collecting private files. No arguments. Returns status, a reason or group and component counts. Management parity stays unknown. Owner or admin sponsorship required.",
    scope: preflightScope, readOnly: true, classes: ["sensitive"], clauses,
    inputSchema: schema(noInput), outputSchema: { type: "object", ...z.toJSONSchema(preflightResult) },
    async classify(args, ctx) {
      manager(ctx);
      // Base projects declared fields before classification. Check the bounded
      // original on MCP calls and the saved empty arguments on approval.
      if (request) original ??= request.json();
      parseInput(noInput, original ? (await original).params.arguments : args);
      // Decisions and events describe one check, independent of its outcome.
      return [{ class: "sensitive", facts: { kind: "public Sorry import check", measure: 1 } }];
    },
    async run(args, ctx) {
      parseInput(noInput, args);
      const guard = authority(ctx, installation);
      if (!await door.allowed(guard)) throw new ToolRefusal("native_permission_required");
      const result = await sorryPreflight(bindings);
      if (!await door.allowed(guard)) throw new ToolRefusal("native_permission_required");
      return { result };
    },
  }, {
    name: "lamp.subscribers.stage_sorry_inactive", title: "Stage inactive Sorry preferences",
    description: "Stage only the reviewed inactive Sorry email preferences on the existing public import. Requires owner or admin sponsorship, batch_id and reviewed_fingerprint from the native subscriber review. Retry with the original idempotency_key.",
    scope: stageScope, readOnly: false, classes: ["standard", "sensitive"], clauses,
    inputSchema: schema(stageInput), outputSchema: z.toJSONSchema(receiptSchema),
    target(args) { return target(readInput(stageInput, args).batch_id); },
    async classify(args, ctx, completed) {
      manager(ctx);
      const input = readInput(stageInput, args);
      const info = await privateResult(() => batches.describe(input.batch_id));
      if (info.reviewed_fingerprint !== input.reviewed_fingerprint || info.committed !== !!completed) throw new ToolRefusal("preference_batch_unavailable");
      return completed ? [...completed] : [{ class: "standard", facts: { measure: info.staged } }, sensitive(info.source)];
    },
    async summary(args, ctx) {
      manager(ctx);
      const input = readInput(stageInput, args);
      const info = await privateResult(() => batches.describe(input.batch_id));
      return {
        target: { id: info.batch_id }, items: [
          `Keep ${info.staged} of ${info.source} preferences inactive. No publication or delivery.`,
          `Reviewed selection ${info.reviewed_fingerprint}`,
        ]
      };
    },
    async run(args, ctx) {
      const input = readInput(stageInput, args);
      const guard = authority(ctx, installation);
      try {
        return { result: await batches.stage(input, ctx.operationId, guard) };
      } catch {
        // A lost database acknowledgement can follow a committed batch.
        // Preserve the door's recoverable claim if even this probe fails.
        const result = await batches.committed(input, ctx.operationId);
        if (result) return { result };
        throw new ToolRefusal("preference_batch_unavailable");
      }
    },
    async committedResult(args, ctx) {
      manager(ctx);
      return privateResult(() => batches.committed(readInput(stageInput, args), ctx.operationId));
    },
  }, {
    name: "lamp.subscribers.reconcile_sorry_inactive", title: "Check an inactive Sorry batch",
    description: "Read one original inactive Sorry batch by batch_id. Returns aggregate selections, reasons, evidence and reversal counts. Owner or admin sponsorship required.",
    scope: reconcileScope, readOnly: true, classes: ["sensitive"], clauses,
    inputSchema: schema(batchInput), outputSchema: z.toJSONSchema(reportSchema),
    target(args) { return target(readInput(batchInput, args).batch_id); },
    async classify(args, ctx) {
      manager(ctx);
      const { batch_id } = readInput(batchInput, args);
      const info = await privateResult(() => batches.describe(batch_id));
      if (!info.committed) throw new ToolRefusal("preference_batch_unavailable");
      return [sensitive(info.source)];
    },
    async run(args, ctx) {
      const { batch_id } = readInput(batchInput, args);
      const guard = authority(ctx, installation);
      return { result: await privateResult(async () => reportSchema.parse(await batches.read(batch_id, guard))) };
    },
  }];
}
