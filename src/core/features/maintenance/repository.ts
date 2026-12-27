import type { AnnouncedWindow, WindowColumn } from "./window-history";
import { automationStatement, createMaintenanceAutomationRepository, type MaintenanceAutomation } from "./automation.repository";
import { resolvePageSelection } from "../page-settings/status-page.repository";
import { asc, eq } from "drizzle-orm";

import { createDatabase } from "../../platform/db/client";
import { allocateReference, type AllocatedReference } from "../../shared/references/repository";
import { createUlid } from "../../shared/ids";
import { maintenance, maintenanceComponents } from "../../shared/schema";
import { eventPreferenceSql, ordinarySubscriptionSql } from "../deliveries/subscriber-eligibility";
import type { SubscriberChannel } from "../subscribers/limits";
import { activePublishingOperatorSql } from "../operators/roles.repository";
import { paidMaintenanceRecipients, remindedSql, reminderOwedSql, textCustomersLeftOut, wasAnnouncedAtSource } from "./notice-policy.repository";

export type StoredMaintenance = typeof maintenance.$inferSelect;
/** An agent's change holds only for the revision it read, its sponsor's current authority and a counted, unpaid audience. */
export type AgentMaintenanceChange = Pick<StoredMaintenance, "updatedAt" | "startsAt" | "endsAt"> & { publisher: string; recipientLimit: number };
export type MaintenanceWording = Pick<StoredMaintenance, "affectedAudience" | "customerImpact">;
/** What a person or agent may reword while moving a window. Absent fields keep their stored words. */
export type MaintenanceTextChange = Partial<MaintenanceWording & Pick<StoredMaintenance, "title">>;
export type StoredMaintenanceComponent = typeof maintenanceComponents.$inferSelect;
export type MaintenanceReminderChannel = Exclude<SubscriberChannel, "email">;
export interface MaintenanceNotice { id: string; maintenanceId: string; kind: "scheduled" | "rescheduled" | "reminder" | "started" | "completed" | "cancelled"; body: string; publishedAt: string; authorOperatorId: string | null; createdAt: string; updatedAt: string; }

export interface ImportedMaintenanceUpdate { id: string; body: string; publishedAt: string; sourceStates: string }

// Read only the window belonging to this publication. Earlier notices have no such
// snapshot. Two changes can share a timestamp, so order ties by insertion (rowid),
// never by the random part of the notice ID.
export const noticeWindowColumn = `CASE WHEN kind IN ('scheduled','rescheduled') THEN (
  SELECT CASE WHEN json_valid(a.payload_json) THEN json_extract(a.payload_json, '$.window') END
  FROM audit_entries a WHERE a.id = maintenance_notices.id || '-audit'
    AND a.entity_type = 'maintenance' AND a.entity_id = maintenance_notices.maintenance_id
    AND a.action = 'notice-published'
) END AS windowJson`;

export interface MaintenanceCollectionDetails {
  components: StoredMaintenanceComponent[];
  notices: Array<MaintenanceNotice & WindowColumn>;
  pages: Array<{ maintenanceId: string; path: string }>;
  importedUpdates: Array<ImportedMaintenanceUpdate & { maintenanceId: string }>;
  smsDisabled: Set<string>;
  textCustomersLeftOut: Map<string, number>;
}

