import type { Claim } from "../statuspage-import/rows";
import type { StatuspageUptime } from "../statuspage-import/component-uptime";

interface ComponentRecord { id: string; statuspage_uptime_json?: string | null; statuspage_showcase?: number | null }
interface GroupRecord { id: string; description?: string | null }

/** Supplemental source facts belong to the catalogue itself and travel in Lamp
 * archives independently of an import job's private, erasable source journal. */
export async function importedComponentFacts(db: D1Database, componentIds: string[], groupIds: string[]) {
  const components = componentIds.length
    ? db.prepare("SELECT * FROM components WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(componentIds)).all<ComponentRecord>()
    : Promise.resolve({ results: [] });
  const groups = groupIds.length
    ? db.prepare("SELECT * FROM component_groups WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(groupIds)).all<GroupRecord>()
    : Promise.resolve({ results: [] });
  const [componentRows, groupRows] = await Promise.all([components, groups]);
  const facts = new Map(componentRows.results.map(row => [row.id, {
    ranges: row.statuspage_uptime_json ? JSON.parse(row.statuspage_uptime_json) as StatuspageUptime[] : undefined,
    showcase: row.statuspage_showcase == null ? undefined : row.statuspage_showcase === 1,
  }]));
  return { components: facts, descriptions: new Map(groupRows.results.map(row => [row.id, row.description])) };
}

/** Read only the prior evidence for components in this Statuspage capture.
 * A catch-up may contain one period, one incident or just a catalogue edit. */
export async function savedStatuspageHistory(db: D1Database, sourceIds: string[]) {
  const savedUptime: Record<string, StatuspageUptime[]> = {};
  const savedClaims: Record<string, Claim[]> = {};
  if (sourceIds.length) {
    const ids = JSON.stringify(sourceIds);
    const imported = `SELECT p.target_id FROM ik_provenance p
      JOIN ik_door_plans d ON d.job_id=p.job_id
      WHERE p.destination='lamp' AND d.namespace='statuspage' AND p.target_kind='component' AND p.reversed=0
        AND json_extract(p.record_json,'$.sourceId') IN (SELECT value FROM json_each(?))`;
    const [ranges, claims] = await db.batch([
      db.prepare(`SELECT id,statuspage_uptime_json FROM components WHERE id IN (${imported}) AND statuspage_uptime_json IS NOT NULL`).bind(ids),
      db.prepare(`SELECT component_id AS componentId,cause_type AS causeType,cause_id AS causeId,state,changed_at AS changedAt
        FROM component_claim_events WHERE component_id IN (${imported}) AND cause_type IN ('incident','maintenance')
        ORDER BY changed_at,rowid`).bind(ids),
    ]);
    for (const row of ranges.results as Array<{ id: string; statuspage_uptime_json: string }>) savedUptime[row.id] = JSON.parse(row.statuspage_uptime_json);
    for (const claim of claims.results as unknown as Claim[]) (savedClaims[claim.componentId] ??= []).push(claim);
  }
  return { ...(Object.keys(savedUptime).length ? { savedUptime } : {}), ...(Object.keys(savedClaims).length ? { savedClaims } : {}) };
}
