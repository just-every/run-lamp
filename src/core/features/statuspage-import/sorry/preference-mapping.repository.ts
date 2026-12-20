import { canonicalJson, sha256, type D1Sql } from "../../../../../modules/import-kit/src/d1/index";
import { verifyParsedPlan } from "../../../../../modules/import-kit/src/d1/verified-plan";
import { exactRows, selectedCounts } from "../../../../../modules/import-kit/src/d1/sets";
import { assertion, sql } from "../../../../../modules/import-kit/src/door/store";
import type { DoorSnapshot } from "../../../../../modules/import-kit/src/door/types";
import { decodeProvenance } from "../../../../../modules/import-kit/src/storage/provenance";
import { sorryIntake } from "../door-plan";
import { sealedDefaults, tablesOf } from "../native-tables";
import type { NativeValue, Row } from "../rows";
import type { ReadSource } from "../source";
import { readTargets } from "../targets";

export const digest = (value: unknown) => sha256(canonicalJson(value));
export function requireEvidence(test: unknown): asserts test {
  if (!test) throw new Error("PREFERENCE_EVIDENCE_CHANGED");
}

export function unchanged(table: string, key: string, ids: string[], rows: Row[]) {
  return [...selectedCounts(table, key, ids, rows), ...exactRows(table, Object.keys(rows[0] ?? {}), rows)];
}

export async function planBody(db: D1Database, id: string, hash: string, guards?: D1Sql[]) {
  const { results } = await db.prepare("SELECT plan_id,ordinal,body FROM ik_door_plan_chunks WHERE plan_id=? ORDER BY ordinal")
    .bind(id).all<Row>();
  const body = results.map(row => row.body).join("");
  if (!results.length || results.some((row, i) => row.ordinal !== i) || sha256(body) !== hash) return null;
  guards?.push(...unchanged("ik_door_plan_chunks", "plan_id", [id], results));
  return JSON.parse(body) as DoorSnapshot;
}

const headSql = `SELECT p.id,p.snapshot_hash,p.fingerprint,p.bundle_sha256,p.previous_id,p.job_id,n.pending_id
  FROM ik_door_namespaces n JOIN ik_door_plans p ON p.id=n.head_id AND p.namespace=n.namespace AND p.installation_id=n.installation_id
  JOIN ik_jobs j ON j.id=p.job_id AND j.destination='lamp' AND j.state='completed' AND j.checkpoint=j.total
    AND j.fingerprint=p.fingerprint AND j.operation_key='door:'||p.id
  WHERE n.installation_id=? AND n.namespace='sorry' AND p.complete=1`;

/** A public import owns the mapping. Check the exact native values against
 * unreversed provenance, including targets inherited by a later head. The
 * digest binds subsequent reads to the same head and ownership records. */
