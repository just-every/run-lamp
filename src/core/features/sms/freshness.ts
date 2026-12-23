/** A text that has waited an hour is old news. Email and webhook retries end at the same age. */
export const SMS_MAX_AGE_MS = 3_600_000;

/** Tells the owner why a waiting text was never sent. */
export const staleSmsReasonSql = (delivery: string) => `CASE WHEN ${delivery}.outcome='suppressed' AND unixepoch(${delivery}.outcome_at)-unixepoch(${delivery}.queued_at)>=${SMS_MAX_AGE_MS / 1000}
  THEN 'Not sent: this text had waited more than an hour.' END`;
