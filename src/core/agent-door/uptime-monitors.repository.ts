// Match intake's effective preset. Never load source credentials, receipt
// payloads or monitor names to answer a question about configured IDs.
export async function configuredUptimeMonitors(db: D1Database, componentId: string) {
  const rows = await db.prepare(`SELECT s.id AS source_id, json_extract(m.value, '$.monitorId') AS monitor_id
    FROM alert_sources s, json_each(s.monitor_mappings_json) m
    WHERE COALESCE(s.vendor_preset,s.responder_preset,s.uptime_preset,s.grouped_preset,s.preset)='uptime'
      AND m.type='object' AND json_extract(m.value, '$.componentId')=?
      AND json_type(m.value, '$.monitorId')='text' AND length(monitor_id) BETWEEN 1 AND 200
    ORDER BY source_id, monitor_id`).bind(componentId).all<{ source_id: string; monitor_id: string }>();
  return rows.results;
}
