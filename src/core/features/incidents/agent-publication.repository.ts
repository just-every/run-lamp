import { beforePublicationPolicy } from "../deliveries/agent-dispatch";
import { eventPreferenceSql, incidentFollowRecipientSql, incidentThresholdSql, ordinarySubscriptionSql } from "../deliveries/subscriber-eligibility";

/** Count the largest possible delivery set for these channels before policy
 * runs. The native recipient statements still enforce each subscription's
 * consent, component selection and event preferences.
 */
export async function agentPublicationRecipientLimit(db: D1Database, incidentId: string, componentIds: string[], channels: string[]) {
  const row = await db.prepare(`
    WITH affected AS (
      SELECT id FROM components WHERE internal = 0 AND id IN (SELECT value FROM json_each(?))
    ), current AS (
      SELECT id, channel, selection_mode, event_kinds_json FROM subscriber_directory WHERE state = 'active'
    )
    SELECT
      (SELECT count(*) FROM current s WHERE s.channel IN ('email', 'webhook') AND (
        (s.channel IN (SELECT value FROM json_each(?)) AND ${eventPreferenceSql("incidents")} AND ${ordinarySubscriptionSql()}
          AND EXISTS (SELECT 1 FROM affected c WHERE s.selection_mode = 'all' OR EXISTS (
            SELECT 1 FROM subscriber_components sc WHERE sc.subscriber_id = s.id AND sc.component_id = c.id
          )))
        OR EXISTS (SELECT 1 FROM incident_subscriptions f WHERE f.incident_id = ? AND f.subscriber_id = s.id AND f.ended_at IS NULL)
      )) AS incidentSubscribers,
      (SELECT count(*) FROM affected c JOIN current s ON s.channel IN ('email', 'webhook', 'slack', 'teams')
        WHERE ${eventPreferenceSql("components")} AND ${ordinarySubscriptionSql()}
          AND (s.selection_mode = 'all' OR EXISTS (
            SELECT 1 FROM subscriber_components sc WHERE sc.subscriber_id = s.id AND sc.component_id = c.id
          ))) AS componentDeliveries,
      (SELECT count(*) FROM (
        SELECT s.id, r.deduplication_key
        FROM alert_sources s JOIN alert_receipts r ON r.source_id = s.id
        WHERE (s.responder_preset = 'pagerduty' OR s.vendor_preset IN ('jsm', 'opsgenie'))
          AND s.responder_sealed_credentials IS NOT NULL AND r.incident_id = ?
          AND r.deduplication_key IS NOT NULL AND r.state IN ('firing', 'recovered')
        GROUP BY s.id, r.deduplication_key
      )) AS responderDestinations
  `).bind(JSON.stringify(componentIds), JSON.stringify(channels), incidentId, incidentId)
    .first<{ incidentSubscribers: number; componentDeliveries: number; responderDestinations: number }>();
  if (!row) throw new Error("Incident publication recipients could not be read.");
  return row.incidentSubscribers + row.componentDeliveries + row.responderDestinations;
}

/** The delivery guard below refuses a publication that would text someone who follows this incident. */
export async function hasPaidIncidentFollower(db: D1Database, incidentId: string) {
  return await db.prepare(`SELECT 1 FROM subscriber_directory s WHERE s.channel = 'sms' AND s.state = 'active' AND s.destination NOT LIKE 'deleted:%'
    AND ${incidentFollowRecipientSql("?1", "?2", false)} LIMIT 1`).bind(incidentId, new Date().toISOString()).first() !== null;
}

/** The text message customers who would have had this update from a person. An
 * agent has no grant for a paid text, so its publication leaves them out. */
