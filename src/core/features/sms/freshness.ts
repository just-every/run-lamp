/** A text that has waited an hour is old news. Email and webhook retries end at the same age. */
export const SMS_MAX_AGE_MS = 3_600_000;

/** A text whose answer was lost, or whose sender stopped halfway. It may have arrived and is not sent again. */
export const unconfirmedSmsSql = (delivery: string) => `(${delivery}.outcome='sending' AND (${delivery}.outcome_at IS NULL OR unixepoch('now')-unixepoch(${delivery}.outcome_at)>=300))`;

/** Tells the owner why a text was never sent, or that nobody knows whether it was. */
export const smsReasonSql = (delivery: string) => `CASE WHEN ${delivery}.outcome='suppressed' AND unixepoch(${delivery}.outcome_at)-unixepoch(${delivery}.queued_at)>=${SMS_MAX_AGE_MS / 1000}
  THEN 'Not sent: this text had waited more than an hour.'
  WHEN ${unconfirmedSmsSql(delivery)} THEN 'Twilio did not confirm this text. It may have been sent, so Lamp does not send it again. Look in the Twilio message log.' END`;