export interface MaintenanceRepository {
  automation: ReturnType<typeof createMaintenanceAutomationRepository>;
  listCollectionDetails(): Promise<MaintenanceCollectionDetails>;
  listImportedUpdates(maintenanceId: string): Promise<ImportedMaintenanceUpdate[]>;
  allocateMaintenanceReference(): Promise<AllocatedReference>;
  listMaintenance(): Promise<StoredMaintenance[]>;
  listComponents(maintenanceId: string): Promise<StoredMaintenanceComponent[]>;
  listPagePaths(maintenanceId: string): Promise<string[]>;
  validatePagePaths(pagePaths: string[]): Promise<void>;
  find(maintenanceId: string): Promise<StoredMaintenance | null>;
  smsDisabled(maintenanceId: string): Promise<boolean>;
  textCustomersLeftOut(maintenanceId: string): Promise<number>;
  /** Says no when the work has moved on since the caller read its latest notice. */
  includeTextCustomers(notice: Pick<MaintenanceNotice, "id" | "maintenanceId">, operatorId: string, at: string, textStatements: D1PreparedStatement[]): Promise<boolean>;
  create(input: typeof maintenance.$inferInsert & MaintenanceWording, components: Array<typeof maintenanceComponents.$inferInsert>, notice: MaintenanceNotice, notificationStatements: D1PreparedStatement[], automation: Partial<MaintenanceAutomation>, pagePaths: string[], recipientLimit?: number): Promise<boolean>;
  updateWindowWithNotice(previous: Pick<StoredMaintenance, "id" | "startsAt" | "endsAt">, startsAt: string, endsAt: string, updatedAt: string, notice: MaintenanceNotice, notificationStatements: D1PreparedStatement[], automation?: Partial<MaintenanceAutomation>, text?: MaintenanceTextChange): Promise<boolean>;
  extendInProgressWithNotice(maintenanceId: string, startsAt: string, previousEndsAt: string, endsAt: string, updatedAt: string, notice: MaintenanceNotice, notificationStatements: D1PreparedStatement[], automation?: Partial<MaintenanceAutomation>, text?: MaintenanceTextChange, agent?: AgentMaintenanceChange): Promise<boolean>;
  transitionWithNotice(maintenanceId: string, from: "Scheduled" | "In progress", to: "In progress" | "Completed", completedAt: string | null, updatedAt: string, notice: MaintenanceNotice, notificationStatements: D1PreparedStatement[], expectedWindow?: Pick<StoredMaintenance, "startsAt" | "endsAt"> & Partial<MaintenanceAutomation>, agent?: AgentMaintenanceChange): Promise<boolean>;
  cancelWithNotice(maintenanceId: string, updatedAt: string, notice: MaintenanceNotice, notificationStatements: D1PreparedStatement[], expected?: AgentMaintenanceChange): Promise<boolean>;
  reinstateWithNotice(maintenanceId: string, startsAt: string, endsAt: string, updatedAt: string, notice: MaintenanceNotice, notificationStatements: D1PreparedStatement[], text?: MaintenanceTextChange): Promise<boolean>;
  listDue(now: string): Promise<StoredMaintenance[]>;
  listReminderDue(now: string): Promise<StoredMaintenance[]>;
  listReminderSubscriberChannels(): Promise<MaintenanceReminderChannel[]>;
  /** Says no when the window has moved, started or been reminded about since the caller read it. */
  writeReminder(input: MaintenanceNotice, startsAt: string, notificationStatements: D1PreparedStatement[]): Promise<boolean>;
  listNotices(maintenanceId: string): Promise<MaintenanceNotice[]>;
  wasAnnouncedAtSource(maintenanceId: string): Promise<boolean>;
  /** Completes work whose end has passed without a notice. Says no when it changed since the caller read it. */
  closeSilently(window: StoredMaintenance, completedAt: string, operatorId: string, at: string): Promise<boolean>;
}

const TEXT_COLUMNS = { title: "title", affectedAudience: "affected_audience", customerImpact: "customer_impact" } as const;
function textChange(text: MaintenanceTextChange = {}) {
  const fields = (Object.keys(TEXT_COLUMNS) as Array<keyof typeof TEXT_COLUMNS>).filter(field => text[field] !== undefined);
  return { sql: fields.map(field => `, ${TEXT_COLUMNS[field]} = ?`).join(""), values: fields.map(field => text[field]!) };
}

