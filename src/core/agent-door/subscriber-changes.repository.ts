import type { SubscriberChannel } from "../features/subscribers/limits";

export const CHANGE_CHANNELS = ["email", "webhook", "slack", "teams", "sms"] as const satisfies readonly SubscriberChannel[];
export const LEAVE_CAUSES = ["unsubscribed", "bounced", "complained", "deactivated", "follow_ended", "erased", "expired_unconfirmed"] as const;
type Cause = typeof LEAVE_CAUSES[number];
type Channel = typeof CHANGE_CHANNELS[number];

// Only the reasons Lamp's own live paths write. An import or a restore can carry other wording for a departure
// that never happened here, so it stays unattributed.
const causeSql = `CASE s.deactivation_reason
  WHEN 'unsubscribed' THEN 'unsubscribed' WHEN 'SMS STOP' THEN 'unsubscribed'
  WHEN 'hard bounce' THEN 'bounced' WHEN 'five consecutive soft bounces' THEN 'bounced'
  WHEN 'spam complaint' THEN 'complained'
  WHEN 'ten consecutive webhook delivery failures' THEN 'deactivated' WHEN '10 consecutive webhook failures' THEN 'deactivated'
  WHEN 'channel_is_archived' THEN 'deactivated' WHEN 'app_uninstalled' THEN 'deactivated' WHEN 'tokens_revoked' THEN 'deactivated'
  WHEN 'incident-follow-ended' THEN 'follow_ended'
  -- Erasure overwrites an earlier reason. It was itself the departure only if it also ended live links.
  WHEN 'deleted by operator' THEN CASE WHEN EXISTS (SELECT 1 FROM subscriber_tokens t
    WHERE t.subscriber_id=s.id AND t.revoked_at=s.deactivated_at) THEN 'erased' END
  END`;

// Confirming ends the confirm link alone. Leaving ends every link at the same instant, and a link that merely
// expired is ended after its deadline. The number behind an SMS consent goes with erasure.
const confirmationsSql = `
  SELECT s.channel, t.revoked_at AS at FROM subscriber_tokens t JOIN subscriber_directory s ON s.id=t.subscriber_id
  WHERE t.scope='confirm' AND t.revoked_at>=?1 AND t.revoked_at<?2 AND t.revoked_at<t.expires_at
    AND t.revoked_at IS NOT s.deactivated_at
    AND NOT EXISTS (SELECT 1 FROM subscriber_tokens o WHERE o.subscriber_id=t.subscriber_id AND o.scope<>'confirm' AND o.revoked_at=t.revoked_at)
  UNION ALL SELECT 'sms', c.consented_at FROM sms_consents c WHERE c.consented_at>=?1 AND c.consented_at<?2
  UNION ALL SELECT 'sms', a.confirmed_at FROM subscriber_intake a JOIN subscriber_directory s ON s.id=a.subscriber_id
  WHERE s.channel='sms' AND a.confirmed_at>=?1 AND a.confirmed_at<?2
    AND a.subscriber_id NOT IN (SELECT subscriber_id FROM sms_consents)`;

const undatedSql = `SELECT s.channel, count(*) AS count FROM subscriber_directory s
  WHERE s.created_at>=?1 AND s.created_at<?2
    AND (s.state='active' OR s.state='deactivated' AND (s.destination LIKE 'deleted:%' OR (${causeSql}) IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM subscriber_tokens t WHERE t.subscriber_id=s.id AND t.scope='confirm' AND t.revoked_at<t.expires_at)
    AND s.id NOT IN (SELECT subscriber_id FROM sms_consents)
    AND NOT EXISTS (SELECT 1 FROM subscriber_intake a WHERE a.subscriber_id=s.id AND a.confirmed_at IS NOT NULL)
    AND (s.channel<>'sms' OR s.state='active' OR s.destination LIKE 'deleted:%')
  GROUP BY s.channel`;

