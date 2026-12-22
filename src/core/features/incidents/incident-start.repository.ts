/** When the problem is known to have begun: the start its author gave, or the alert or
 * provider report that opened the incident. Creation stores its own time in opened_at when
 * nobody gave a start, and that only says when somebody saved a draft. */
export async function knownIncidentStart(db: D1Database, incidentId: string) {
  return db.prepare(`SELECT opened_at FROM incidents i WHERE i.id=? AND (i.opened_at<>i.created_at
    OR EXISTS(SELECT 1 FROM alert_receipts r WHERE r.incident_id=i.id AND r.state<>'invalid')
    OR EXISTS(SELECT 1 FROM alert_rule_runs r WHERE r.incident_id=i.id)
    OR EXISTS(SELECT 1 FROM vendor_evidence v WHERE v.incident_id=i.id))`).bind(incidentId).first<string>("opened_at");
}
