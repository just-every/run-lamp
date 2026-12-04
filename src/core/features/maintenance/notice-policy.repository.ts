import { eventPreferenceSql, ordinarySubscriptionSql } from "../deliveries/subscriber-eligibility.ts";

// An active ordinary SMS subscriber who received an earlier notice would be
// eligible for the native cancellation, which the agent cannot pay to send.
export const paidMaintenanceRecipients = `SELECT 1 FROM subscriber_directory s
  WHERE s.state = 'active' AND s.channel = 'sms' AND s.destination NOT LIKE 'deleted:%'
    AND ${eventPreferenceSql("maintenance")} AND ${ordinarySubscriptionSql()} AND EXISTS (
      SELECT 1 FROM sms_deliveries d JOIN maintenance_notices n ON n.id = d.event_id
      WHERE n.maintenance_id = ? AND d.subscriber_id = s.id AND d.kind = 'maintenance-notice'
    )`;

export async function hasPaidMaintenanceRecipients(db: D1Database, maintenanceId: string) {
  return (await db.prepare(`${paidMaintenanceRecipients} LIMIT 1`).bind(maintenanceId).first()) !== null;
}
