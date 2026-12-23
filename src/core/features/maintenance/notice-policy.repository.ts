import { beforePublicationPolicy } from "../deliveries/agent-dispatch.ts";
import { eventPreferenceSql, ordinarySubscriptionSql } from "../deliveries/subscriber-eligibility.ts";

/** An imported window without a Lamp notice was announced by the page it came
 * from. No delivery here names that audience, so the subscribers who choose its
 * components stand for it. */
export const announcedAtSourceSql = (id: string) => `(NOT EXISTS (SELECT 1 FROM maintenance_notices own_notice WHERE own_notice.maintenance_id = ${id})
  AND (EXISTS (SELECT 1 FROM statuspage_import_targets imported WHERE imported.kind = 'maintenance' AND imported.id = ${id})
    OR EXISTS (SELECT 1 FROM maintenance carried WHERE carried.id = ${id} AND carried.statuspage_id IS NOT NULL)))`;
/** A reminder names a start. Once the window has changed after it, that reminder no longer counts.
 * In the same instant the change is the later one: a change this close to its start replaces the reminder. */
export const remindedSql = (id: string) => `EXISTS (SELECT 1 FROM maintenance_notices reminded WHERE reminded.maintenance_id = ${id} AND reminded.kind = 'reminder'
  AND NOT EXISTS (SELECT 1 FROM maintenance_notices moved WHERE moved.maintenance_id = reminded.maintenance_id AND moved.kind = 'rescheduled' AND moved.created_at >= reminded.created_at))`;
const lastDay = (window: string) => `julianday(${window}.starts_at, '-24 hours')`;
/** The day-before reminder is still to go: people heard of the window earlier than that, from Lamp or from
 * the page it was imported from, and nothing newer has told them. An import inside that last day stays silent. */
export const reminderOwedSql = (window: string) => `(NOT ${remindedSql(`${window}.id`)} AND CASE WHEN ${announcedAtSourceSql(`${window}.id`)}
  THEN NOT EXISTS (SELECT 1 FROM maintenance_components carried_in WHERE carried_in.maintenance_id = ${window}.id AND julianday(carried_in.created_at) >= ${lastDay(window)})
    AND NOT EXISTS (SELECT 1 FROM import_maintenance_updates said WHERE said.maintenance_id = ${window}.id AND julianday(said.published_at) >= ${lastDay(window)})
  ELSE EXISTS (SELECT 1 FROM maintenance_notices announcement WHERE announcement.maintenance_id = ${window}.id AND announcement.kind IN ('scheduled','rescheduled'))
    AND NOT EXISTS (SELECT 1 FROM maintenance_notices announcement WHERE announcement.maintenance_id = ${window}.id AND announcement.kind IN ('scheduled','rescheduled')
      AND julianday(announcement.published_at) >= ${lastDay(window)}) END)`;
const choosesWindowSql = `EXISTS (SELECT 1 FROM maintenance_components mc JOIN components c ON c.id = mc.component_id
  WHERE mc.maintenance_id = planned.id AND c.internal = 0 AND (s.selection_mode = 'all'
    OR EXISTS (SELECT 1 FROM subscriber_components sc WHERE sc.subscriber_id = s.id AND sc.component_id = c.id)))`;

export async function wasAnnouncedAtSource(db: D1Database, maintenanceId: string) {
  return (await db.prepare(`SELECT ${announcedAtSourceSql("?1")} AS announced`).bind(maintenanceId).first<{ announced: number }>())!.announced === 1;
}

// An active ordinary SMS subscriber who heard of the window earlier would be
// eligible for the native cancellation, which the agent cannot pay to send.
export const paidMaintenanceRecipients = `SELECT 1 FROM (SELECT ? AS id) planned JOIN subscriber_directory s
  WHERE s.state = 'active' AND s.channel = 'sms' AND s.destination NOT LIKE 'deleted:%'
    AND ${eventPreferenceSql("maintenance")} AND ${ordinarySubscriptionSql()} AND (EXISTS (
      SELECT 1 FROM sms_deliveries d JOIN maintenance_notices n ON n.id = d.event_id
      WHERE n.maintenance_id = planned.id AND d.subscriber_id = s.id AND d.kind = 'maintenance-notice'
    ) OR (${announcedAtSourceSql("planned.id")} AND ${choosesWindowSql}))`;

export async function hasPaidMaintenanceRecipients(db: D1Database, maintenanceId: string) {
  return (await db.prepare(`${paidMaintenanceRecipients} LIMIT 1`).bind(maintenanceId).first()) !== null;
}

/** How many text message customers each window leaves out because an agent
 * announced it, until a person includes them or the work is over. */
export async function textCustomersLeftOut(db: D1Database, maintenanceId?: string) {
  const { results } = await db.prepare(`SELECT planned.id, count(*) AS count FROM (
      SELECT m.id FROM maintenance_sms_disabled agent JOIN maintenance m ON m.id = agent.maintenance_id
      WHERE m.public_hidden = 0 AND m.state IN ('Scheduled','In progress') AND ${beforePublicationPolicy} AND (?1 IS NULL OR m.id = ?1)
    ) planned JOIN subscriber_directory s ON s.channel = 'sms' AND s.state = 'active' AND s.destination NOT LIKE 'deleted:%'
    WHERE ${eventPreferenceSql("maintenance")} AND ${ordinarySubscriptionSql()} AND ${choosesWindowSql} GROUP BY planned.id`)
    .bind(maintenanceId ?? null).all<{ id: string; count: number }>();
  return new Map(results.map(row => [row.id, row.count]));
}