export function createMaintenanceRepository(binding: D1Database): MaintenanceRepository {
  const database = createDatabase(binding);
  // A timer may only inherit an explicitly operator-authorized schedule. A legacy mark (0108) never covers the first
  // schedule of a window an agent created; an operator's later reschedule of that window still counts.
  const operatorSchedule = (window: string) => `COALESCE((SELECT (n.operator_publication OR (EXISTS(SELECT 1 FROM maintenance_legacy_operator_timers l WHERE l.notice_id=n.id)
      AND (n.kind<>'scheduled' OR NOT EXISTS(SELECT 1 FROM maintenance_sms_disabled agent WHERE agent.maintenance_id=n.maintenance_id)))) FROM maintenance_notices n
    WHERE n.maintenance_id=${window} AND n.kind IN ('scheduled','rescheduled')
    ORDER BY n.created_at DESC,n.id DESC LIMIT 1),0)`;
  const beforeAdoption = "NOT EXISTS(SELECT 1 FROM lamp_publication_policy_floor WHERE id=1)";
  const noticeStatement = (notice: MaintenanceNotice, guard: { sql: string; values: string[] } = { sql: "", values: [] }) => binding.prepare(`INSERT OR IGNORE INTO maintenance_notices (id,maintenance_id,kind,body,published_at,author_operator_id,created_at,updated_at,operator_publication) SELECT ?,?,?,?,?,?,?,?,${operatorSchedule('?')} WHERE (${beforeAdoption} OR ${operatorSchedule('?')})${guard.sql}`)
    .bind(notice.id, notice.maintenanceId, notice.kind, notice.body, notice.publishedAt, notice.authorOperatorId, notice.createdAt, notice.updatedAt,notice.maintenanceId,notice.maintenanceId,...guard.values);
  const deliveryCeiling = (noticeId: string, limit: number) => binding.prepare(`SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM sms_deliveries WHERE event_id = ? AND outcome = 'queued'
  ) AND (
    (SELECT count(*) FROM notification_deliveries WHERE notification_event_id = ?)
    + (SELECT count(*) FROM channel_subscriber_events WHERE event_id = ? AND kind = 'maintenance')
  ) <= ? THEN 1 ELSE json('Agent recipient scope changed or requires a paid channel') END`).bind(noticeId, noticeId, noticeId, limit);
  const agentGuard = (maintenanceId: string, agent?: AgentMaintenanceChange) => agent ? {
    sql: ` AND updated_at = ? AND starts_at = ? AND ends_at = ? AND ${activePublishingOperatorSql} AND ${beforeAdoption}
        AND (public_hidden = 1 OR EXISTS (SELECT 1 FROM maintenance_sms_disabled WHERE maintenance_id = ?)
          OR NOT EXISTS (${paidMaintenanceRecipients}))`,
    values: [agent.updatedAt, agent.startsAt, agent.endsAt, agent.publisher, maintenanceId, maintenanceId],
  } : { sql: "", values: [] };
  const counted = (notice: MaintenanceNotice, statements: D1PreparedStatement[], agent?: AgentMaintenanceChange) =>
    agent ? [...statements, deliveryCeiling(notice.id, agent.recipientLimit)] : statements;
  const writeMutationWithNotice = async (mutation: D1PreparedStatement, notice: MaintenanceNotice & { window?: AnnouncedWindow }, notificationStatements: D1PreparedStatement[], automation?: Partial<MaintenanceAutomation>, delegated = false) => {
    // The existing publication audit and notice commit with the change. Give each
    // window revision the same durable association as the initial schedule.
    const auditId = notice.window ? `${notice.id}-audit` : createUlid();
    const guard = binding.prepare(`INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, reason, payload_json, created_at, updated_at)
      SELECT ?, 'maintenance', ?, 'notice-published', ?, NULL, ?, ?, ?
      WHERE changes() = 1`)
      .bind(auditId, notice.maintenanceId, notice.authorOperatorId, JSON.stringify({ window: notice.window }), notice.createdAt, notice.updatedAt);
    const guardedNotice = binding.prepare(`INSERT INTO maintenance_notices (id,maintenance_id,kind,body,published_at,author_operator_id,created_at,updated_at,operator_publication)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? THEN 0 WHEN ? IS NOT NULL THEN 1 ELSE ${operatorSchedule("?")} END
      WHERE EXISTS (SELECT 1 FROM audit_entries WHERE id = ?)`)
      .bind(notice.id, notice.maintenanceId, notice.kind, notice.body, notice.publishedAt, notice.authorOperatorId, notice.createdAt, notice.updatedAt, Number(delegated), notice.authorOperatorId, notice.maintenanceId, auditId);
    const results = await binding.batch([
      mutation,
      guard,
      guardedNotice,
      ...(automation ? [automationStatement(binding,notice.maintenanceId,automation,notice.id)] : []),
      ...notificationStatements,
    ]);
    return results[1]?.meta.changes === 1;
  };

  return {
    automation: createMaintenanceAutomationRepository(binding),
    validatePagePaths: pagePaths => resolvePageSelection(binding, pagePaths),
    async listReminderSubscriberChannels() {
      const { results } = await binding.prepare(`SELECT DISTINCT s.channel FROM subscriber_directory s
        WHERE s.state = 'active' AND ${eventPreferenceSql("maintenance")} AND ${ordinarySubscriptionSql()}
          AND (s.channel IN ('webhook', 'sms') OR (s.channel IN ('slack', 'teams') AND EXISTS (
            SELECT 1 FROM delivery_channel_destinations d WHERE d.id = s.id AND d.removed_at IS NULL
          ))) ORDER BY s.channel`).all<{ channel: MaintenanceReminderChannel }>();
      return results.map(({ channel }) => channel);
    },
    async allocateMaintenanceReference() { return allocateReference(binding, "SCH"); },
    async listMaintenance() {
      return database.select().from(maintenance).orderBy(asc(maintenance.startsAt)).all();
    },
    async listCollectionDetails() {
      const [components, notices, importedUpdates, pages, smsDisabled, leftOut] = await Promise.all([
        database.select().from(maintenanceComponents).orderBy(maintenanceComponents.maintenanceId).all(),
        binding.prepare(`SELECT id, maintenance_id AS maintenanceId, kind, body, published_at AS publishedAt, author_operator_id AS authorOperatorId, created_at AS createdAt, updated_at AS updatedAt, ${noticeWindowColumn} FROM maintenance_notices ORDER BY maintenance_id, published_at DESC, rowid DESC`).all<MaintenanceNotice & WindowColumn>(),
        binding.prepare(`SELECT id, maintenance_id AS maintenanceId, body, published_at AS publishedAt, source_states AS sourceStates FROM import_maintenance_updates ORDER BY maintenance_id, published_at DESC, id`).all<ImportedMaintenanceUpdate & { maintenanceId: string }>(),
        binding.prepare("SELECT maintenance_id AS maintenanceId, page_path AS path FROM maintenance_status_pages ORDER BY page_path").all<{ maintenanceId: string; path: string }>(),
        binding.prepare("SELECT maintenance_id AS maintenanceId FROM maintenance_sms_disabled").all<{ maintenanceId: string }>(),
        textCustomersLeftOut(binding),
      ]);
      return { components, notices: notices.results, importedUpdates: importedUpdates.results, pages: pages.results,
        smsDisabled: new Set(smsDisabled.results.map(row => row.maintenanceId)), textCustomersLeftOut: leftOut };
    },
    async listComponents(maintenanceId) {
      return database.select().from(maintenanceComponents).where(eq(maintenanceComponents.maintenanceId, maintenanceId)).all();
    },
    async listPagePaths(maintenanceId) {
      const { results } = await binding.prepare("SELECT page_path AS path FROM maintenance_status_pages WHERE maintenance_id = ? ORDER BY page_path").bind(maintenanceId).all<{ path: string }>();
      return results.map(row => row.path);
    },
    async find(maintenanceId) {
      const item = await database.select().from(maintenance).where(eq(maintenance.id, maintenanceId)).get();
      return item ?? null;
    },
    async smsDisabled(maintenanceId) {
      return (await binding.prepare("SELECT 1 FROM maintenance_sms_disabled WHERE maintenance_id = ?").bind(maintenanceId).first()) !== null;
    },
    async textCustomersLeftOut(maintenanceId) {
      return (await textCustomersLeftOut(binding, maintenanceId)).get(maintenanceId) ?? 0;
    },
    async includeTextCustomers(notice, operatorId, at, textStatements) {
      const [included] = await binding.batch([
        binding.prepare(`DELETE FROM maintenance_sms_disabled WHERE maintenance_id = ?1 AND ${beforeAdoption}
          AND EXISTS (SELECT 1 FROM maintenance WHERE id = ?1 AND public_hidden = 0 AND state IN ('Scheduled','In progress'))
          AND ?2 = (SELECT id FROM maintenance_notices WHERE maintenance_id = ?1 ORDER BY published_at DESC, id DESC LIMIT 1)`).bind(notice.maintenanceId, notice.id),
        binding.prepare(`INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, payload_json, created_at, updated_at)
          SELECT ?, 'maintenance', ?, 'text-customers-included', ?, ?, ?, ? WHERE changes() = 1`)
          .bind(`${notice.id}-texts-audit`, notice.maintenanceId, operatorId, JSON.stringify({ noticeId: notice.id }), at, at),
        // Texts already refused above must not leave: a second press, or a notice the work has moved past, stops here.
        binding.prepare("SELECT CASE WHEN changes() = 1 THEN 1 ELSE json('The maintenance changed') END"),
        ...textStatements,
      ]).catch(cause => {
        if (cause instanceof Error && /malformed JSON/i.test(cause.message)) return [];
        throw cause;
      });
      return included !== undefined;
    },
    async create(input, attached, notice, notificationStatements, automation, pagePaths, recipientLimit) {
      const publisherGuard = recipientLimit === undefined ? "" : ` WHERE ${activePublishingOperatorSql} AND ${beforeAdoption}`;
      const windowExists = "EXISTS (SELECT 1 FROM maintenance WHERE id = ?)";
      const [result] = await binding.batch([
        binding.prepare(`INSERT INTO maintenance (id,reference,title,state,starts_at,ends_at,completed_at,created_by_operator_id,created_at,updated_at,affected_audience,customer_impact,public_hidden) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?${publisherGuard} RETURNING id`).bind(input.id, input.reference, input.title, input.state, input.startsAt, input.endsAt, input.completedAt, input.createdByOperatorId, input.createdAt, input.updatedAt, input.affectedAudience, input.customerImpact, Number(input.publicHidden ?? false), ...(recipientLimit === undefined ? [] : [input.createdByOperatorId])),
        ...(recipientLimit === undefined ? [] : [binding.prepare(`INSERT INTO maintenance_sms_disabled (maintenance_id) SELECT ? WHERE ${windowExists}`).bind(input.id, input.id)]),
        ...pagePaths.filter(path => path !== "public").map(path => binding.prepare(`INSERT INTO maintenance_status_pages (maintenance_id, page_path) SELECT ?, ? WHERE ${windowExists}`).bind(input.id, path, input.id)),
        ...attached.map((component) => binding.prepare(`INSERT INTO maintenance_components (id,maintenance_id,component_id,component_name,state,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE ${windowExists}`).bind(component.id, component.maintenanceId, component.componentId, component.componentName, component.state, component.createdAt, component.updatedAt, input.id)),
        binding.prepare(`INSERT INTO maintenance_notices (id,maintenance_id,kind,body,published_at,author_operator_id,created_at,updated_at,operator_publication) SELECT ?,?,?,?,?,?,?,?,? WHERE ${windowExists}`).bind(notice.id, notice.maintenanceId, notice.kind, notice.body, notice.publishedAt, notice.authorOperatorId, notice.createdAt, notice.updatedAt, Number(recipientLimit === undefined), input.id),
        binding.prepare(`INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, payload_json, created_at, updated_at) SELECT ?, 'maintenance', ?, 'notice-published', ?, ?, ?, ? WHERE ${windowExists}`).bind(`${notice.id}-audit`, input.id, notice.authorOperatorId, JSON.stringify({ kind: notice.kind, window: { startsAt: input.startsAt, endsAt: input.endsAt } }), notice.createdAt, notice.updatedAt, input.id),
        automationStatement(binding,input.id,automation,notice.id),
        ...notificationStatements,
        ...(recipientLimit === undefined ? [] : [deliveryCeiling(notice.id, recipientLimit)]),
      ]);
      return result.results.length === 1;
    },
    async updateWindowWithNotice(previous, startsAt, endsAt, updatedAt, notice, notificationStatements, automation, text) {
      const words = textChange(text);
      return writeMutationWithNotice(
        binding.prepare(`UPDATE maintenance SET starts_at = ?, ends_at = ?, updated_at = ?${words.sql} WHERE id = ? AND state = 'Scheduled'`).bind(startsAt, endsAt, updatedAt, ...words.values, previous.id),
        { ...notice, window: { startsAt, endsAt, previousStartsAt: previous.startsAt, previousEndsAt: previous.endsAt } },
        notificationStatements,
        automation,
      );
    },
    async extendInProgressWithNotice(maintenanceId, startsAt, previousEndsAt, endsAt, updatedAt, notice, notificationStatements, automation, text, agent) {
      const words = textChange(text);
      const guard = agentGuard(maintenanceId, agent);
      return writeMutationWithNotice(
        binding.prepare(`UPDATE maintenance SET ends_at = ?, updated_at = ?${words.sql} WHERE id = ? AND state = 'In progress' AND starts_at = ? AND ends_at = ? AND julianday(ends_at) ${automation || text?.title !== undefined ? '<=' : '<'} julianday(?)${guard.sql}`).bind(endsAt, updatedAt, ...words.values, maintenanceId, startsAt, previousEndsAt, endsAt, ...guard.values),
        { ...notice, window: { startsAt, endsAt, previousEndsAt } },
        counted(notice, notificationStatements, agent),
        automation, Boolean(agent),
      );
    },
    async transitionWithNotice(maintenanceId, from, to, completedAt, updatedAt, notice, notificationStatements, expectedWindow, agent) {
      const guard = agentGuard(maintenanceId, agent);
      const timerGuard = notice.authorOperatorId === null ? ` AND (${beforeAdoption} OR ${operatorSchedule("maintenance.id")})` : "";
      const windowGuard = expectedWindow ? " AND starts_at = ? AND ends_at = ?" : "";
      const automationGuard = [expectedWindow?.autoStart === undefined ? "" : ` AND COALESCE((SELECT auto_start FROM maintenance_automation WHERE maintenance_id=maintenance.id),1)=${Number(expectedWindow.autoStart)}`,expectedWindow?.autoComplete === undefined ? "" : ` AND COALESCE((SELECT auto_complete FROM maintenance_automation WHERE maintenance_id=maintenance.id),1)=${Number(expectedWindow.autoComplete)}`].join("");
      const values = [to, completedAt, updatedAt, maintenanceId, from, ...(expectedWindow ? [expectedWindow.startsAt, expectedWindow.endsAt] : []), ...guard.values];
      return writeMutationWithNotice(
        binding.prepare(`UPDATE maintenance SET state = ?, completed_at = ?, updated_at = ? WHERE id = ? AND state = ?${windowGuard}${automationGuard}${timerGuard}${guard.sql}`).bind(...values),
        notice,
        counted(notice, notificationStatements, agent), undefined, Boolean(agent),
      );
    },
    async cancelWithNotice(maintenanceId, updatedAt, notice, notificationStatements, expected) {
      const guard = agentGuard(maintenanceId, expected);
      return writeMutationWithNotice(
        binding.prepare(`UPDATE maintenance SET state = 'Cancelled', updated_at = ? WHERE id = ? AND state = 'Scheduled'${guard.sql}`).bind(updatedAt, maintenanceId, ...guard.values),
        notice,
        counted(notice, notificationStatements, expected), undefined, Boolean(expected),
      );
    },
    async reinstateWithNotice(maintenanceId, startsAt, endsAt, updatedAt, notice, notificationStatements, text) {
      const words = textChange(text);
      return writeMutationWithNotice(
        binding.prepare(`UPDATE maintenance SET state = 'Scheduled', starts_at = ?, ends_at = ?, completed_at = NULL, updated_at = ?${words.sql} WHERE id = ? AND state = 'Cancelled' AND julianday(?) > julianday(?)`).bind(startsAt, endsAt, updatedAt, ...words.values, maintenanceId, startsAt, updatedAt),
        { ...notice, window: { startsAt, endsAt } },
        notificationStatements,
      );
    },
    async listDue(now) {
      const result = await binding.prepare(`SELECT id, reference, title, affected_audience AS affectedAudience, customer_impact AS customerImpact, state, starts_at AS startsAt, ends_at AS endsAt, completed_at AS completedAt, created_by_operator_id AS createdByOperatorId, created_at AS createdAt, updated_at AS updatedAt, public_hidden AS publicHidden FROM maintenance WHERE ((state = 'Scheduled' AND starts_at <= ?) OR (state = 'In progress' AND ends_at <= ?)) AND (${beforeAdoption} OR ${operatorSchedule("maintenance.id")})`).bind(now, now).all<StoredMaintenance>();
      return result.results;
    },
    async listReminderDue(now) {
      const result = await binding.prepare(`SELECT maintenance.id, maintenance.reference, maintenance.title, maintenance.affected_audience AS affectedAudience, maintenance.customer_impact AS customerImpact, maintenance.state, maintenance.starts_at AS startsAt, maintenance.ends_at AS endsAt, maintenance.completed_at AS completedAt, maintenance.created_by_operator_id AS createdByOperatorId, maintenance.created_at AS createdAt, maintenance.updated_at AS updatedAt, maintenance.public_hidden AS publicHidden FROM maintenance WHERE (${beforeAdoption} OR ${operatorSchedule('maintenance.id')}) AND maintenance.state = 'Scheduled' AND maintenance.starts_at <= ? AND maintenance.starts_at > ? AND ${reminderOwedSql("maintenance")}`).bind(new Date(new Date(now).getTime() + 24 * 60 * 60 * 1000).toISOString(), now).all<StoredMaintenance>();
      return result.results;
    },
    async writeReminder(input, startsAt, notificationStatements) {
      const results = await binding.batch([
        noticeStatement(input, { sql: ` AND EXISTS (SELECT 1 FROM maintenance WHERE id = ? AND state = 'Scheduled' AND starts_at = ?) AND NOT ${remindedSql("?")}`, values: [input.maintenanceId, startsAt, input.maintenanceId] }),
        binding.prepare("INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, payload_json, created_at, updated_at) SELECT ?, 'maintenance', ?, 'notice-published', ?, ?, ?, ? WHERE changes() = 1").bind(`${input.id}-audit`, input.maintenanceId, input.authorOperatorId, JSON.stringify({ kind: input.kind }), input.createdAt, input.updatedAt),
        ...notificationStatements,
      ]);
      return results[0].meta.changes === 1;
    },
    async listImportedUpdates(maintenanceId) {
      return (await binding.prepare("SELECT id,body,published_at AS publishedAt,source_states AS sourceStates FROM import_maintenance_updates WHERE maintenance_id=? ORDER BY published_at DESC,id").bind(maintenanceId).all<ImportedMaintenanceUpdate>()).results;
    },
    wasAnnouncedAtSource: (maintenanceId) => wasAnnouncedAtSource(binding, maintenanceId),
    async closeSilently(window, completedAt, operatorId, at) {
      const [closed] = await binding.batch<{ id: string }>([
        binding.prepare(`UPDATE maintenance SET state='Completed',completed_at=?1,updated_at=?2 WHERE id=?3 AND state=?4 AND updated_at=?5
          AND starts_at=?6 AND ends_at=?7 AND julianday(ends_at)<=julianday(?2) RETURNING id`)
          .bind(completedAt, at, window.id, window.state, window.updatedAt, window.startsAt, window.endsAt),
        binding.prepare(`INSERT INTO audit_entries (id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at)
          SELECT ?,'maintenance',?,'closed-silently',?,?,?,? WHERE changes()=1`)
          .bind(createUlid(), window.id, operatorId, JSON.stringify({ previousState: window.state }), at, at),
      ]);
      return closed!.results.length === 1;
    },
    async listNotices(maintenanceId) {
      const result = await binding.prepare(`SELECT id, maintenance_id AS maintenanceId, kind, body, published_at AS publishedAt, author_operator_id AS authorOperatorId, created_at AS createdAt, updated_at AS updatedAt FROM maintenance_notices WHERE maintenance_id = ? ORDER BY published_at DESC, id DESC`).bind(maintenanceId).all<MaintenanceNotice>();
      return result.results;
    },
  };
}
