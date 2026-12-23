import { z } from "zod";
import { CATALOGUE } from "../../../modules/agent-door/policy/catalogue";
import type { ToolContext, ToolDefinition } from "../../../modules/agent-door/index";
import { importSwitch } from "../../../modules/owner-claim/import-switch.mjs";
import type { AppBindings } from "../app/types";
import { createImportDoorRepository } from "../features/statuspage-import/door.repository";
import { sorryPreflight } from "../features/statuspage-import/sorry/preflight.repository";
import { reasons } from "../features/statuspage-import/sorry/preflight-reasons";
import { sorryLimits } from "../features/statuspage-import/sorry/schema";
import { batchInput, originalSchema, stageInput, receiptSchema, reportSchema } from "../features/statuspage-import/sorry/preference-batch";
import { preferenceRepository } from "../features/statuspage-import/sorry/preference.repository";
import { parseInput, requireOperatorAction } from "./catalogue-schema";
import { readInput, schema } from "./incident-inputs";
import { refusal } from "./refusals";

export const preflightName = "lamp.subscribers.preflight_sorry_inactive";
export const preflightScope = "lamp:sorry-preflight";
export const reviewName = "lamp.subscribers.review_sorry_inactive";
export const reviewScope = "lamp:sorry-review";
export const stageName = "lamp.subscribers.stage_sorry_inactive";
export const reconcileName = "lamp.subscribers.reconcile_sorry_inactive";
export const stageScope = "lamp:sorry-stage";
export const reconcileScope = "lamp:sorry-reconcile";

const limit = z.int().min(1).max(sorryLimits.maxRecords).optional();
export const reconcileRequest = batchInput.extend({ max_records: limit });
export const stageRequest = stageInput.extend({ max_records: limit, max_staged: limit });
export const reviewInput = z.strictObject({ upload_id: z.uuid(), max_records: limit });
const counts = originalSchema.pick({
  source: true, inactive: true, suppressed: true, unresolved: true, duplicate: true,
  unsupported: true, all: true, selected: true, reasons: true,
});
const reviewOutput = stageInput.extend({ original: counts });
function aggregate(review: z.infer<typeof stageInput> & { original: z.infer<typeof originalSchema> }) {
  return reviewOutput.parse({ ...review, original: counts.strip().parse(review.original) });
}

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
  if (ctx.door !== "mcp" || !ctx.consent || !ctx.clientId) throw refusal("native_permission_required");
  return { consent: ctx.consent, client: ctx.clientId };
}

// Recheck the decision at the native transaction boundary, after reading custody. A write still runs under the policy its
// own record says it was decided under. The door checks a read the same way before and after it.
function authority(ctx: ToolContext, installation: string, write = false) {
  manager(ctx);
  const decided = write ? `AND json_extract(s.envelope,'$.revision')=(SELECT json_extract(row,'$.revision') FROM agent_door_audit
      WHERE agent=a.id AND ? IN (id,json_extract(row,'$.decision_id')) AND json_extract(row,'$.outcome')='running' ORDER BY sequence DESC LIMIT 1)` : "";
  return {
    sql: `EXISTS(SELECT 1 FROM oa_operators o JOIN bs_settings b JOIN agent_door_state s JOIN agent_door_agents a
      WHERE o.id=? AND o.role IN ('owner','admin') AND o.status='active' AND lower(o.email)=lower(?)
      AND b.singleton=1 AND b.stopped=0 AND a.id=? AND a.sponsor=o.id AND a.revoked=0
      AND s.id=1 AND s.local_paused=0 AND json_extract(s.envelope,'$.paused')=0
      AND json_extract(s.envelope,'$.sub')=? ${decided}
      AND json_extract(s.envelope,'$.exp')>unixepoch() AND json_extract(s.envelope,'$.document.catalogue')=?
      AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.agents') WHERE value=a.id)
      AND NOT EXISTS(SELECT 1 FROM json_each(s.envelope,'$.revoked.consents') WHERE value=?))`,
    params: [ctx.person.id, ctx.person.email, ctx.agent.id, installation, ...(write ? [ctx.operationId] : []), CATALOGUE, ctx.consent],
  };
}

