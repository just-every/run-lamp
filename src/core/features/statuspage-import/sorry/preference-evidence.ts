import { canonicalJson, sha256 } from "../../../../../modules/import-kit/src/d1/index";
import { verifyParsedPlan } from "../../../../../modules/import-kit/src/d1/verified-plan";
import type { DoorSnapshot } from "../../../../../modules/import-kit/src/door/types";
import { sourceIdentity } from "../../../../../modules/import-kit/src/provenance/identity";
import { sorryIntake } from "./intake.ts";
import { componentSchema } from "./schema";
import type { reasons } from "./preflight-reasons";
import { preferencePageId } from "./component-parity";

export const digest = (value: unknown) => sha256(canonicalJson(value));

export class EvidenceError extends Error {
  readonly reason: keyof typeof reasons;
  constructor(reason: keyof typeof reasons) {
    super("PREFERENCE_EVIDENCE_CHANGED");
    this.reason = reason;
  }
}
export function requireEvidence(test: unknown, reason: keyof typeof reasons = "provenance"): asserts test {
  if (!test) throw new EvidenceError(reason);
}

export type Mapping = Map<string, { id: string; owner: string; identity: string; hash: string; valueHash: string }>;
export type Head = {
  id: string; job_id: string; snapshot_hash: string; fingerprint: string; bundle_sha256: string;
  previous_id: string | null; pending_id: string | null;
};

export const componentKind = (kind: string) => kind === "component" || kind === "group";

/** The head carries every current source row, even when an earlier job
 * still owns the native value. A gone record has no usable current entry. */
export function publicEvidence(saved: DoorSnapshot | null, head: Head, mapping: Mapping,
  job: { namespace: string; total: number; principal_id: string; mapping_version: string }) {
  requireEvidence(saved && saved.id === head.id && saved.namespace === "sorry" &&
    saved.bundleSha256 === head.bundle_sha256 && saved.previous === head.previous_id &&
    saved.plan.destination === "lamp" && saved.plan.namespace === saved.kitNamespace &&
    saved.plan.fingerprint === head.fingerprint && verifyParsedPlan(saved.plan) === head.fingerprint, "body");
  const { plan } = saved;
  requireEvidence(plan.entries.length === job.total && plan.principalId === job.principal_id &&
    plan.namespace === job.namespace && plan.mappingVersion === job.mapping_version, "job");
  const metadata = plan.entries.filter(e => e.source.kind === "metadata");
  requireEvidence(metadata.length === 1 && metadata[0].source.sourceId === "sorry");
  const payload = metadata[0].source.payload as { fieldMetadata?: Record<string, { page?: { id?: string } }> };
  const page = sorryIntake(plan).pageId;
  requireEvidence(page && preferencePageId.safeParse(page).success &&
    payload.fieldMetadata?.["sorry-status.json"]?.page?.id === page, "page");

  const relevant = (kind: string) => componentKind(kind) || kind === "metadata";
  const records = saved.records.filter(r => relevant(r.kind));
  const byName = new Map(records.map(r => [r.kind + ":" + r.sourceId, r]));
  requireEvidence(records.length === mapping.size && byName.size === mapping.size);
  const components = new Map<string, { id: string }>();
  const rows = [];
  const seen = new Set<string>();
  for (const entry of plan.entries) {
    const { source } = entry;
    if (!relevant(source.kind)) continue;
    const name = source.kind + ":" + source.sourceId;
    const record = byName.get(name), actual = mapping.get(name), target = record?.targets[0];
    requireEvidence(byName.delete(name) && !entry.erased && !entry.rejection &&
      source.namespace === plan.namespace && entry.identity === sourceIdentity("lamp", plan.namespace, source.kind, source.sourceId) &&
      record && record.targets.length === 1 && target && actual && target.kind === (source.kind === "metadata" ? "source" : source.kind) &&
      actual.hash === record.sourceHash && actual.hash === source.payloadHash && actual.hash === digest(source.payload) &&
      actual.id === target.id && actual.owner === target.ownerPlanId && actual.identity === target.sourceIdentity);
    const effect = entry.effects[0];
    requireEvidence(actual.owner === head.id
      ? entry.effects.length === 1 && actual.identity === entry.identity && effect.targetId === actual.id &&
        effect.targetKind === target.kind && digest(effect.value) === actual.valueHash
      : !entry.effects.length && source.kind !== "metadata");
    if (source.kind === "metadata") continue;
    const raw = (source.payload as { raw: unknown }).raw;
    const parsed = componentSchema.safeParse(raw);
    requireEvidence(parsed.success && parsed.data.id === source.sourceId && !seen.has(source.sourceId), "body");
    seen.add(source.sourceId);
    rows.push({ kind: source.kind, sourceId: source.sourceId, payload: raw });
    if (source.kind === "component") components.set(source.sourceId, { id: actual.id });
  }
  requireEvidence(!byName.size);
  return { page, rows, components };
}
