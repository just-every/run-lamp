import { createUlid } from "../../shared/ids";
import { publicIncident, publicMaintenance } from "../public-snapshot/archive.repository";
import type { AudienceGroup, LampCopy } from "./history.repository";

export interface ReplayedNotice { position: number; id: string; ownerId: string; status: string; at: string }
export interface ReplayedDelivery { ownerId: string; noticeId: string | null; at: string; subscriberId: string; channel: string }

const day = 86_400_000;

/** Build the empty copy inside the scratch database before any live rule runs. */
export function openScratch(storage: DurableObjectStorage, { schema, tables }: LampCopy) {
  storage.transactionSync(() => {
    storage.sql.exec("PRAGMA defer_foreign_keys = ON");
    const [tableStatements, others] = [schema.filter(sql => /^\s*CREATE TABLE/i.test(sql)), schema.filter(sql => !/^\s*CREATE TABLE/i.test(sql))];
    for (const sql of tableStatements) storage.sql.exec(sql);
    for (const { name, columns, rows } of tables) for (const row of rows) {
      storage.sql.exec(`INSERT INTO ${name} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`, ...row);
    }
    for (const sql of others) storage.sql.exec(sql);
  });
}

export function createScratchRepository(db: D1Database) {
  return {
    /** An invented publisher and reviewer hold the authority a live publication checks. */
    async addOperators(createdAt: string) {
      const operators = ["author", "reviewer"].map(role => ({ id: createUlid(), role }));
      await db.batch(operators.map(({ id, role }) => db.prepare("INSERT INTO oa_operators (id,email,display_name,role,status,created_at) VALUES (?,?,?,'owner','active',?)")
        .bind(id, `dry-run-${role}@example.invalid`, `Dry run ${role}`, Date.parse(createdAt))));
      return { author: operators[0].id, reviewer: operators[1].id };
    },
    /** One row stands for a whole group; its count is applied when reach is read. */
    async addSubscriber(id: string, group: AudienceGroup, componentIds: string[], createdAt: string) {
      const chat = group.channel === "slack" || group.channel === "teams" ? group.channel : null;
      const selection = group.follows === null ? "all" : "selected";
      await db.batch([
        db.prepare(`INSERT INTO subscribers (id,channel,destination,state,selection_mode,token_hash,created_at,updated_at,webhook_format,chat_kind,sms_kind,event_kinds_json,minimum_impact,preferences_set)
          VALUES (?,?,?,'active',?,?,?,?,?,?,?,?,?,1)`)
          .bind(id, group.channel === "email" ? "email" : "webhook", `dry-run:${id}`, selection, id, createdAt, createdAt, group.webhookFormat, chat, Number(group.channel === "sms"), group.eventKinds, group.minimumImpact),
        ...componentIds.map(componentId => db.prepare("INSERT INTO subscriber_components (id,subscriber_id,component_id,created_at,updated_at) VALUES (?,?,?,?,?)")
          .bind(createUlid(), id, componentId, createdAt, createdAt)),
        ...(chat ? [db.prepare("INSERT INTO subscriber_chat_destinations (subscriber_id,kind,sealed_url,name,host,selection_mode,created_at,updated_at) VALUES (?,?,'','Dry run','example.invalid',?,?,?)")
          .bind(id, chat, selection, createdAt, createdAt)] : []),
        ...(group.channel === "sms" ? [db.prepare("INSERT INTO sms_subscriptions (subscriber_id) VALUES (?)").bind(id)] : []),
      ]);
    },
    async removeSubscriber(id: string, at: string) {
      await db.prepare("UPDATE subscribers SET state = 'deactivated', deactivation_reason = 'left', deactivated_at = ?, updated_at = ? WHERE id = ?").bind(at, at, id).run();
    },
    /** When the scheduled trigger next has maintenance work: the day-before reminder, the start or the end. */
    async nextTimer(after: string, until: string) {
      const { results } = await db.prepare("SELECT state, starts_at AS startsAt, ends_at AS endsAt FROM maintenance WHERE state IN ('Scheduled','In progress')")
        .all<{ state: string; startsAt: string; endsAt: string }>();
      return results.flatMap(({ state, startsAt, endsAt }) => state === "Scheduled" ? [new Date(Date.parse(startsAt) - day).toISOString(), startsAt] : [endsAt])
        .filter(at => at > after && at <= until).sort()[0] ?? null;
    },
    async lastWindowEnd() {
      return (await db.prepare("SELECT max(ends_at) AS at FROM maintenance WHERE state IN ('Scheduled','In progress')").first<{ at: string | null }>())!.at;
    },
    async incidentUpdatesAfter(position: number) {
      return (await db.prepare("SELECT rowid AS position, id, incident_id AS ownerId, lifecycle AS status, published_at AS at FROM incident_updates WHERE rowid > ? ORDER BY rowid")
        .bind(position).all<ReplayedNotice>()).results;
    },
    async maintenanceNoticesAfter(position: number) {
      return (await db.prepare(`SELECT rowid AS position, id, maintenance_id AS ownerId, upper(substr(kind,1,1)) || substr(kind,2) AS status, published_at AS at
        FROM maintenance_notices WHERE rowid > ? ORDER BY rowid`).bind(position).all<ReplayedNotice>()).results;
    },
    async publishedReports() {
      return (await db.prepare("SELECT rowid AS position, id, incident_id AS ownerId, 'Report' AS status, published_at AS at FROM incident_reports WHERE published_at IS NOT NULL ORDER BY rowid")
        .all<ReplayedNotice>()).results;
    },
    /** The incidents and windows the live public page would list. */
    async publicOwners() {
      const { results } = await db.prepare(`SELECT i.id FROM incidents i WHERE ${publicIncident} UNION ALL SELECT m.id FROM maintenance m WHERE ${publicMaintenance}`).all<{ id: string }>();
      return new Set(results.map(row => row.id));
    },
    /** Every message the live rules captured. A component change has no notice of its own. */
    async deliveries() {
      const chatKind = "COALESCE((SELECT kind FROM subscriber_chat_destinations c WHERE c.subscriber_id = x.subscriber_id), '')";
      const captured = await db.batch<ReplayedDelivery>([
        `SELECT COALESCE(u.incident_id, d.maintenance_id) AS ownerId, COALESCE(d.incident_update_id, d.notification_event_id) AS noticeId, d.queued_at AS at, d.subscriber_id AS subscriberId, d.channel
          FROM notification_deliveries d LEFT JOIN incident_updates u ON u.id = d.incident_update_id`,
        `SELECT COALESCE(u.incident_id, r.incident_id, s.maintenance_id) AS ownerId, s.event_id AS noticeId, s.queued_at AS at, s.subscriber_id AS subscriberId, 'sms' AS channel
          FROM sms_deliveries s LEFT JOIN incident_updates u ON u.id = s.incident_update_id LEFT JOIN incident_reports r ON r.id = s.incident_report_id WHERE s.outcome <> 'suppressed'`,
        `SELECT r.incident_id AS ownerId, r.id AS noticeId, d.queued_at AS at, d.subscriber_id AS subscriberId, d.channel
          FROM report_notification_deliveries d JOIN incident_reports r ON r.id = d.incident_report_id`,
        `SELECT u.incident_id AS ownerId, p.incident_update_id AS noticeId, p.queued_at AS at, p.destination_id AS subscriberId, c.kind AS channel
          FROM subscriber_channel_posts p JOIN incident_updates u ON u.id = p.incident_update_id JOIN subscriber_chat_destinations c ON c.subscriber_id = p.destination_id`,
        `SELECT n.maintenance_id AS ownerId, x.event_id AS noticeId, x.queued_at AS at, x.subscriber_id AS subscriberId, ${chatKind} AS channel
          FROM channel_subscriber_events x JOIN maintenance_notices n ON n.id = x.event_id WHERE x.kind = 'maintenance'`,
        `SELECT h.cause_id AS ownerId, NULL AS noticeId, h.changed_at AS at, x.subscriber_id AS subscriberId, ${chatKind} AS channel
          FROM channel_subscriber_events x JOIN component_state_history h ON h.id = x.event_id WHERE x.kind = 'component'`,
        `SELECT h.cause_id AS ownerId, NULL AS noticeId, h.changed_at AS at, d.subscriber_id AS subscriberId, d.channel
          FROM component_notification_deliveries d JOIN component_state_history h ON h.id = d.component_event_id`,
      ].map(query => db.prepare(query)));
      return captured.flatMap(({ results }) => results);
    },
  };
}
