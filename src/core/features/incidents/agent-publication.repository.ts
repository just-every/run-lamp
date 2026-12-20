import type { IncidentPublishRecord } from "./repository";
import { eventPreferenceSql, ordinarySubscriptionSql } from "../deliveries/subscriber-eligibility";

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

/** Check what the ordinary publisher actually captured, in its transaction.
 * Paid SMS follows have no agent grant. A human may publish through the console.
 */
export function agentPublicationDeliveryGuard(db: D1Database, updateId: string, historyIds: string[],
  { recipientLimit, effectGuard }: NonNullable<IncidentPublishRecord["agentPublication"]>) {
  // Keep the floor for legacy callers, including restored installations. For
  // a qualified page publication, recheck authority and roll back the whole
  // batch if native selection captured any downstream work.
  const denied = effectGuard ? `NOT (${effectGuard.sql})` : "EXISTS (SELECT 1 FROM lamp_publication_policy_floor WHERE id=1)";
  const componentIds = JSON.stringify(historyIds);
  return db.prepare(`
    SELECT CASE WHEN ${denied}
      THEN json_extract('[]', '$[publication_policy_changed')
      WHEN EXISTS (SELECT 1 FROM sms_deliveries WHERE event_id = ? AND outcome = 'queued')
      THEN json_extract('[]', '$[paid_notification_requires_operator')
      WHEN (
        (SELECT count(*) FROM notification_deliveries WHERE incident_update_id = ?)
        + (SELECT count(*) FROM component_notification_deliveries WHERE notification_event_id IN (SELECT value FROM json_each(?)))
        + (SELECT count(*) FROM channel_subscriber_events WHERE kind = 'component' AND event_id IN (SELECT value FROM json_each(?)))
        + (SELECT count(*) FROM alert_responder_posts WHERE incident_update_id = ?)
      ) > ? THEN json_extract('[]', '$[${effectGuard ? "publication_delivery_unsupported" : "publication_audience_changed"}') ELSE 1 END
  `).bind(...effectGuard?.values ?? [], updateId, updateId, componentIds, componentIds, updateId, effectGuard ? 0 : recipientLimit);
}

export class AgentPublicationDeliveryError extends Error {
  constructor(readonly code: "paid_notification_requires_operator" | "publication_audience_changed" | "publication_policy_changed" | "publication_delivery_unsupported") {
    super(code);
  }
}
