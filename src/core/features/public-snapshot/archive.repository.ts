import { noticeWindowColumn } from "../maintenance/repository";
import { publicIncidentSubscriptionSql, publicPageWideSql } from "../subscribers/incident-visibility";
import { and, asc, desc, eq, getTableColumns, inArray, isNull, or, sql } from "drizzle-orm";
import { projectIncidentUpdateWording } from "../statuspage-import/imported-update.repository";
import { readPublicPlans } from "../statuspage-import/public-plan-reader";
import { createDatabase } from "../../platform/db/client";
import { components, incidentComponents, incidents, incidentUpdates, maintenance, maintenanceComponents } from "../../shared/schema";
import type { PublicSnapshotSource } from "./repository";
import { ARCHIVE_PAGE_SIZE, compareFeedEvents, decodeArchiveCursor, encodeArchiveCursor, issuedArchiveCursors, parseArchiveKey, type ArchiveCursor, type ArchivePage, type ArchiveRequest } from "./archive";
import { mostSevereState } from "../../shared/domain";
import { isPublicComponentShown } from "./component-visibility";
import { DAY, localMidnight } from "./format";
import { historyMinimumMs, longEnoughSql } from "./history-minimum";
import { publicPeakImpactSql } from "./public-impact";

export const publicMaintenanceColumns = {
  ...getTableColumns(maintenance),
  autoStart: sql<number>`COALESCE((SELECT auto_start FROM maintenance_automation WHERE maintenance_id=maintenance.id),1)`,
  autoComplete: sql<number>`COALESCE((SELECT auto_complete FROM maintenance_automation WHERE maintenance_id=maintenance.id),1)`,
};

type RecordKey = { id: string; at: string; kind: "incident" | "maintenance" };
type EventKey = { id: string; at: string; recordId: string; kind: "incident-update" | "maintenance-notice" };
export const publicIncident = publicIncidentSubscriptionSql("i");
export const publicMaintenance = `m.public_hidden=0 AND EXISTS(SELECT 1 FROM maintenance_components a LEFT JOIN components c ON c.id=a.component_id WHERE a.maintenance_id=m.id AND ((a.component_id IS NULL AND a.detached_internal=0) OR c.internal=0))`;
const compare = (a: { at: string; id: string; kind: string }, b: { at: string; id: string; kind: string }) => b.at.localeCompare(a.at) || b.id.localeCompare(a.id) || b.kind.localeCompare(a.kind);
function seek(column: string, id: string, kind: string, cursor: ArchiveCursor | null, values: unknown[]) {
  if (!cursor) return "";
  values.push(cursor.at, cursor.id);
  return ` AND (${column},${id}) ${kind < cursor.kind ? "<=" : "<"} (?,?)`;
}
function monthBounds(month: string, zone: string) {
  const next = month.endsWith("-12") ? `${Number(month.slice(0, 4)) + 1}-01-01` : `${month.slice(0, 5)}${String(Number(month.slice(5)) + 1).padStart(2, "0")}-01`;
  return [new Date(localMidnight(`${month}-01`, zone)).toISOString(), new Date(localMidnight(next, zone)).toISOString()];
}

// Rank the two kinds together for each component. A publication shared by
// several components needs only one copy in the saved feed input. Keep one
// extra event per component so a timed refresh can age out its next link.
function componentFeedStatement(binding: D1Database, componentIds: string[], since: string, incidentVisibility: string, maintenanceVisibility: string) {
  return binding.prepare(`WITH claimed AS (
    SELECT a.component_id AS componentId, u.id, u.published_at AS at, i.id AS recordId, 'incident-update' AS kind
    FROM incident_updates u INDEXED BY incident_updates_public_feed_seek
    JOIN incidents i ON i.id=u.incident_id JOIN incident_components a ON a.incident_id=i.id
    WHERE u.published_at>=?1 AND a.published_at IS NOT NULL AND a.component_id IN (SELECT value FROM json_each(?2)) AND ${incidentVisibility}
    UNION
    SELECT a.component_id, n.id, n.published_at, m.id, 'maintenance-notice'
    FROM maintenance_notices n INDEXED BY maintenance_notices_public_feed_seek
    JOIN maintenance m ON m.id=n.maintenance_id JOIN maintenance_components a ON a.maintenance_id=m.id
    WHERE n.published_at>=?1 AND a.component_id IN (SELECT value FROM json_each(?2)) AND ${maintenanceVisibility}
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY componentId ORDER BY at DESC, id DESC, kind DESC) AS position FROM claimed
  )
  SELECT DISTINCT id, at, recordId, kind FROM ranked WHERE position<=?3`)
    .bind(since, JSON.stringify(componentIds), ARCHIVE_PAGE_SIZE + 1);
}

