import { moveInPlan } from './door-plan';
import { readPublicPlans } from "./public-plan-reader";
import type { ImportedPublicRecord } from "./public-addresses";

/** Public redirects survive a transfer of the native records. Older imports
 * and other providers still project their addresses from the retained journal. */
export async function readImportedPublicRecords(db: D1Database, readPlans = readPublicPlans): Promise<ImportedPublicRecord[]> {
  const rows = (await db.prepare("SELECT DISTINCT j.id,j.plan_json FROM ik_jobs j JOIN ik_provenance p ON p.job_id=j.id JOIN statuspage_import_targets t ON t.kind=p.target_kind AND t.id=p.target_id WHERE p.reversed=0 AND j.destination='lamp' AND (j.namespace IN ('statuspage','betterstack','instatus','sorry') OR EXISTS(SELECT 1 FROM ik_door_plans d WHERE d.job_id=j.id AND d.namespace IN ('statuspage','betterstack','instatus','sorry'))) AND p.target_kind IN ('incident','maintenance') AND (EXISTS(SELECT 1 FROM incidents WHERE id=p.target_id AND deleted_at IS NULL) OR EXISTS(SELECT 1 FROM maintenance WHERE id=p.target_id))").all<{ id: string; plan_json: string }>()).results;
  const plans = await readPlans(db, rows);
  const applied = (await db.prepare("SELECT p.job_id,p.ordinal,p.target_kind,p.target_id FROM ik_provenance p JOIN statuspage_import_targets t ON t.kind=p.target_kind AND t.id=p.target_id WHERE p.reversed=0 AND p.destination='lamp' AND p.target_kind IN ('incident','maintenance') AND (EXISTS(SELECT 1 FROM incidents WHERE id=p.target_id AND deleted_at IS NULL) OR EXISTS(SELECT 1 FROM maintenance WHERE id=p.target_id))").all<{ job_id: string; ordinal: number; target_kind: string; target_id: string }>()).results;
  const native = (await db.prepare(`SELECT 'statuspage' AS namespace, statuspage_id AS sourceId, 'incident' AS targetKind,
      id AS targetId,statuspage_shortlink AS shortlink FROM incidents WHERE deleted_at IS NULL AND statuspage_id IS NOT NULL
    UNION ALL SELECT 'statuspage',statuspage_id,'maintenance',id,statuspage_shortlink FROM maintenance WHERE statuspage_id IS NOT NULL`)
    .all<ImportedPublicRecord>()).results;
  const nativeTargets = new Set(native.map(row => row.targetKind + ":" + row.targetId));
  const journal = applied.flatMap((row) => {
    if (nativeTargets.has(row.target_kind + ":" + row.target_id)) return [];
    const plan = plans.get(row.job_id);
    const entry = plan && moveInPlan(plan).entries[row.ordinal];
    if (!entry || entry.erased) return [];
    const raw = (entry.source.payload as { raw?: { shortlink?: unknown } }).raw;
    return [{ namespace: entry.source.namespace, sourceId: entry.source.sourceId, targetKind: row.target_kind, targetId: row.target_id, shortlink: raw?.shortlink, publicAddresses: (entry.source.payload as { publicAddresses?: string[] }).publicAddresses }];
  });
  return [...native, ...journal];
}

/** A completed import owns the source feed even if it contains no incidents.
 * After undo, a retained native target keeps that compatibility feed alive. */
export async function readImportedNamespaces(db: D1Database): Promise<string[]> {
  const rows = await db.prepare("SELECT DISTINCT coalesce(d.namespace,j.namespace) AS namespace FROM ik_jobs j LEFT JOIN ik_door_plans d ON d.job_id=j.id WHERE j.destination='lamp' AND (j.namespace IN ('statuspage','betterstack','instatus','sorry') OR EXISTS(SELECT 1 FROM ik_door_plans d WHERE d.job_id=j.id AND d.namespace IN ('statuspage','betterstack','instatus','sorry'))) AND (j.state='completed' OR EXISTS(SELECT 1 FROM ik_provenance p JOIN statuspage_import_targets t ON t.kind=p.target_kind AND t.id=p.target_id WHERE p.job_id=j.id AND p.reversed=0))").all<{namespace: string}>();
  const namespaces = rows.results.map(row => row.namespace);
  if (!namespaces.includes("statuspage")) {
    const present = await db.prepare(`SELECT 1 FROM components WHERE statuspage_id IS NOT NULL
      UNION ALL SELECT 1 FROM component_groups WHERE statuspage_id IS NOT NULL
      UNION ALL SELECT 1 FROM incidents WHERE deleted_at IS NULL AND statuspage_id IS NOT NULL
      UNION ALL SELECT 1 FROM maintenance WHERE statuspage_id IS NOT NULL LIMIT 1`).first();
    if (present) namespaces.push("statuspage");
  }
  return namespaces;
}

/** The import sources whose completed import still holds email subscribers it carried, so a moved page can tell the
 * old page's subscribers they are still subscribed only when that is true. */
export async function readCarriedSubscriberNamespaces(db: D1Database): Promise<string[]> {
  const rows = await db.prepare(`SELECT DISTINCT coalesce(d.namespace,j.namespace) AS namespace FROM ik_provenance p JOIN ik_jobs j ON j.id=p.job_id
    LEFT JOIN ik_door_plans d ON d.job_id=j.id JOIN subscribers s ON s.id=p.target_id
    WHERE j.destination='lamp' AND j.state='completed' AND p.target_kind='subscriber' AND p.reversed=0 AND s.state='active'`).all<{ namespace: string }>();
  return rows.results.map((row) => row.namespace);
}
