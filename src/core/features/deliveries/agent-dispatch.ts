import { incidentDispatchAllowedSql, incidentFinalDeliverySql } from "./subscriber-eligibility";
import type { DispatchableDelivery } from "./repository";

// A queue ID identifies a durable, native publication. A signed agent policy
// cannot turn an earlier unknown or delegated publication into an operator act.
export const beforePublicationPolicy = "NOT EXISTS (SELECT 1 FROM lamp_publication_policy_floor WHERE id=1)";
export const operatorEvent = (kind: string, id: string) =>
  `EXISTS (SELECT 1 FROM lamp_operator_public_events origin WHERE origin.kind=${kind} AND origin.id=${id})`;

// Only repository-owned SQL expressions are passed here. Arguments are bound.
export function publicDispatchAllowed(db: D1Database, proof: string, values: (string | null)[]) {
  return db.prepare(`SELECT (${beforePublicationPolicy} OR (${proof})) AS allowed`).bind(...values)
    .first<number>("allowed").then(result => result === 1);
}

export function subscriberTransportAuthority(db: D1Database) {
  return (delivery: DispatchableDelivery, destination: string) => publicDispatchAllowed(db,
    `EXISTS (SELECT 1 FROM notification_delivery_records d JOIN subscriber_directory s ON s.id=d.subscriber_id
      WHERE d.id=? AND s.id=? AND s.channel=? AND s.destination=?
        AND ((s.state='active' AND ${incidentDispatchAllowedSql('d.notification_event_id', 'COALESCE((SELECT incident_id FROM incident_updates WHERE id=d.incident_update_id),(SELECT incident_id FROM incident_reports WHERE id=d.incident_report_id))')}) OR ${incidentFinalDeliverySql('d.notification_event_id')})
        AND d.notification_event_id=? AND ${operatorEvent("d.notification_event_type", "d.notification_event_id")})`,
    [delivery.id, delivery.subscriberId, delivery.channel, destination, delivery.notificationEventId]);
}
