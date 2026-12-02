import type { ImportPlan } from '../../../../modules/import-kit/src/d1/index';
import { readImportedPublicRecords, readImportedNamespaces } from './alias-repository';
import { sourceReaderGaps, type CutoverPreview } from './cutover';
import { resolvePublicAddresses, sourceFeedPaths } from './public-addresses';

/** Project surviving native targets, never promise a removed/edited-away destination. */
export async function readCutover(db: D1Database, jobId: string, plan: ImportPlan): Promise<CutoverPreview> {
  const [records, namespaces, targets, subscriptions] = await Promise.all([
    readImportedPublicRecords(db), readImportedNamespaces(db),
    db.prepare("SELECT id,reference,'incident' AS kind FROM incidents WHERE deleted_at IS NULL UNION ALL SELECT id,reference,'maintenance' AS kind FROM maintenance").all<{id: string; reference: string; kind: string}>(),
    db.prepare(`SELECT count(*) AS total, count(*) FILTER (WHERE s.state <> 'active') AS inactive
      FROM ik_provenance p JOIN subscribers s ON s.id=p.target_id
      WHERE p.job_id=? AND p.target_kind='subscriber' AND p.reversed=0 AND s.destination <> 'deleted:' || s.id`).bind(jobId).first<{total: number; inactive: number}>(),
  ]);
  const jobPaths = new Set(plan.entries.filter(entry => !entry.erased).flatMap(entry => entry.effects).map(effect => effect.targetId));
  // Resolve globally before selecting this job, so cross-job collisions stay unavailable.
  const jobTargets = new Set(targets.results.filter(row => jobPaths.has(row.id)).map(row => `/${row.kind === 'incident' ? 'incidents' : 'maintenance'}/${row.reference}`));
  const all = resolvePublicAddresses(records.flatMap(record => {
    const native = targets.results.find(row => row.id === record.targetId && row.kind === record.targetKind);
    return native ? [{ ...record, target: `/${record.targetKind === 'incident' ? 'incidents' : 'maintenance'}/${native.reference}` }] : [];
  }));
  const rows = [...all.aliases].filter(([, row]) => jobTargets.has(row.target)).map(([path, row]) => ({ path, address: row.address, target: row.target }));
  const selected = records.filter(record => jobPaths.has(record.targetId));
  const gaps = resolvePublicAddresses(selected.map(record => ({ ...record, target: `${record.targetKind}:${record.targetId}` }))).unavailable;
  const conflicts = all.unavailable.filter(reason => reason.includes("conflicts") && selected.some(record => reason.includes(record.sourceId)));
  return { source: plan.namespace, readerGaps: sourceReaderGaps(plan.namespace), rows: rows.slice(0, 25), total: rows.length, unavailable: [...new Set([...gaps, ...conflicts])], feeds: namespaces.includes(plan.namespace) ? [...sourceFeedPaths[plan.namespace] ?? []] : [], subscribers: Number(subscriptions?.total ?? 0), inactiveSubscribers: Number(subscriptions?.inactive ?? 0) };
}