// A repeated call gets a new operation of its own. What it asks about belongs to the operation its key first ran as.
async function firstRun(ctx: ToolContext): Promise<ToolContext> {
  const first = await ctx.db.prepare(`SELECT json_extract(a.row,'$.operation_id') AS id FROM agent_door_calls c
    JOIN agent_door_audit a ON a.id=c.decision_id WHERE c.agent=? AND c.key=?`).bind(ctx.agent.id, ctx.idempotencyKey).first<string>("id");
  return first ? { ...ctx, operationId: first } : ctx;
}

async function privateResult<T>(load: () => Promise<T>) {
  try { return await load(); }
  catch { throw refusal("preference_batch_unavailable"); }
}

export function sorryPreferenceTools(bindings: AppBindings, installation: string): ToolDefinition[] {
  const db = bindings.DB;
  const door = createImportDoorRepository(db);
  const batches = preferenceRepository(db, installation);
  const clauses = ["MOVE-013", "AGENT-008"];
  const sensitive = (measure: number) => ({ class: "sensitive" as const, facts: { kind: "inactive email preferences", measure } });
  const target = (id: string) => ({ kind: "sorry-preferences", id });
  const optedIn = importSwitch({ setting: bindings.RER_IMPORT_DOOR, unpaired: { sql: "(SELECT enabled FROM ik_door_settings ORDER BY rowid LIMIT 1)=1" } }).own;
  // Staging reads the switch again beside the write. Without a link it never asked for one.
  const staging = importSwitch({ setting: bindings.RER_IMPORT_DOOR, unpaired: { sql: "1" } }).own;
  function reviewRequest(args: Record<string, unknown>, ctx: ToolContext) {
    const { upload_id, max_records } = readInput(reviewInput, args);
    return { upload_id, limits: { ...manager(ctx), context: ctx, records: max_records ?? sorryLimits.maxRecords } };
  }
  async function savedReview(args: Record<string, unknown>, ctx: ToolContext) {
    const { upload_id, limits } = reviewRequest(args, ctx);
    const saved = await batches.pendingReview(upload_id, limits);
    return saved && aggregate(saved);
  }
  return [{
    name: preflightName, title: "Check the public Sorry import",
    description: "Check the retained public Sorry import before collecting private files. No arguments. Returns status, a reason or group and component counts. Management parity stays unknown. Owner or admin sponsorship required.",
    scope: preflightScope, readOnly: true, classes: ["sensitive"], clauses,
    inputSchema: schema(noInput), outputSchema: { type: "object", ...z.toJSONSchema(preflightResult) },
    async classify(args, ctx) {
      manager(ctx);
      parseInput(noInput, args);
      // Decisions and events describe one check, independent of its outcome.
      return [{ class: "sensitive", facts: { kind: "public Sorry import check", measure: 1 } }];
    },
    async run(args, ctx) {
      parseInput(noInput, args);
      const guard = authority(ctx, installation);
      if (!await door.allowed(guard)) throw refusal("native_permission_required");
      const result = await sorryPreflight(bindings);
      if (!await door.allowed(guard)) throw refusal("native_permission_required");
      return { result };
    },
  }, {
    name: reviewName, title: "Review inactive Sorry preferences",
    description: "Review one private Sorry upload for inactive staging. Supply upload_id and a fresh UUID idempotency_key. Optional max_records reserves 1 to 5000 source subscribers (default 5000). Larger batches are refused in full. Returns batch_id, reviewed_fingerprint and aggregate counts. Requires Business imports enabled and owner or admin sponsorship.",
    scope: reviewScope, readOnly: false, imports: true, classes: ["standard", "sensitive"], clauses,
    inputSchema: schema(reviewInput), outputSchema: z.toJSONSchema(reviewOutput),
    async classify(args, ctx, completed) {
      const { limits } = reviewRequest(args, ctx);
      if (!await door.allowed(optedIn)) throw refusal("native_permission_required");
      // The first catalogue's request digest covers arguments and client, but
      // a pending approval must also stay with the original consent.
      if (!await batches.sameReviewConsent(ctx.agent.id, ctx.idempotencyKey, limits.consent)) {
        throw refusal("preference_batch_unavailable");
      }
      if (completed && !await privateResult(async () => savedReview(args, await firstRun(ctx)))) throw refusal("preference_batch_unavailable");
      return [{ class: "standard", facts: { measure: 1 } }, sensitive(limits.records)];
    },
    summary(args) {
      const { upload_id, max_records } = readInput(reviewInput, args);
      const items = ["Review one private upload for inactive preferences. No staging, publication or delivery."];
      if (max_records !== undefined) items.push(`Reserve up to ${max_records} source subscriber records. Refuse the entire batch above this limit.`);
      return { target: { id: upload_id }, items };
    },
    async run(args, ctx) {
      const { upload_id, limits } = reviewRequest(args, ctx);
      const guard = authority(ctx, installation, true);
      const enabled = { ...guard, sql: `(${guard.sql}) AND (${optedIn.sql})=1` };
      if (!await door.allowed(enabled)) throw refusal("native_permission_required");
      try {
        const result = await batches.review(await door.key(bindings), upload_id, enabled, limits);
        return { result: aggregate(result) };
      } catch {
        const result = await privateResult(() => savedReview(args, ctx));
        if (!result || !await door.allowed(enabled)) throw refusal("preference_batch_unavailable");
        return { result };
      }
    },
  }, {
    name: stageName, title: "Stage inactive Sorry preferences",
    description: "Stage only the reviewed inactive Sorry email preferences on the existing public import. Requires owner or admin sponsorship, batch_id and reviewed_fingerprint from the subscriber-only review. Retry with the original idempotency_key.",
    scope: stageScope, readOnly: false, imports: true, classes: ["standard", "sensitive"], clauses,
    inputSchema: schema(stageRequest), outputSchema: z.toJSONSchema(receiptSchema),
    target(args) { return target(readInput(stageRequest, args).batch_id); },
    async classify(args, ctx, completed) {
      manager(ctx);
      const input = readInput(stageRequest, args);
      if (completed) {
        if (!await privateResult(async () => batches.committed(input, (await firstRun(ctx)).operationId))) throw refusal("preference_batch_unavailable");
        return [...completed];
      }
      // A reservation is caller-supplied or the reader ceiling. Never look up
      // the batch to decide whether to hold the request or what to display.
      const records = input.max_records ?? sorryLimits.maxRecords;
      return [{ class: "standard", facts: { measure: input.max_staged ?? records } }, sensitive(records)];
    },
    summary(args) {
      const input = readInput(stageRequest, args);
      return {
        target: { id: input.batch_id }, items: [
          "Stage reviewed preferences as inactive. No publication or delivery.",
          `Reviewed selection ${input.reviewed_fingerprint}`,
        ]
      };
    },
    async run(args, ctx) {
      const input = readInput(stageRequest, args);
      const native = authority(ctx, installation, true);
      const guard = { ...native, sql: `(${native.sql}) AND (${staging.sql})=1` };
      const records = input.max_records ?? sorryLimits.maxRecords;
      const limits = { client: manager(ctx).client, records, staged: input.max_staged ?? records, context: ctx };
      try {
        return { result: await batches.stage(input, ctx.operationId, guard, limits) };
      } catch {
        // A lost database acknowledgement can follow a committed batch.
        // Preserve the door's recoverable claim if even this probe fails.
        const result = await privateResult(() => batches.committed(input, ctx.operationId));
        if (result) return { result };
        throw refusal("preference_batch_unavailable");
      }
    },
  }, {
    name: reconcileName, title: "Check an inactive Sorry batch",
    description: "Read one original inactive Sorry batch by batch_id. Returns aggregate selections, reasons, evidence and reversal counts. Owner or admin sponsorship required.",
    scope: reconcileScope, readOnly: true, classes: ["sensitive"], clauses,
    inputSchema: schema(reconcileRequest), outputSchema: z.toJSONSchema(reportSchema),
    target(args) { return target(readInput(reconcileRequest, args).batch_id); },
    classify(args, ctx) {
      manager(ctx);
      const { max_records } = readInput(reconcileRequest, args);
      // Never reveal batch existence or size through a held read.
      return [sensitive(max_records ?? sorryLimits.maxRecords)];
    },
    async run(args, ctx) {
      const { batch_id, max_records } = readInput(reconcileRequest, args);
      const guard = authority(ctx, installation);
      return { result: await privateResult(async () => reportSchema.parse(await batches.read(batch_id, guard, {
        client: manager(ctx).client, records: max_records ?? sorryLimits.maxRecords, context: ctx,
      }))) };
    },
  }];
}