export async function textCustomersLeftOut(db: D1Database, updateId: string) {
  const chosen = `SELECT 1 FROM incident_components ic JOIN components c ON c.id = ic.component_id WHERE ic.incident_id = u.incident_id AND c.internal = 0`;
  return (await db.prepare(`SELECT count(*) AS count FROM incident_updates u
    JOIN audit_entries origin ON origin.id = u.id || '-audit' AND json_extract(origin.payload_json, '$.publicationOrigin') = 'agent'
    JOIN subscriber_directory s ON s.channel = 'sms' AND s.state = 'active' AND s.destination NOT LIKE 'deleted:%' AND s.created_at <= u.created_at
    WHERE u.id = ? AND ${beforePublicationPolicy} AND ${ordinarySubscriptionSql()} AND ${eventPreferenceSql("incidents")} AND ${incidentThresholdSql("u.incident_id")}
      AND EXISTS (${chosen}) AND (s.selection_mode = 'all' OR EXISTS (
        SELECT 1 FROM subscriber_components sc JOIN incident_components ic ON ic.component_id = sc.component_id
        WHERE sc.subscriber_id = s.id AND ic.incident_id = u.incident_id))
      AND NOT EXISTS (SELECT 1 FROM sms_deliveries d WHERE d.event_id = u.id AND d.subscriber_id = s.id)`).bind(updateId).first<{ count: number }>())!.count;
}

/** A person texts the update an agent published to the customers it left out, while it is still the latest one. */
export async function sendTextsForUpdate(db: D1Database, input: { incidentId: string; updateId: string; operatorId: string; at: string }, texts: D1PreparedStatement[]) {
  try {
    await db.batch([
      db.prepare(`INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, payload_json, created_at, updated_at)
        SELECT ?1 || '-texts-audit', 'incident-update', ?1, 'text-customers-included', ?2, '{}', ?3, ?3
        WHERE ${beforePublicationPolicy} AND EXISTS (SELECT 1 FROM incidents i WHERE i.id = ?4 AND i.public_hidden = 0 AND i.deleted_at IS NULL)
          AND ?1 = (SELECT u.id FROM incident_updates u WHERE u.incident_id = ?4 ORDER BY u.created_at DESC, u.id DESC LIMIT 1)
          AND EXISTS (SELECT 1 FROM audit_entries origin WHERE origin.id = ?1 || '-audit' AND json_extract(origin.payload_json, '$.publicationOrigin') = 'agent')
          AND NOT EXISTS (SELECT 1 FROM audit_entries sent WHERE sent.id = ?1 || '-texts-audit')`).bind(input.updateId, input.operatorId, input.at, input.incidentId),
      db.prepare("SELECT CASE WHEN changes() = 1 THEN 1 ELSE json('The incident changed') END"),
      ...texts,
    ]);
    return true;
  } catch (cause) {
    if (cause instanceof Error && /malformed JSON/i.test(cause.message)) return false;
    throw cause;
  }
}

/** Check what the ordinary publisher actually captured, in its transaction.
 * Paid SMS follows have no agent grant. A human may publish through the console.
 */
export function agentPublicationDeliveryGuard(db: D1Database, updateId: string, historyIds: string[], limit: number) {
  const componentIds = JSON.stringify(historyIds);
  return db.prepare(`
    SELECT CASE WHEN EXISTS (SELECT 1 FROM lamp_publication_policy_floor WHERE id=1)
      THEN json_extract('[]', '$[publication_policy_changed')
      WHEN EXISTS (SELECT 1 FROM sms_deliveries WHERE event_id = ? AND outcome = 'queued')
      THEN json_extract('[]', '$[paid_notification_requires_operator')
      WHEN (
        (SELECT count(*) FROM notification_deliveries WHERE incident_update_id = ?)
        + (SELECT count(*) FROM component_notification_deliveries WHERE notification_event_id IN (SELECT value FROM json_each(?)))
        + (SELECT count(*) FROM channel_subscriber_events WHERE kind = 'component' AND event_id IN (SELECT value FROM json_each(?)))
        + (SELECT count(*) FROM alert_responder_posts WHERE incident_update_id = ?)
      ) > ? THEN json_extract('[]', '$[publication_audience_changed') ELSE 1 END
  `).bind(updateId, updateId, componentIds, componentIds, updateId, limit);
}

export class AgentPublicationDeliveryError extends Error {
  constructor(readonly code: "paid_notification_requires_operator" | "publication_audience_changed" | "publication_policy_changed") {
    super(code);
  }
}
