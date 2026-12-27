import { UNCONFIRMED_ALERT } from "../../deliveries/operator-alert";
import { dismissedOperatorAlertSql, heldOperatorAlertSql, SUBSCRIBER_NOTICE_PREFIX } from "../../deliveries/mail-off";
import { subscribersSilentSql } from "../../subscriber-silence/repository";

const operatorMail = `n.kind='operator-alert' AND n.aggregate_id NOT LIKE '${SUBSCRIBER_NOTICE_PREFIX}%'`;

/** Neither stored envelopes, destinations nor raw provider errors leave this projection.
 * Operator alerts held while no mail sender is bound fold into one mail-off line; ones an operator dismissed
 * are not counted, since they are never mailed. */
export const notificationFollowUpsSql = `
SELECT 'notification-dispatch:' || n.id AS id,'notification-dispatch' AS kind,
  CASE WHEN n.kind='operator-alert' THEN 'Operator alert dispatch' ELSE 'Subscriber notification dispatch' END AS title,
  NULL AS owner_id,NULL AS owner_name,n.available_at AS due_at,
  CASE WHEN ${operatorMail} AND n.failed_at IS NOT NULL THEN 'Automatic attempts have stopped. Check the mail log and dismiss with a reason.'
    ELSE 'Complete notification dispatch or dismiss this failure with a reason.' END AS stop_condition,
  CASE WHEN ${operatorMail} AND (n.failed_at IS NOT NULL OR n.attempts>0)
      AND CASE WHEN json_valid(n.payload_json) THEN json_type(n.payload_json,'$.recipients')='array'
        AND (json_type(n.payload_json,'$.alertProgress') IS NULL OR n.last_error GLOB '* rejected mail with [45][0-9][0-9].') END
      THEN 'Earlier delivery is uncertain. Some messages may have arrived and some operators may have been missed. Check the mail log before contacting them.'
    WHEN ${operatorMail} AND n.last_error='${UNCONFIRMED_ALERT}' THEN '${UNCONFIRMED_ALERT}'
    WHEN ${operatorMail} AND n.failed_at IS NOT NULL THEN 'Operator alert dispatch failed. Check the mail log.'
    WHEN n.failed_at IS NOT NULL OR n.last_error IS NOT NULL THEN 'Notification dispatch failed; delivery remains pending.' END AS failure_message,
  CASE WHEN n.failed_at IS NOT NULL OR n.last_error IS NOT NULL THEN COALESCE(n.failed_at,n.updated_at) END AS failure_at,
  CASE WHEN ${operatorMail} THEN '/app/settings#notifications' ELSE '/app/subscribers?view=log' END AS link,
  json_array(n.id,n.attempts,n.available_at,n.failed_at,n.last_error IS NOT NULL,n.updated_at) AS occurrence,
  CASE WHEN ${operatorMail} AND (n.failed_at IS NOT NULL OR n.last_error IS NOT NULL) THEN n.id END AS alert_id
FROM notification_outbox n
WHERE n.completed_at IS NULL AND ((n.kind='operator-alert' AND NOT (${heldOperatorAlertSql("n")})) OR NOT ${subscribersSilentSql} AND EXISTS(
  SELECT 1 FROM notification_delivery_records d JOIN subscriber_directory s ON s.id=d.subscriber_id
  WHERE d.notification_event_id=n.aggregate_id AND d.outcome='queued' AND s.state='active'
    AND NOT EXISTS(SELECT 1 FROM notification_attempt_records accepted WHERE accepted.delivery_id=d.id AND (accepted.provider_message_id IS NOT NULL OR accepted.local_capture_id IS NOT NULL))))
UNION ALL
SELECT 'mail-off:operator-alerts','mail-off',
  CASE WHEN held.n=1 THEN '1 operator alert' ELSE held.n || ' operator alerts' END,
  NULL,NULL,held.since,'When a mail sender is connected, alerts older than a day go as one summary per operator.',NULL,NULL,'/app/settings#notifications',
  json_array(held.n,held.since),NULL
FROM (SELECT count(*) AS n,min(h.created_at) AS since FROM notification_outbox h
  WHERE ${heldOperatorAlertSql("h")} AND NOT ${dismissedOperatorAlertSql("h")}) held
WHERE held.n>0
UNION ALL
SELECT 'notification-delivery:' || d.id,'notification-delivery','Failed ' || d.channel || ' notification',
  NULL,NULL,COALESCE(d.outcome_at,d.updated_at),
  'Resolve the failed notification or dismiss it with a reason.',
  'Notification delivery failed or was not confirmed.',COALESCE(d.outcome_at,d.updated_at),'/app/subscribers?view=log',
  json_array(d.id,d.outcome_at,d.updated_at,(SELECT COUNT(*) FROM notification_attempt_records a WHERE a.delivery_id=d.id)),NULL
FROM notification_delivery_records d WHERE d.outcome='failed'`;
