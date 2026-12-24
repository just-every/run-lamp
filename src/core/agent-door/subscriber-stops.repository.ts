import type { SubscriberChannel } from "../features/subscribers/limits";

export const STOP_CAUSES = ["unsubscribed", "left_at_old_service", "quarantined_at_old_service", "bounced", "complained",
  "failing_destination", "follow_ended", "not_carried", "held_after_restore", "other"] as const;

// The reasons Lamp and its imports write. A restored file can carry other wording, which stays `other`.
const causeSql = `CASE
  WHEN s.deactivation_reason IN ('unsubscribed','SMS STOP') THEN 'unsubscribed'
  WHEN s.deactivation_reason LIKE 'Left at %' OR s.deactivation_reason LIKE 'Unsubscribed at %' THEN 'left_at_old_service'
  WHEN s.deactivation_reason LIKE 'Quarantined at %' THEN 'quarantined_at_old_service'
  WHEN s.deactivation_reason IN ('hard bounce','five consecutive soft bounces') THEN 'bounced'
  WHEN s.deactivation_reason='spam complaint' THEN 'complained'
  WHEN s.deactivation_reason IN ('ten consecutive webhook delivery failures','10 consecutive webhook failures','channel_is_archived','app_uninstalled','tokens_revoked') THEN 'failing_destination'
  WHEN s.deactivation_reason='incident-follow-ended' THEN 'follow_ended'
  WHEN s.deactivation_reason IN ('Source subscription cannot be carried','inactive Sorry import') THEN 'not_carried'
  WHEN s.deactivation_reason='held for page data confirmation' THEN 'held_after_restore'
  ELSE 'other' END`;

interface Stop { id: string; channel: SubscriberChannel; stopped_at: string; cause: typeof STOP_CAUSES[number] }
export type StopsCursor = Pick<Stop, "stopped_at" | "id">;

/** Who gets no news now and why, latest first. Somebody an operator deleted has no record to name. */
export async function subscriberStops(db: D1Database, limit: number, after?: StopsCursor) {
  const at = "coalesce(s.deactivated_at,s.updated_at)";
  const { results } = await db.prepare(`SELECT s.id,s.channel,${at} AS stopped_at,${causeSql} AS cause FROM subscriber_directory s
    WHERE s.state='deactivated' AND s.destination NOT LIKE 'deleted:%' AND (?1 IS NULL OR (${at},s.id)<(?1,?2))
    ORDER BY ${at} DESC,s.id DESC LIMIT ?3`).bind(after?.stopped_at ?? null, after?.id ?? null, limit + 1).all<Stop>();
  const stops = results.slice(0, limit), last = stops.at(-1);
  return { stops, next: results.length > limit && last ? { stopped_at: last.stopped_at, id: last.id } : null };
}
