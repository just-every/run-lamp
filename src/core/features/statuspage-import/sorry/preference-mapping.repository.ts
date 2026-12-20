import { sha256, type D1Sql } from "../../../../../modules/import-kit/src/d1/index";
import { guard } from "../../../../../modules/import-kit/src/d1/guards";
import { exactRows, selectedCounts } from "../../../../../modules/import-kit/src/d1/sets";
import { sql } from "../../../../../modules/import-kit/src/door/store";
import type { DoorSnapshot } from "../../../../../modules/import-kit/src/door/types";
import { decodeProvenance, effectIdentity } from "../../../../../modules/import-kit/src/storage/provenance";
import { sourceIdentity } from "../../../../../modules/import-kit/src/provenance/identity";
import { preferenceLineage } from "./preference-lineage.repository";
import { componentKind, digest, EvidenceError, publicEvidence, requireEvidence, type Head, type Mapping } from "./preference-evidence";
import { compareSorryComponents } from "./component-parity";
import { sealedDefaults, tablesOf } from "../native-tables";
import type { NativeValue, Row } from "../rows";
import type { ReadSource } from "../source";
import { readTargets } from "../targets";

export { digest, requireEvidence };

export function unchanged(table: string, key: string, ids: string[], rows: Row[]) {
  return [...selectedCounts(table, key, ids, rows), ...exactRows(table, Object.keys(rows[0] ?? {}), rows)];
}

export async function planBody(db: D1Database, id: string, hash: string, guards?: D1Sql[]) {
  // An authenticated head may contain subscriber rows in these same chunks.
  // Screen its inventory inside storage before returning any plan bytes.
  const { results } = await db.prepare(`WITH inventory AS (
      SELECT group_concat(body,'') AS snapshot FROM
        (SELECT body FROM ik_door_plan_chunks WHERE plan_id=?1 ORDER BY ordinal))
    SELECT plan_id,ordinal,body FROM ik_door_plan_chunks WHERE plan_id=?1 AND
      (SELECT CASE WHEN json_valid(snapshot) THEN
        json_type(snapshot,'$.plan.counts.byKind.subscriber') IS NULL END FROM inventory)
    ORDER BY ordinal`)
    .bind(id).all<Row>();
  const body = results.map(row => row.body).join("");
  if (!results.length || results.some((row, i) => row.ordinal !== i || typeof row.body !== "string" || !row.body) || sha256(body) !== hash) return null;
  guards?.push(...unchanged("ik_door_plan_chunks", "plan_id", [id], results));
  try { return JSON.parse(body) as DoorSnapshot; } catch { return null; }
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
  const head = await db.prepare(headSql).bind(key).first<Head>();
  requireEvidence(head, "head");
  requireEvidence(head.pending_id === null, "pending");
  guards?.push(guard(sql(`EXISTS(SELECT 1 FROM (${headSql}) WHERE id=? AND job_id=? AND snapshot_hash=? AND fingerprint=? AND bundle_sha256=? AND previous_id IS ? AND pending_id IS NULL)`,
    key, head.id, head.job_id, head.snapshot_hash, head.fingerprint, head.bundle_sha256, head.previous_id)));
  const { results, owners } = await preferenceLineage(db, key, head.id, guards);
  const provenance = results.map(({ owner, ...row }) => row);
  const native = await readTargets(db as never, "lamp", results.map(row => ({ targetKind: row.target_kind, targetId: row.target_id })));
  requireEvidence(native.length === results.length, "native");
  const mapping: Mapping = new Map();
  for (const [index, row] of results.entries()) {
    let p;
    try { p = decodeProvenance(row); }
    catch { throw new EvidenceError("provenance"); }
    const job = owners.get(row.owner);
    requireEvidence(job && p.jobId === job.id && Number.isInteger(row.ordinal) && Number(row.ordinal) >= 0 && Number(row.ordinal) < job.total && row.effect_ordinal === 0 &&
      p.sourceIdentity === sourceIdentity("lamp", job.namespace, p.sourceKind, p.sourceId) &&
      p.id === effectIdentity(p.jobId, p.sourceIdentity, 0) &&
      p.appliedRevision === digest([p.jobId, p.sourceIdentity, 0, "applied"]));
    const target = native[index];
    requireEvidence(target.targetKind === p.targetKind && target.targetId === p.targetId &&
      target.revision === p.appliedRevision && digest(target.value) === p.valueHash, "native");
    const name = p.sourceKind + ":" + p.sourceId;
    requireEvidence(!mapping.has(name) && (p.targetKind === p.sourceKind ||
      (p.targetKind === "source" && name === "metadata:sorry" && p.targetId === "business-door:sorry" && row.owner === head.id)));
    mapping.set(name, { id: p.targetId, owner: row.owner, identity: p.sourceIdentity, hash: p.sourceHash, valueHash: p.valueHash });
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
  return { head, mapping, job: owners.get(head.id)!, hash: digest([key, head, results]) };
}

export async function storedMapping(db: D1Database, key: string, guards: D1Sql[]) {
  const { head, mapping, job, hash } = await currentMapping(db, key, guards);
  const saved = await planBody(db, head.id, head.snapshot_hash, guards);
  return { head, hash, ...publicEvidence(saved, head, mapping, job) };
}

export async function reviewedMapping(db: D1Database, key: string, source: ReadSource, guards: D1Sql[]) {
  const { head, hash, page, components, rows } = await storedMapping(db, key, guards);
  requireEvidence(page === source.data.inactiveSorryPage &&
    compareSorryComponents(rows, source.records.filter(r => componentKind(r.kind))).matches);
  return { head, hash, components };
}