// Expiry deletes the row, so its channel is known only from what was recorded when it joined.
const expiredSql = `SELECT COALESCE(
    (SELECT json_extract(a.payload_json,'$.channel') FROM audit_entries a
      WHERE a.entity_type='subscriber' AND a.entity_id=e.entity_id AND a.action IN ('subscriber.added','subscriber.imported') LIMIT 1),
    (SELECT 'email' FROM audit_entries a WHERE a.entity_type='subscriber' AND a.entity_id=e.entity_id
      AND a.action='subscription-mail' AND NOT EXISTS (SELECT 1 FROM audit_entries b
        WHERE b.entity_type='subscriber' AND b.entity_id=e.entity_id AND b.action IN ('subscriber.added','subscriber.imported')) LIMIT 1)) AS channel,
    count(*) AS count
  FROM audit_entries e WHERE e.entity_type='subscriber' AND e.action='expired' AND e.created_at>=?1 AND e.created_at<?2 GROUP BY 1`;

/** Joins and departures between two UTC days, with the totals they connect. `today` is the current UTC day. */
export async function subscriberChanges(db: D1Database, from: string, to: string, today: string) {
  const started = await db.prepare("SELECT started_at FROM subscriber_reporting_tracking WHERE id=1").first<string>("started_at") || null;
  // The baseline was taken when tracking began. Nothing before it was observed.
  const known = started !== null && started.slice(0, 10) < to;
  const since = known && started > from ? started : from;
  const summary = {
    from, to, tracking_started_at: started, counted_from: known ? (since === from ? `${from}T00:00:00.000Z` : started) : null,
    still_counting: to > today,
  };
  if (!known) {
    return { ...summary, expired_channel_unknown: null, channels: CHANGE_CHANNELS.map(channel => ({
      channel, opening: null, joined: null, left: null, closing: null, confirmed: null, no_confirmation_record: null, left_by: null,
    })) };
  }
  const [totals, causes, confirmed, undated, expired] = await db.batch([
    db.prepare(`SELECT b.channel, b.eligible + COALESCE(sum(CASE WHEN d.day<?1 THEN d.joined-d.left_count END),0) AS opening,
        COALESCE(sum(CASE WHEN d.day>=?1 THEN d.joined END),0) AS joined,
        COALESCE(sum(CASE WHEN d.day>=?1 THEN d.left_count END),0) AS departed
      FROM subscriber_reporting_all_baseline b LEFT JOIN subscriber_reporting_all_daily d ON d.channel=b.channel AND d.day<?2
      GROUP BY b.channel, b.eligible`).bind(from, to),
    db.prepare(`SELECT s.channel, ${causeSql} AS cause, count(*) AS count FROM subscriber_directory s
      WHERE s.state='deactivated' AND s.deactivated_at>=?1 AND s.deactivated_at<?2 GROUP BY 1, 2`).bind(since, to),
    db.prepare(`SELECT channel, count(*) AS count FROM (${confirmationsSql}) GROUP BY channel`).bind(since, to),
    db.prepare(undatedSql).bind(since, to),
    db.prepare(expiredSql).bind(since, to),
  ]);
  const of = (result: D1Result, channel: Channel | null) => (result.results as Array<{ channel: string | null; count: number }>)
    .find(row => row.channel === channel)?.count ?? 0;
  return {
    ...summary,
    expired_channel_unknown: of(expired, null),
    channels: CHANGE_CHANNELS.map(channel => {
      const total = (totals.results as Array<{ channel: string; opening: number; joined: number; departed: number }>).find(row => row.channel === channel);
      if (!total) throw new Error("Subscriber reporting baseline is not configured.");
      const left_by = Object.fromEntries(LEAVE_CAUSES.map(cause => [cause, cause === "expired_unconfirmed" ? of(expired, channel)
        : (causes.results as Array<{ channel: string; cause: string | null; count: number }>)
          .find(row => row.channel === channel && row.cause === cause)?.count ?? 0])) as Record<Cause, number>;
      const unrecorded = total.departed - Object.values(left_by).reduce((sum, count) => sum + count, 0);
      return {
        channel, opening: total.opening, joined: total.joined, left: total.departed, closing: total.opening + total.joined - total.departed,
        confirmed: of(confirmed, channel), no_confirmation_record: of(undated, channel),
        // More recorded causes than departures means the two records do not describe the same events.
        left_by: unrecorded < 0 ? null : { ...left_by, unrecorded },
      };
    }),
  };
}
