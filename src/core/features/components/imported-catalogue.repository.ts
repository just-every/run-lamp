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
