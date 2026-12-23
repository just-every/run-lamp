import { beforePublicationPolicy, operatorEvent } from "../features/deliveries/agent-dispatch";
import { channelPublicationSuppressed } from "../features/channels/repository";
import { publicMaintenance } from "../features/public-snapshot/archive.repository";

export const REACH_CHANNELS = ["email", "webhook", "slack", "teams", "sms"] as const;
type Channel = typeof REACH_CHANNELS[number];
interface Notice { id: string; kind: string; extension: number; published_at: string; recorded: number }
interface Count {
  notice_id: string; channel: Channel; committed: number; accepted: number; delivered: number; failed: number;
  uncertain: number; pending: number; bounced: number; complained: number; suppressed: number;
}

// One row per recipient before counting, so retries never count twice.
// Chat has no delivery receipt: its provider only accepts or rejects a post.
const countsSql = `
  WITH notices AS (SELECT id FROM maintenance_notices WHERE maintenance_id=?1),
  facts AS (
    SELECT d.notification_event_id AS notice_id, d.channel,
      EXISTS (SELECT 1 FROM notification_delivery_attempts a WHERE a.delivery_id=d.id
        AND a.provider_message_id IS NOT NULL AND a.error IS NULL)
        -- A webhook has no provider in between. Its endpoint's answer is both the acceptance and the delivery.
        OR (d.channel='webhook' AND d.outcome='delivered') AS accepted,
      CASE WHEN d.outcome='queued' THEN 'pending'
        WHEN d.channel='email' AND d.outcome='failed' AND EXISTS (
          SELECT 1 FROM notification_delivery_attempts a JOIN mail_send_ledger m ON m.id=a.provider_message_id
          WHERE a.delivery_id=d.id AND a.error IS NOT NULL AND m.state IN ('sending','uncertain')) THEN 'uncertain'
        ELSE d.outcome END AS outcome
    FROM notices n CROSS JOIN notification_deliveries d ON d.notification_event_id=n.id
    UNION ALL
    SELECT x.event_id, s.channel, i.state IS 'accepted',
      CASE WHEN i.state='accepted' THEN 'accepted' WHEN i.state='uncertain' THEN 'uncertain'
        WHEN i.state='rejected' THEN CASE WHEN ${channelPublicationSuppressed("i")} THEN 'suppressed' ELSE 'failed' END
        WHEN i.id IS NULL AND x.enqueued_at IS NOT NULL THEN 'suppressed'
        WHEN s.state<>'active' OR NOT (${beforePublicationPolicy} OR ${operatorEvent("'maintenance-notice'", "x.event_id")})
          THEN 'suppressed'
        ELSE 'pending' END
    FROM channel_subscriber_events x JOIN subscriber_directory s ON s.id=x.subscriber_id
    LEFT JOIN integration_deliveries i ON i.namespace='lamp-channels' AND i.id=x.id
    WHERE x.kind='maintenance' AND x.event_id IN (SELECT id FROM notices)
    UNION ALL
    -- A number that had already opted out is stored as suppressed at once. It was never part of the audience.
    SELECT d.event_id, 'sms', d.provider_message_id IS NOT NULL OR d.outcome IN ('sent','delivered','undelivered'),
      CASE d.outcome WHEN 'queued' THEN 'pending' WHEN 'sent' THEN 'pending' WHEN 'sending' THEN 'uncertain'
        WHEN 'undelivered' THEN 'failed' ELSE d.outcome END
    FROM sms_deliveries d WHERE d.kind='maintenance-notice' AND d.event_id IN (SELECT id FROM notices)
      AND NOT (d.outcome='suppressed' AND d.outcome_at IS d.queued_at)
  )
  SELECT notice_id, channel, count(*) AS committed, sum(accepted) AS accepted, sum(outcome='delivered') AS delivered,
    sum(outcome='failed') AS failed, sum(outcome='uncertain') AS uncertain, sum(outcome='pending') AS pending,
    sum(outcome='bounced') AS bounced, sum(outcome='complained') AS complained, sum(outcome='suppressed') AS suppressed
  FROM facts GROUP BY notice_id, channel`;

/** Aggregate outcomes for every public notice of one maintenance window, oldest first. */
export async function maintenanceReach(db: D1Database, id: string) {
  const [windows, notices, counts] = await db.batch([
    db.prepare(`SELECT m.id, m.reference, m.state FROM maintenance m WHERE m.id=? AND ${publicMaintenance}`).bind(id),
    // An extension is stored as a reschedule of work that had started and not ended. Work imported while it was
    // running has no started notice of its own; Lamp writes one whenever it starts work itself.
    // A restored page keeps its notices without their recipients, so ask for proof that Lamp published each one here.
    db.prepare(`SELECT n.id, n.kind, n.published_at,
        n.kind='rescheduled' AND 'started' IS COALESCE((SELECT p.kind FROM maintenance_notices p
          WHERE p.maintenance_id=n.maintenance_id AND p.kind<>'rescheduled' AND (p.created_at,p.id)<(n.created_at,n.id)
          ORDER BY p.created_at DESC,p.id DESC LIMIT 1),
          (SELECT 'started' FROM maintenance m WHERE m.id=n.maintenance_id AND m.state IN ('In progress','Completed')
            AND NOT EXISTS (SELECT 1 FROM maintenance_notices s WHERE s.maintenance_id=m.id AND s.kind='started'))) AS extension,
        EXISTS (SELECT 1 FROM audit_entries a WHERE a.entity_type='maintenance' AND a.entity_id=n.maintenance_id
          AND a.action='notice-published' AND a.created_at=n.created_at) AS recorded
      FROM maintenance_notices n WHERE n.maintenance_id=?1
      UNION ALL SELECT u.id, 'imported', u.published_at, 0, 0 FROM import_maintenance_updates u WHERE u.maintenance_id=?1
      ORDER BY 3, 1`).bind(id),
    db.prepare(countsSql).bind(id),
  ]);
  const window = windows.results[0] as { id: string; reference: string; state: string } | undefined;
  if (!window) return null;
  const rows = counts.results as unknown as Count[];
  return {
    ...window,
    notices: (notices.results as unknown as Notice[]).map(notice => {
      const mine = rows.filter(row => row.notice_id === notice.id);
      const known = notice.recorded === 1 || mine.length > 0;
      const zero = known ? 0 : null;
      return {
        id: notice.id, kind: notice.kind, extension: notice.extension === 1, published_at: notice.published_at,
        coverage: known ? "known" as const : "unknown" as const,
        channels: REACH_CHANNELS.map(channel => {
          const row = mine.find(row => row.channel === channel);
          const receipts = channel === "slack" || channel === "teams" ? null : zero;
          return {
            channel, committed: row?.committed ?? zero, provider_accepted: row?.accepted ?? zero,
            delivered: receipts === null ? null : row?.delivered ?? zero, failed: row?.failed ?? zero, uncertain: row?.uncertain ?? zero,
            pending: row?.pending ?? zero, bounced: receipts === null ? null : row?.bounced ?? zero,
            complained: receipts === null ? null : row?.complained ?? zero, suppressed: row?.suppressed ?? zero,
          };
        }),
      };
    }),
  };
}
