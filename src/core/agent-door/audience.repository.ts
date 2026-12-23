import { eventPreferenceSql, ordinarySubscriptionSql } from "../features/deliveries/subscriber-eligibility.ts";

const active = "s.state = 'active' AND s.channel IN ('email','webhook','slack','teams')";
const components = `SELECT c.id FROM components c JOIN json_each(?) selected ON selected.value = c.id WHERE c.internal = 0`;
const selectsComponent = `(s.selection_mode = 'all' OR EXISTS (
  SELECT 1 FROM subscriber_components sc WHERE sc.subscriber_id = s.id AND sc.component_id IN public_components
)) AND EXISTS (SELECT 1 FROM public_components)`;

/** The most subscriptions one publication may reach. Visitors join and leave while an approval waits, so the
 * request reserves the next round number (10, 20 … 100, 200 …) and stays the same request. Publication still
 * counts the real deliveries and refuses to pass this ceiling. */
export function audienceCeiling(count: number) {
  if (count <= 10) return 10;
  const step = 10 ** (String(count).length - 1);
  return Math.ceil(count / step) * step;
}

export const audienceSummary = (ceiling: number, audience = "eligible subscriptions") => `Up to ${ceiling} ${audience}, counted when it is published`;

export async function currentNoticeRecipients(db: D1Database, componentIds: string[], kind: "components" | "maintenance") {
  const row = await db.prepare(`WITH public_components AS (${components})
    SELECT count(*) AS count FROM subscriber_directory s WHERE ${active} AND ${eventPreferenceSql(kind)}
      AND ${selectsComponent} AND (${ordinarySubscriptionSql()}${kind === "maintenance" ? " OR s.channel IN ('slack','teams')" : ""})`)
    .bind(JSON.stringify(componentIds)).first<{ count: number }>();
  return row!.count;
}

/** The native completion notice also reaches text message subscribers who never had an earlier one. */
export async function hasPaidCompletionRecipients(db: D1Database, componentIds: string[]) {
  return (await db.prepare(`WITH public_components AS (${components})
    SELECT 1 FROM subscriber_directory s WHERE s.state = 'active' AND s.channel = 'sms' AND ${eventPreferenceSql("maintenance")}
      AND ${ordinarySubscriptionSql()} AND ${selectsComponent} LIMIT 1`).bind(JSON.stringify(componentIds)).first()) !== null;
}

export async function previousMaintenanceRecipients(db: D1Database, maintenanceId: string) {
  const row = await db.prepare(`SELECT count(*) AS count FROM subscriber_directory s WHERE ${active}
      AND ${eventPreferenceSql("maintenance")} AND (
        (s.channel IN ('email','webhook') AND ${ordinarySubscriptionSql()} AND EXISTS (
          SELECT 1 FROM notification_deliveries n WHERE n.maintenance_id = ? AND n.subscriber_id = s.id AND n.channel = s.channel
        )) OR (s.channel IN ('slack','teams') AND EXISTS (
          SELECT 1 FROM channel_subscriber_events e JOIN maintenance_notices n ON n.id = e.event_id
          WHERE n.maintenance_id = ? AND e.subscriber_id = s.id AND e.kind = 'maintenance'
        ))
      )`).bind(maintenanceId, maintenanceId).first<{ count: number }>();
  return row!.count;
}
