/** An operator-alert row's last_error while no mail sender is bound. Dispatch
 * releases such rows once a sender exists; Overview folds them into one line. */
export const MAIL_SENDER_UNAVAILABLE = "mail.sender.v1 is unavailable.";

/** Held alerts older than this go as one digest per operator when a sender binds, not one mail each. */
export const HELD_ALERT_DIGEST_AGE_MS = 24 * 60 * 60 * 1000;

/** Payload keys a held row gets when a sender binds: sent on its own (released), summarised in a digest, or dismissed.
 * Either makes the row no longer held, so the step runs once per row whatever error a later send raises. */
export const HELD_RELEASED_AT = "heldReleasedAt";
export const HELD_DIGESTED_AT = "heldDigestedAt";
export const HELD_DISMISSED_AT = "heldDismissedAt";

const payloadKey = (alias: string, key: string) => `CASE WHEN json_valid(${alias}.payload_json) THEN json_extract(${alias}.payload_json,'$.${key}') END`;

/** A row held while no sender was bound: an unsent operator alert that failed for the missing sender and has
 * not been released since. */
export const heldOperatorAlertSql = (alias: string) => `${alias}.kind='operator-alert' AND ${alias}.completed_at IS NULL
  AND ${alias}.last_error IS '${MAIL_SENDER_UNAVAILABLE}' AND ${payloadKey(alias, HELD_RELEASED_AT)} IS NULL`;

/** An operator dismissed this row's dispatch failure on Overview (any occurrence): it is never mailed. */
export const dismissedOperatorAlertSql = (alias: string) =>
  `EXISTS(SELECT 1 FROM follow_up_dismissals fud WHERE fud.follow_up_id='notification-dispatch:' || ${alias}.id)`;

/** The webhook-deactivated notice shares the operator-alert kind but goes to the subscriber's own contact. */
export const SUBSCRIBER_NOTICE_PREFIX = "webhook-deactivated/";
