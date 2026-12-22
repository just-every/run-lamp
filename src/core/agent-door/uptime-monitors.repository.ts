import { recoveryIncidentsSql } from "../features/incidents/recovery-repository";

// Match intake's effective preset. Never load source credentials, receipt
// payloads or monitor names to answer a question about configured IDs.
const uptime = "COALESCE(vendor_preset,responder_preset,uptime_preset,grouped_preset,preset)='uptime'";

type Mapping = { source_id: string; monitor_id: string };

export async function configuredUptimeMonitors(db: D1Database, componentId: string) {
  // Read the destination and its picks together. An unmapped component has
  // one null row, while a deleted destination has none, even with stale picks.
  const rows = await db.prepare(`WITH picks AS (
      SELECT s.id AS source_id, json_extract(m.value, '$.monitorId') AS monitor_id
      FROM alert_sources s, json_each(s.monitor_mappings_json) m
      WHERE ${uptime}
        AND m.type='object' AND json_extract(m.value, '$.componentId')=?1
        AND json_type(m.value, '$.monitorId')='text' AND length(monitor_id) BETWEEN 1 AND 200
    )
    SELECT source_id, monitor_id FROM components LEFT JOIN picks ON true
    WHERE components.id=?1 ORDER BY source_id, monitor_id`)
    .bind(componentId).all<Mapping | { source_id: null; monitor_id: null }>();
  return rows.results.length ? rows.results.filter(row => row.source_id !== null) : null;
}

/** The Uptime monitors whose alerts hold one incident open, by the alert key that intake stored. */
export async function incidentUptimeMonitors(db: D1Database, incidentId: string) {
  const { results } = await db.prepare(`SELECT DISTINCT s.id AS source_id, s.name AS source, r.deduplication_key AS key,
      json_extract(r.deduplication_key, '$[0]') AS monitor_id
    FROM alert_receipts r JOIN alert_sources s ON s.id=r.source_id
    WHERE r.incident_id IN (${recoveryIncidentsSql}) AND ${uptime} AND r.state<>'invalid' AND json_valid(r.deduplication_key)`)
    .bind(incidentId).all<Mapping & { source: string; key: string }>();
  return results;
}

/** A never-published incident that an alert opened for this operator, whether or not its wording was edited. */
export function alertDraft(db: D1Database, incidentId: string, operator: string) {
  return db.prepare(`SELECT i.lifecycle FROM incidents i JOIN incident_drafts d ON d.incident_id=i.id
    WHERE i.id=? AND i.deleted_at IS NULL AND i.created_by_operator_id=? AND d.author_operator_id=?
      AND NOT EXISTS (SELECT 1 FROM incident_updates WHERE incident_id=i.id)
      AND EXISTS (SELECT 1 FROM alert_receipts WHERE incident_id=i.id)`)
    .bind(incidentId, operator, operator).first<{ lifecycle: string }>();
}

export interface MappingSource {
  id: string;
  name: string;
  updatedAt: string;
  mappings: string;
}

export function mappingSource(db: D1Database, id: string) {
  return db.prepare(`SELECT id, name, updated_at AS updatedAt, monitor_mappings_json AS mappings
    FROM alert_sources WHERE id=? AND ${uptime}`).bind(id).first<MappingSource>();
}

// Check only the selected destinations. A stale link to a deleted component
// must remain visible and removable without blocking unrelated changes.
const destinationsExist = `NOT EXISTS(SELECT 1 FROM json_each(?) d
  WHERE NOT EXISTS(SELECT 1 FROM components WHERE id=d.value))`;

export function validDestinations(db: D1Database, ids: string[]) {
  return db.prepare(`SELECT ${destinationsExist} AS valid`).bind(JSON.stringify(ids)).first<number>("valid");
}

export async function saveMappings(db: D1Database, operator: string, prior: MappingSource, mappings: string, ids: string[]) {
  // Compare the exact stored document as well as the intake version. Never
  // re-create a removed source or write back any of its connection settings.
  const updatedAt = new Date(Math.max(Date.now(), Date.parse(prior.updatedAt) + 1)).toISOString();
  const result = await db.prepare(`UPDATE alert_sources SET monitor_mappings_json=?, updated_at=?
    WHERE id=? AND ${uptime} AND name=? AND updated_at=? AND monitor_mappings_json=?
      AND ${destinationsExist}
      AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin'))
      AND NOT EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1)`)
    .bind(mappings, updatedAt, prior.id, prior.name, prior.updatedAt, prior.mappings, JSON.stringify(ids), operator).run();
  return result.meta.changes === 1 ? { ...prior, mappings, updatedAt } : null;
}