export async function currentMapping(db: D1Database, key: string, guards?: D1Sql[]) {
  const head = await db.prepare(headSql).bind(key).first<{
    id: string; job_id: string; snapshot_hash: string; fingerprint: string; bundle_sha256: string;
    previous_id: string | null; pending_id: string | null;
  }>();
  requireEvidence(head && !head.pending_id);
  guards?.push(assertion(sql(`EXISTS(SELECT 1 FROM (${headSql}) WHERE id=? AND job_id=? AND snapshot_hash=? AND fingerprint=? AND bundle_sha256=? AND previous_id IS ? AND pending_id IS NULL)`,
    key, head.id, head.job_id, head.snapshot_hash, head.fingerprint, head.bundle_sha256, head.previous_id)));
  const { results } = await db.prepare(`WITH RECURSIVE lineage(id) AS (
      SELECT ? UNION SELECT d.previous_id FROM ik_door_plans d JOIN lineage l ON l.id=d.id
        WHERE d.namespace='sorry' AND d.installation_id=? AND d.previous_id IS NOT NULL)
    SELECT p.*,d.id AS owner FROM ik_provenance p JOIN ik_door_plans d ON p.job_id=d.job_id
    JOIN ik_jobs j ON j.id=p.job_id AND j.state='completed' AND j.destination='lamp'
    WHERE d.id IN (SELECT id FROM lineage) AND d.installation_id=? AND d.namespace='sorry' AND d.complete=1
      AND p.destination='lamp' AND p.reversed=0 AND p.target_kind IN ('component','group','source')
    ORDER BY p.target_kind,p.target_id`).bind(head.id, key, key).all<Row & { owner: string; record_json: string; target_kind: string; target_id: string }>();
  const provenance = results.map(({ owner, ...row }) => row);
  const native = await readTargets(db as never, "lamp", results.map(row => ({ targetKind: row.target_kind, targetId: row.target_id })));
  requireEvidence(native.length === results.length);
  const mapping = new Map<string, { id: string; owner: string; identity: string; hash: string }>();
  for (const [index, row] of results.entries()) {
    let p;
    try { p = decodeProvenance(row); }
    catch { throw new Error("PREFERENCE_EVIDENCE_CHANGED"); }
    const target = native[index];
    requireEvidence(target.targetKind === p.targetKind && target.targetId === p.targetId &&
      target.revision === p.appliedRevision && digest(target.value) === p.valueHash);
    const name = p.sourceKind + ":" + p.sourceId;
    requireEvidence(!mapping.has(name) && (p.targetKind === p.sourceKind ||
      (p.targetKind === "source" && name === "metadata:sorry" && row.owner === head.id)));
    mapping.set(name, { id: p.targetId, owner: row.owner, identity: p.sourceIdentity, hash: p.sourceHash });
  }
  requireEvidence(mapping.has("metadata:sorry"));
  guards?.push(...unchanged("ik_provenance", "id", provenance.map(row => String(row.id)), provenance));
  if (guards) for (const kind of ["component", "group", "source"]) {
    const targets = native.filter(t => t.targetKind === kind);
    const ids = targets.map(t => t.targetId);
    const source = kind === "source";
    guards.push(...unchanged(source ? "statuspage_import_source_targets" : "statuspage_import_targets", "id", ids,
      targets.map(t => ({ ...(source ? {} : { kind }), id: t.targetId, revision: t.revision! }))));
    for (const [table, column] of Object.entries(tablesOf(kind))) {
      const rows = targets.flatMap(t => (t.value as unknown as NativeValue).tables[table] ?? []);
      guards.push(...unchanged(table, column, ids, rows.map(row => ({ ...sealedDefaults[table], ...row }))));
    }
  }
  return { head, mapping, hash: digest([key, head, results]) };
}

/** Compare the actual Sorry records, ignoring response-envelope field
 * paths. A matching name, cardinality or generated target ID is insufficient. */
export async function reviewedMapping(db: D1Database, key: string, source: ReadSource, guards: D1Sql[]) {
  const { head, mapping, hash } = await currentMapping(db, key, guards);
  const saved = await planBody(db, head.id, head.snapshot_hash, guards);
  requireEvidence(!head.pending_id && saved && saved.id === head.id && saved.namespace === "sorry" &&
    saved.bundleSha256 === head.bundle_sha256 && saved.previous === head.previous_id &&
    saved.plan.destination === "lamp" && saved.plan.namespace === saved.kitNamespace &&
    saved.plan.fingerprint === head.fingerprint && verifyParsedPlan(saved.plan) === head.fingerprint);
  const metadata = saved.plan.entries.find(e => e.source.kind === "metadata")?.source.payload as
    { fieldMetadata?: Record<string, { page?: { id?: string } }> } | undefined;
  const page = source.data.inactiveSorryPage;
  requireEvidence(page && sorryIntake(saved.plan).pageId === page && metadata?.fieldMetadata?.["sorry-status.json"]?.page?.id === page);
  const relevant = (kind: string) => kind === "component" || kind === "group";
  const records = new Map(saved.records.filter(r => relevant(r.kind)).map(r => [r.kind + ":" + r.sourceId, r]));
  const entries = new Map(saved.plan.entries.map(e => [e.source.kind + ":" + e.source.sourceId, e]));
  const incoming = source.records.filter(r => relevant(r.kind));
  requireEvidence(incoming.length === records.size && mapping.size === records.size + 1);
  const components = new Map<string, { id: string }>();
  for (const row of incoming) {
    const name = row.kind + ":" + row.sourceId, prior = records.get(name), actual = mapping.get(name), entry = entries.get(name);
    const target = prior?.targets[0];
    requireEvidence(entry && !entry.erased && !entry.rejection && digest((entry.source.payload as { raw: unknown }).raw) === digest(row.payload) &&
      prior && prior.targets.length === 1 && target && target.kind === row.kind && actual &&
      actual.hash === prior.sourceHash && actual.id === target.id && actual.owner === target.ownerPlanId && actual.identity === target.sourceIdentity);
    if (row.kind === "component") components.set(row.sourceId, { id: actual.id });
  }
  return { head, hash, components };
}
