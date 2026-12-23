import { publicPeakImpactSql } from "../public-snapshot/public-impact";
import { publicIncidentSubscriptionSql } from "../subscribers/incident-visibility";

/** Eligibility belongs to the committed recipient set, before any provider call. */
export function eventPreferenceSql(kind: "incidents" | "maintenance" | "components", subscriber = "s") {
  return `EXISTS (SELECT 1 FROM json_each(${subscriber}.event_kinds_json) preference WHERE preference.value = '${kind}')`;
}

// A threshold reads the public peak: whether a subscriber is mailed must not reveal an internal component's severity.
export function incidentThresholdSql(incident: string, subscriber = "s") {
  return `(${subscriber}.minimum_impact IS NULL OR EXISTS (SELECT 1 FROM incidents threshold_incident WHERE threshold_incident.id = ${incident} AND COALESCE(threshold_incident.impact_override, CASE ${publicPeakImpactSql("threshold_incident")} WHEN 'Major outage' THEN 'critical' WHEN 'Partially unavailable' THEN 'major' WHEN 'Degraded performance' THEN 'minor' ELSE 'none' END) IN ('major','critical')))`;
}

/** Incident follows do not inherit page-wide component, threshold or event
 * preferences. Their only audience is the one incident selected at opt-in. */
export function ordinarySubscriptionSql(subscriber = "s") {
  return `NOT EXISTS(SELECT 1 FROM incident_subscriptions incident_follow WHERE incident_follow.subscriber_id=${subscriber}.id)`;
}

export function incidentFollowRecipientSql(incident: string, at: string, report: boolean, subscriber = "s") {
  return `EXISTS(SELECT 1 FROM incident_subscriptions incident_follow WHERE incident_follow.subscriber_id=${subscriber}.id
    AND incident_follow.incident_id=${incident} AND incident_follow.ended_at IS NULL
    AND incident_follow.created_at<=${at}${report?" AND incident_follow.include_report=1":""}
    AND EXISTS(SELECT 1 FROM incidents followed_incident WHERE followed_incident.id=incident_follow.incident_id AND ${publicIncidentSubscriptionSql("followed_incident")})
    AND (incident_follow.resolution_at IS NULL OR incident_follow.resolution_at>strftime('%Y-%m-%dT%H:%M:%fZ',${at},'-30 days')))`;
}

/** One address, one message per event: somebody who subscribes to the page and also follows the incident gets the
 * page's copy. Takes the event id as its only bind, and belongs in a statement after the page's own recipients. A
 * webhook that asked for another format than the page's copy still gets its own. */
export function withoutPageCopySql(deliveries: string, event: string, subscriber = "s") {
  return `NOT EXISTS(SELECT 1 FROM subscribers page_subscriber JOIN ${deliveries} page_copy ON page_copy.subscriber_id=page_subscriber.id AND page_copy.${event}=?
    WHERE page_subscriber.destination=${subscriber}.destination AND page_copy.outcome<>'suppressed'
    AND COALESCE(page_subscriber.webhook_format,'lamp')=COALESCE(${subscriber}.webhook_format,'lamp'))`;
}

/** A report is captured before ending the subscription. Only that final event
 * may still dispatch, and explicit unsubscribe/erasure always overrides it. */
export function incidentFinalDeliverySql(event: string, subscriber="s") {
  return `EXISTS(SELECT 1 FROM incident_subscriptions incident_follow WHERE incident_follow.subscriber_id=${subscriber}.id
    AND incident_follow.ended_at IS NOT NULL AND incident_follow.final_event_id=${event}
    AND EXISTS(SELECT 1 FROM incidents followed_incident WHERE followed_incident.id=incident_follow.incident_id AND ${publicIncidentSubscriptionSql("followed_incident")})
    AND ${subscriber}.deactivation_reason='incident-follow-ended'
    AND incident_follow.ended_at>strftime('%Y-%m-%dT%H:%M:%fZ','now','-24 hours')
    AND ${subscriber}.destination NOT LIKE 'deleted:%')`;
}

export function incidentDispatchAllowedSql(event: string, incident: string, subscriber="s") {
  return `(${ordinarySubscriptionSql(subscriber)} OR EXISTS(SELECT 1 FROM incident_subscriptions incident_follow
    WHERE incident_follow.subscriber_id=${subscriber}.id AND incident_follow.incident_id=${incident}
      AND EXISTS(SELECT 1 FROM incidents followed_incident WHERE followed_incident.id=incident_follow.incident_id AND ${publicIncidentSubscriptionSql("followed_incident")})
      AND incident_follow.ended_at IS NULL
      AND (incident_follow.resolution_at IS NULL OR incident_follow.resolution_at>strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 days')))
    OR ${incidentFinalDeliverySql(event,subscriber)})`;
}