// The combined first pages can exceed D1's bound parameter limit.
const idList = (ids: string[]) => sql`(SELECT value FROM json_each(${JSON.stringify(ids)}))`;

/** Cold archive requests do two bounded seeks and hydrate only the selected
 * records. Published generations cache their rendered result outside the
 * retained current-status bundle; accumulated history never enters that bundle. */
export async function loadArchiveSource(binding: D1Database, context: PublicSnapshotSource, key: string, generatedAt: string, readPlans = readPublicPlans): Promise<PublicSnapshotSource | null> {
  const request = parseArchiveKey(key);
  if (!request) return null;
  const database = createDatabase(binding);
  const scope = context.protectedPage;
  const incidentVisibility = scope ? scopedRecord("incident", scope) : publicIncident;
  const maintenanceVisibility = scope ? scopedRecord("maintenance", scope) : publicMaintenance;
  const selected = idList(context.components.map(component => component.id));
  let incidentIds: string[] = [], maintenanceIds: string[] = [];
  let updateIds: string[] | undefined, noticeIds: string[] | undefined;
  let nextCursor: string | null = null, nextAt: string | undefined;
  let previousMonth: string | undefined, nextMonth: string | undefined;
  const cursor = request.cursor && !request.kind.startsWith("api-") ? decodeArchiveCursor(request.cursor) : null;
  if (request.cursor && !request.kind.startsWith("api-") && !cursor) return null;
  // A page is stored only when the publisher could have linked to it: its cursor is the exact text issued for a visible record.
  const issued = !cursor || await issuedAnchor(binding, request, cursor, incidentVisibility, maintenanceVisibility, context.settings.timezone);
  if (request.kind === "incident") {
    const row = await binding.prepare(`SELECT i.id FROM incidents i WHERE i.reference=? AND ${incidentVisibility} LIMIT 1`).bind(request.reference).first<{ id: string }>();
    if (!row) return null;
    incidentIds = [row.id];
  } else if (request.kind === "maintenance") {
    const row = await binding.prepare(`SELECT m.id FROM maintenance m WHERE m.reference=? AND ${maintenanceVisibility} LIMIT 1`).bind(request.reference).first<{ id: string }>();
    if (!row) return null;
    maintenanceIds = [row.id];
  } else if (request.kind === "api-incidents" || request.kind === "api-maintenance") {
    const incident = request.kind === "api-incidents";
    const anchor = request.cursor ? await binding.prepare(incident ? `SELECT i.id,i.opened_at AS at FROM incidents i WHERE i.id=? AND ${incidentVisibility}` : `SELECT m.id,m.starts_at AS at FROM maintenance m WHERE m.id=? AND ${maintenanceVisibility}`).bind(request.cursor).first<{ id: string; at: string }>() : null;
    if (request.cursor && !anchor) return null;
    const query = incident ? `SELECT i.id FROM incidents i INDEXED BY incidents_public_archive_seek WHERE ${incidentVisibility}${anchor ? " AND (i.opened_at,i.id)<(?,?)" : ""} ORDER BY i.opened_at DESC,i.id DESC LIMIT ?` : `SELECT m.id FROM maintenance m INDEXED BY maintenance_public_archive_seek WHERE ${maintenanceVisibility}${anchor ? " AND (m.starts_at,m.id)>(?,?)" : ""} ORDER BY m.starts_at,m.id LIMIT ?`;
    const values = anchor ? [anchor.at, anchor.id, ARCHIVE_PAGE_SIZE + 1] : [ARCHIVE_PAGE_SIZE + 1];
    const rows = (await binding.prepare(query).bind(...values).all<{ id: string }>()).results;
    const page = rows.slice(0, ARCHIVE_PAGE_SIZE);
    nextCursor = rows.length > ARCHIVE_PAGE_SIZE ? page.at(-1)!.id : null;
    if (incident) incidentIds = page.map(row => row.id); else maintenanceIds = page.map(row => row.id);
  } else if (request.kind === "feed") {
    if (cursor && !["incident-update", "maintenance-notice"].includes(cursor.kind)) return null;
    const shown = (row: PublicSnapshotSource["components"][number]) => isPublicComponentShown({
      ...row, state: mostSevereState(context.claims.filter(claim => claim.componentId === row.id).map(claim => claim.state)),
    });
    const component = request.componentSlug ? context.components.find(row => row.id.toLowerCase() === request.componentSlug) : undefined;
    if (request.componentSlug && (!component || !shown(component))) return null;
    const since = new Date(Date.parse(generatedAt) - 365 * DAY).toISOString();
    const left: unknown[] = [since];
    const right: unknown[] = [since];
    const componentIncident = component ? " AND EXISTS(SELECT 1 FROM incident_components ca WHERE ca.incident_id=i.id AND ca.component_id=? AND ca.published_at IS NOT NULL)" : "";
    const componentMaintenance = component ? " AND EXISTS(SELECT 1 FROM maintenance_components ca WHERE ca.maintenance_id=m.id AND ca.component_id=?)" : "";
    if (component) { left.push(component.id); right.push(component.id); }
    const incidentSeek = seek("u.published_at", "u.id", "incident-update", cursor, left);
    const maintenanceSeek = seek("n.published_at", "n.id", "maintenance-notice", cursor, right);
    left.push(ARCHIVE_PAGE_SIZE + 1); right.push(ARCHIVE_PAGE_SIZE + 1);
    // Select the global cursor and the component pages in one transaction:
    // a concurrent publication must not move the boundary between these reads.
    const statements = [
      binding.prepare(`SELECT u.id,u.published_at AS at,u.incident_id AS recordId,'incident-update' AS kind FROM incident_updates u INDEXED BY incident_updates_public_feed_seek JOIN incidents i ON i.id=u.incident_id WHERE u.published_at>=? AND ${incidentVisibility}${componentIncident}${incidentSeek} ORDER BY u.published_at DESC,u.id DESC LIMIT ?`).bind(...left),
      binding.prepare(`SELECT n.id,n.published_at AS at,n.maintenance_id AS recordId,'maintenance-notice' AS kind FROM maintenance_notices n INDEXED BY maintenance_notices_public_feed_seek JOIN maintenance m ON m.id=n.maintenance_id WHERE n.published_at>=? AND ${maintenanceVisibility}${componentMaintenance}${maintenanceSeek} ORDER BY n.published_at DESC,n.id DESC LIMIT ?`).bind(...right),
    ];
    if (!cursor && !component) {
      const visible = context.components.filter(shown).map(row => row.id);
      if (visible.length) statements.push(componentFeedStatement(binding, visible, since, incidentVisibility, maintenanceVisibility));
    }
    const [updates, notices, componentEvents] = await binding.batch<EventKey>(statements);
    const rows = [...updates.results, ...notices.results].sort(compareFeedEvents);
    const page = rows.slice(0, ARCHIVE_PAGE_SIZE);
    nextCursor = rows.length > ARCHIVE_PAGE_SIZE ? encodeArchiveCursor(page.at(-1)!) : null;
    nextAt = rows[ARCHIVE_PAGE_SIZE]?.at;
    // Hydrate each event just once, even when it appears in several feeds.
    if (componentEvents && nextCursor) {
      const last = page.at(-1)!;
      page.push(...componentEvents.results.filter(row => compareFeedEvents(row, last) > 0));
    }
    updateIds = page.filter(row => row.kind === "incident-update").map(row => row.id);
    noticeIds = page.filter(row => row.kind === "maintenance-notice").map(row => row.id);
    incidentIds = [...new Set(page.filter(row => row.kind === "incident-update").map(row => row.recordId))];
    maintenanceIds = [...new Set(page.filter(row => row.kind === "maintenance-notice").map(row => row.recordId))];
  } else {
    if (cursor && !["incident", "maintenance"].includes(cursor.kind)) return null;
    const left: unknown[] = [], right: unknown[] = [];
    const incidentSeek = seek("i.resolved_at", "i.id", "incident", cursor, left);
    const maintenanceSeek = seek("COALESCE(m.completed_at,m.ends_at)", "m.id", "maintenance", cursor, right);
    let incidentMonth = "", maintenanceMonth = "";
    // History alone leaves out resolved incidents under the page's minimum; permalinks, feeds and the API keep them.
    const listed = `${incidentVisibility}${longEnoughSql(historyMinimumMs(context.settings))}`;
    if (request.month) {
      const [from, until] = monthBounds(request.month, context.settings.timezone);
      incidentMonth = " AND i.resolved_at>=? AND i.resolved_at<?";
      maintenanceMonth = " AND COALESCE(m.completed_at,m.ends_at)>=? AND COALESCE(m.completed_at,m.ends_at)<?";
      left.push(from, until); right.push(from, until);
      // Adjacent populated months are separate indexed seeks. A page holding
      // only one month's records must still navigate through the full archive.
      const [incidentBefore, incidentAfter, maintenanceBefore, maintenanceAfter] = await Promise.all([
        binding.prepare(`SELECT i.resolved_at AS at FROM incidents i INDEXED BY incidents_resolved_public_window WHERE i.lifecycle='Resolved' AND i.resolved_at<? AND ${listed} ORDER BY i.resolved_at DESC,i.id DESC LIMIT 1`).bind(from).first<{at: string}>(),
        binding.prepare(`SELECT i.resolved_at AS at FROM incidents i INDEXED BY incidents_resolved_public_window WHERE i.lifecycle='Resolved' AND i.resolved_at>=? AND ${listed} ORDER BY i.resolved_at,i.id LIMIT 1`).bind(until).first<{at: string}>(),
        binding.prepare(`SELECT COALESCE(m.completed_at,m.ends_at) AS at FROM maintenance m INDEXED BY maintenance_completed_public_window WHERE m.state IN ('Completed','Cancelled') AND COALESCE(m.completed_at,m.ends_at)<? AND ${maintenanceVisibility} ORDER BY COALESCE(m.completed_at,m.ends_at) DESC,m.id DESC LIMIT 1`).bind(from).first<{at: string}>(),
        binding.prepare(`SELECT COALESCE(m.completed_at,m.ends_at) AS at FROM maintenance m INDEXED BY maintenance_completed_public_window WHERE m.state IN ('Completed','Cancelled') AND COALESCE(m.completed_at,m.ends_at)>=? AND ${maintenanceVisibility} ORDER BY COALESCE(m.completed_at,m.ends_at),m.id LIMIT 1`).bind(until).first<{at: string}>(),
      ]);
      const monthOf = (at: string | undefined) => {
        if (!at) return undefined;
        const parts = new Intl.DateTimeFormat('en-US', {timeZone: context.settings.timezone, year: 'numeric', month: '2-digit'}).formatToParts(new Date(at));
        return `${parts.find(part => part.type === 'year')!.value}-${parts.find(part => part.type === 'month')!.value}`;
      };
      previousMonth = monthOf([incidentBefore?.at, maintenanceBefore?.at].filter((at): at is string => !!at).sort().at(-1));
      nextMonth = monthOf([incidentAfter?.at, maintenanceAfter?.at].filter((at): at is string => !!at).sort()[0]);
    }
    left.push(ARCHIVE_PAGE_SIZE + 1); right.push(ARCHIVE_PAGE_SIZE + 1);
    const [resolved, completed] = await Promise.all([
      binding.prepare(`SELECT i.id,i.resolved_at AS at,'incident' AS kind FROM incidents i INDEXED BY incidents_resolved_public_window WHERE i.lifecycle='Resolved' AND i.resolved_at IS NOT NULL AND ${listed}${incidentSeek}${incidentMonth} ORDER BY i.resolved_at DESC,i.id DESC LIMIT ?`).bind(...left).all<RecordKey>(),
      binding.prepare(`SELECT m.id,COALESCE(m.completed_at,m.ends_at) AS at,'maintenance' AS kind FROM maintenance m INDEXED BY maintenance_completed_public_window WHERE m.state IN ('Completed','Cancelled') AND ${maintenanceVisibility}${maintenanceSeek}${maintenanceMonth} ORDER BY COALESCE(m.completed_at,m.ends_at) DESC,m.id DESC LIMIT ?`).bind(...right).all<RecordKey>(),
    ]);
    const rows = [...resolved.results, ...completed.results].sort(compare);
    const page = rows.slice(0, ARCHIVE_PAGE_SIZE);
    nextCursor = rows.length > ARCHIVE_PAGE_SIZE ? encodeArchiveCursor(page.at(-1)!) : null;
    incidentIds = page.filter(row => row.kind === "incident").map(row => row.id);
    maintenanceIds = page.filter(row => row.kind === "maintenance").map(row => row.id);
  }
  const [[incidentRows, maintenanceRows, attachments, maintenanceAttachments, updates], notices, reports, importedUpdates] = await Promise.all([
    database.batch([
      database.select({ ...getTableColumns(incidents), pageWide: sql<number>`${sql.raw(publicPageWideSql("incidents"))}`, retainedImpact: sql<PublicSnapshotSource["claims"][number]["state"] | null>`${sql.raw(scope ? "peak_impact" : publicPeakImpactSql("incidents"))}` }).from(incidents).where(and(inArray(incidents.id, idList(incidentIds)), isNull(incidents.deletedAt))).orderBy(desc(incidents.openedAt), desc(incidents.id)),
      database.select(publicMaintenanceColumns).from(maintenance).where(inArray(maintenance.id, idList(maintenanceIds))).orderBy(asc(maintenance.startsAt), asc(maintenance.id)),
      database.select(getTableColumns(incidentComponents)).from(incidentComponents).leftJoin(components, eq(incidentComponents.componentId, components.id)).where(and(inArray(incidentComponents.incidentId, idList(incidentIds)), sql`incident_components.published_at IS NOT NULL`, scope ? inArray(incidentComponents.componentId, selected) : or(and(isNull(incidentComponents.componentId), sql`incident_components.detached_internal=0`), eq(components.internal, false)))),
      database.select(getTableColumns(maintenanceComponents)).from(maintenanceComponents).leftJoin(components, eq(maintenanceComponents.componentId, components.id)).where(and(inArray(maintenanceComponents.maintenanceId, idList(maintenanceIds)), scope ? inArray(maintenanceComponents.componentId, selected) : or(and(isNull(maintenanceComponents.componentId), sql`maintenance_components.detached_internal=0`), eq(components.internal, false)))),
      database.select().from(incidentUpdates).where(and(inArray(incidentUpdates.incidentId, idList(incidentIds)), updateIds ? inArray(incidentUpdates.id, idList(updateIds)) : undefined)).orderBy(desc(incidentUpdates.publishedAt), desc(incidentUpdates.id)),
    ]),
    maintenanceIds.length && (!noticeIds || noticeIds.length) ? binding.prepare(`SELECT id,maintenance_id AS maintenanceId,kind,body,published_at AS publishedAt, ${noticeWindowColumn} FROM maintenance_notices WHERE maintenance_id IN (SELECT value FROM json_each(?))${noticeIds ? " AND id IN (SELECT value FROM json_each(?))" : ""} ORDER BY published_at DESC,rowid DESC`).bind(JSON.stringify(maintenanceIds), ...(noticeIds ? [JSON.stringify(noticeIds)] : [])).all<PublicSnapshotSource["maintenanceNotices"][number]>().then(rows => rows.results) : [],
    incidentIds.length && request.kind !== "feed" ? binding.prepare(`SELECT incident_id AS incidentId,summary,timeline,cause,remediation,published_at AS publishedAt FROM incident_reports WHERE published_at IS NOT NULL AND incident_id IN (${incidentIds.map(() => "?").join(",")})`).bind(...incidentIds).all<PublicSnapshotSource["reports"][number]>().then(rows => rows.results) : [],
    maintenanceIds.length && request.kind !== "feed" ? binding.prepare(`SELECT id,maintenance_id AS maintenanceId,body,published_at AS publishedAt,source_states AS sourceStates FROM import_maintenance_updates WHERE maintenance_id IN (${maintenanceIds.map(() => "?").join(",")}) ORDER BY published_at DESC,id`).bind(...maintenanceIds).all<NonNullable<PublicSnapshotSource["importedMaintenanceUpdates"]>[number]>().then(rows => rows.results) : [],
  ]);
  // Any of 120,000 month addresses parses; only a month holding records is a page the publisher's history links to.
  const stored = issued && !(request.kind === "month" && !request.cursor && !incidentIds.length && !maintenanceIds.length);
  const archive: ArchivePage = { kind: request.kind, cursor: request.cursor, month: request.month, previousMonth, nextMonth, componentSlug: request.componentSlug, nextCursor, nextAt, pageSize: ARCHIVE_PAGE_SIZE, stored };
  return { ...context, archive, incidents: incidentRows.map(({ retainedImpact, ...row }) => row), maintenance: maintenanceRows, incidentComponents: attachments, maintenanceComponents: maintenanceAttachments, updates: await projectIncidentUpdateWording(binding, updates, readPlans), maintenanceNotices: notices, reports, importedMaintenanceUpdates: importedUpdates, incidentImpacts: Object.fromEntries(incidentRows.flatMap(({ id, retainedImpact }) => retainedImpact === null ? [] : [[id, retainedImpact]])) };
}

