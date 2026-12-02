import { readPublicPlans } from "../statuspage-import/public-plan-reader";
import { stableId } from "../statuspage-import/rows";

/** A Statuspage import: one made before the import door, or a door import of the Statuspage source. */
const statuspageJob = "(j.namespace='statuspage' OR EXISTS(SELECT 1 FROM ik_door_plans d WHERE d.job_id=j.id AND d.namespace='statuspage'))";

/** New imports keep public identities on the native records so clean restores
 * serve the same IDs. Existing journals supply IDs for older imports. */
export async function loadPublicApiIds(db: D1Database, readPlans = readPublicPlans): Promise<Record<string, string>> {
  const [jobs, applied] = await db.batch<{ id: string; plan_json: string } | { job_id: string; ordinal: number; target_id: string }>([
    db.prepare(`SELECT DISTINCT j.id,j.plan_json FROM ik_jobs j JOIN ik_provenance p ON p.job_id=j.id WHERE ${statuspageJob} AND j.destination='lamp' AND p.reversed=0`),
    db.prepare(`SELECT p.job_id,p.ordinal,p.target_id FROM ik_provenance p JOIN ik_jobs j ON j.id=p.job_id WHERE ${statuspageJob} AND p.destination='lamp' AND p.reversed=0`),
  ]);
  const plans = await readPlans(db, jobs!.results as Array<{ id: string; plan_json: string }>);
  const ids: Record<string, string> = {};
  for (const row of applied!.results as Array<{ job_id: string; ordinal: number; target_id: string }>) {
    const entry = plans.get(row.job_id)?.entries[row.ordinal];
    if (!entry || entry.erased) continue;
    if (/^[a-z0-9]{12}$/.test(entry.source.sourceId)) ids[row.target_id] = entry.source.sourceId;
    const raw = (entry.source.payload as { raw?: { incident_updates?: Array<{ id: string; display_at?: string | null; created_at: string }> } }).raw;
    for (const update of raw?.incident_updates ?? []) {
      if (/^[a-z0-9]{12}$/.test(update.id)) ids[stableId(`${entry.source.kind === "maintenance" ? "maintenance" : "incident"}-update:${update.id}`, update.display_at ?? update.created_at)] = update.id;
    }
  }
  // D1 limits a compound SELECT to five terms. Keep the two record sets
  // below that bound, and fetch their IDs in one indexed read.
  const identifiers = (table: string) => `SELECT id,statuspage_id FROM ${table} WHERE statuspage_id IS NOT NULL`;
  const catalogue = ["component_groups", "components"].map(identifiers).join(" UNION ALL ");
  const history = ["incidents", "maintenance", "incident_updates", "import_maintenance_updates"].map(identifiers).join(" UNION ALL ");
  const native = await db.prepare(`SELECT * FROM (${catalogue}) UNION ALL SELECT * FROM (${history})`)
    .all<{ id: string; statuspage_id: string }>();
  for (const row of native.results) {
    if (/^[a-z0-9]{12}$/.test(row.statuspage_id)) ids[row.id] = row.statuspage_id;
  }
  return ids;
}