const anchorQueries: Record<ArchiveCursor["kind"], (incident: string, maintenance: string) => string> = {
  incident: (incident) => `SELECT NULL AS recordId FROM incidents i WHERE i.id=? AND i.resolved_at=? AND ${incident}`,
  maintenance: (_, maintenance) => `SELECT NULL AS recordId FROM maintenance m WHERE m.id=? AND COALESCE(m.completed_at,m.ends_at)=? AND ${maintenance}`,
  "incident-update": (incident) => `SELECT u.incident_id AS recordId FROM incident_updates u JOIN incidents i ON i.id=u.incident_id WHERE u.id=? AND u.published_at=? AND ${incident}`,
  "maintenance-notice": (_, maintenance) => `SELECT n.maintenance_id AS recordId FROM maintenance_notices n JOIN maintenance m ON m.id=n.maintenance_id WHERE n.id=? AND n.published_at=? AND ${maintenance}`,
};

/** A cursor is a page the publisher produced only when it names a visible record, in a text the
 * publisher issues for that record, inside the requested month. Other cursors are served, never stored. */
async function issuedAnchor(binding: D1Database, request: ArchiveRequest, cursor: ArchiveCursor, incidentVisibility: string, maintenanceVisibility: string, zone: string) {
  const feed = request.kind === "feed";
  if (feed !== (cursor.kind === "incident-update" || cursor.kind === "maintenance-notice")) return false;
  const row = await binding.prepare(anchorQueries[cursor.kind](incidentVisibility, maintenanceVisibility)).bind(cursor.id, cursor.at).first<{ recordId: string | null }>();
  if (!row || !issuedArchiveCursors({ id: cursor.id, at: cursor.at, kind: cursor.kind, ...(feed ? { recordId: row.recordId ?? "" } : {}) }).includes(request.cursor!)) return false;
  if (!request.month) return true;
  const [from, until] = monthBounds(request.month, zone);
  return cursor.at >= from && cursor.at < until;
}

export function scopedRecord(kind: "incident" | "maintenance", path: string) {
  // Only validated ASCII slugs may become part of these query predicates.
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(path)) throw new Error("Invalid status page path.");
  if (kind === "incident") return `i.deleted_at IS NULL AND EXISTS(SELECT 1 FROM incident_status_pages pa WHERE pa.incident_id=i.id AND pa.page_path='${path}') AND EXISTS(SELECT 1 FROM incident_updates u WHERE u.incident_id=i.id)`;
  return `EXISTS(SELECT 1 FROM maintenance_status_pages pa WHERE pa.maintenance_id=m.id AND pa.page_path='${path}')`;
}
