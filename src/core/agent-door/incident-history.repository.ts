import { and, asc, eq, getTableColumns, inArray, isNull, or, sql } from "drizzle-orm";
import type { ComponentsService } from "../features/components/service";
import { isPublicComponentShown } from "../features/public-snapshot/component-visibility";
import { publicUpdate } from "../features/public-snapshot/public-update";
import { projectIncidentUpdateWording } from "../features/statuspage-import/imported-update.repository";
import { untouchedPreparationSql, preparationSql } from "../features/incidents/repository";
import { publicIncidentSubscriptionSql } from "../features/subscribers/incident-visibility";
import { createDatabase } from "../platform/db/client";
import type { ComponentState, IncidentLifecycle } from "../shared/domain";
import { components, incidentComponents, incidents, incidentUpdates } from "../shared/schema";
import type { HistoryWindow } from "./history-window";
import { historyCoverage } from "./history-window.repository";

type Cursor = { incident_id: string; published_at: string; update_id: string };

type Filter = { incidentId: string } | { window: HistoryWindow; publicOrigin: string };

// Seek each attached timeline at the lower bound, including at most one
// predecessor. An incident may have resolved and reopened since this interval.
// Use the saved publication scope when present. Older rows only have the
// retained attachment and its first publication time.
function windowUpdates(window: HistoryWindow, limit: number, cursor?: Cursor) {
  const { from, to, component_id } = window;
  return sql`(WITH attached AS (
    SELECT a.incident_id, a.published_at, (
      SELECT prior.id FROM incident_updates prior
      WHERE prior.incident_id=a.incident_id AND julianday(prior.published_at)<julianday(${from})
      ORDER BY julianday(prior.published_at) DESC, prior.created_at DESC, prior.id DESC LIMIT 1
    ) AS previous_id
    FROM incident_components a JOIN incidents i ON i.id=a.incident_id
    JOIN components c ON c.id=a.component_id AND c.internal=0
    WHERE a.component_id=${component_id} AND a.incident_id>=${cursor?.incident_id ?? ""}
      AND julianday(a.published_at)<julianday(${to}) AND ${sql.raw(publicIncidentSubscriptionSql("i"))}
  ), candidates AS (
    SELECT a.published_at AS attached_at, u.id, u.incident_id, u.published_at, u.component_snapshot_json
    FROM attached a JOIN incident_updates u ON u.id=a.previous_id WHERE u.lifecycle<>'Resolved'
    UNION ALL
    SELECT a.published_at, u.id, u.incident_id, u.published_at, u.component_snapshot_json
    FROM attached a CROSS JOIN incident_updates u ON u.incident_id=a.incident_id
    WHERE julianday(u.published_at)>=CASE WHEN a.incident_id=${cursor?.incident_id ?? ""}
      THEN max(julianday(${from}),julianday(${cursor?.published_at ?? from})) ELSE julianday(${from}) END
      AND julianday(u.published_at)<julianday(${to})
  )
  SELECT DISTINCT id FROM candidates WHERE julianday(attached_at)<=julianday(published_at)
    AND (json_array_length(component_snapshot_json)=0 OR EXISTS (
      SELECT 1 FROM json_each(component_snapshot_json) claim
      WHERE json_extract(claim.value,'$.componentId')=${component_id} AND json_extract(claim.value,'$.internal')=0))
    AND (incident_id,julianday(published_at),id)>(${cursor?.incident_id ?? ""},julianday(${cursor?.published_at ?? from}),${cursor?.update_id ?? ""})
  ORDER BY incident_id,julianday(published_at),id LIMIT ${limit + 1})`;
}

// Seek on published updates so even a single long incident has bounded pages.
// A cursor is only a position. Every page independently applies public visibility.
export async function publishedHistory(binding: D1Database, catalogue: ComponentsService, limit: number, cursor?: Cursor, filter?: Filter) {
  const scope = filter && "window" in filter ? filter : undefined;
  const coverage = scope && await historyCoverage(binding, scope.window);
  if (coverage && !coverage.current_component_state) return { coverage, incidents: [], next_cursor: null };
  const db = createDatabase(binding);
  const rows = await db.select({
    id: incidents.id, title: incidents.title, reference: incidents.reference, lifecycle: incidents.lifecycle,
    opened_at: incidents.openedAt, resolved_at: incidents.resolvedAt, update: incidentUpdates,
  }).from(incidentUpdates).innerJoin(incidents, eq(incidents.id, incidentUpdates.incidentId))
    .where(and(
      scope ? inArray(incidentUpdates.id, windowUpdates(scope.window, limit, cursor)) : sql.raw(publicIncidentSubscriptionSql("incidents")),
      filter && "incidentId" in filter ? eq(incidents.id, filter.incidentId) : undefined,
      !scope && cursor ? sql`(${incidentUpdates.incidentId}, ${incidentUpdates.publishedAt}, ${incidentUpdates.id})
        > (${cursor.incident_id}, ${cursor.published_at}, ${cursor.update_id})` : undefined,
    ))
    .orderBy(asc(incidentUpdates.incidentId),
      scope ? sql`julianday(${incidentUpdates.publishedAt})` : asc(incidentUpdates.publishedAt), asc(incidentUpdates.id))
    .limit(limit + 1).all();
  const page = rows.slice(0, limit);
  const last = page.at(-1)?.update;
  const next_cursor = rows.length > limit && last
    ? { incident_id: last.incidentId, published_at: last.publishedAt, update_id: last.id, ...(scope && { window: scope.window }) } : null;
  if (!page.length) return { incidents: [], next_cursor, ...(coverage && { coverage }) };

  const ids = [...new Set(page.map(row => row.id))];
  const [items, attachments, updates] = await Promise.all([
    scope ? [] : catalogue.list(),
    db.select(getTableColumns(incidentComponents)).from(incidentComponents)
      .leftJoin(components, eq(incidentComponents.componentId, components.id))
      .where(and(inArray(incidentComponents.incidentId, ids), sql`incident_components.published_at IS NOT NULL`,
        scope && eq(incidentComponents.componentId, scope.window.component_id),
        or(eq(components.internal, false), and(isNull(incidentComponents.componentId), sql`incident_components.detached_internal=0`))))
      .orderBy(asc(incidentComponents.id)).all(),
    projectIncidentUpdateWording(binding, page.map(row => row.update)),
  ]);
  const visible = new Set(scope ? [scope.window.component_id] : items.filter(item => !item.internal && isPublicComponentShown({
    ...item, state: item.publicState,
  })).map(item => item.id));
  const source = { components: items, incidentComponents: attachments };
  return {
    next_cursor, ...(coverage && { coverage }),
    incidents: ids.map(id => {
      const { title, reference, lifecycle, opened_at, resolved_at } = page.find(row => row.id === id)!;
      return {
        id, title, reference, lifecycle, opened_at, resolved_at,
        components: attachments.filter(row => row.incidentId === id && (!row.componentId || visible.has(row.componentId)))
          .map(row => ({ id: row.componentId, name: row.componentName })),
        updates: updates.filter(row => row.incidentId === id).map(row => {
          const update = publicUpdate(source, row, visible);
          return {
            id: update.id, published_at: update.publishedAt, lifecycle: update.lifecycle,
            ...(scope && {
              timing: Date.parse(update.publishedAt) < Date.parse(scope.window.from) ? "before_window" : "in_window",
              is_retroactive: row.isRetroactive, recorded_at: row.createdAt, updated_at: row.updatedAt,
              public_url: `${scope.publicOrigin}/incidents/${encodeURIComponent(reference)}#update-${update.id}`,
            }),
            body: update.customerImpact, affected_audience: update.affectedAudience,
            what_still_works: update.whatStillWorks, details: update.details,
            next_update_at: update.lifecycle === "Resolved" ? null : update.nextUpdateAt,
            corrects_update_id: update.correctsUpdateId,
            component_changes: (update.componentChanges ?? []).map(change => ({
              component_id: change.componentId, name: change.name, previous_state: change.previousState, new_state: change.newState,
              ...(change.remainingState && change.remainingState !== "Operational" && { remaining_state: change.remainingState }),
            })),
          };
        }),
      };
    }),
  };
}

export async function publicIncident(binding: D1Database, id: string) {
  return Boolean(await binding.prepare(`SELECT 1 FROM incidents i WHERE i.id=? AND (${publicIncidentSubscriptionSql("i")})`).bind(id).first());
}

/** Open public notices that already name a component of this private incident. */
export async function openPublicIncidents(binding: D1Database, id: string) {
  const { results } = await binding.prepare(`SELECT DISTINCT i.id, i.reference FROM incident_components mine
    JOIN incident_components a ON a.component_id=mine.component_id AND a.published_at IS NOT NULL
    JOIN components c ON c.id=a.component_id AND c.internal=0
    JOIN incidents i ON i.id=a.incident_id
    WHERE mine.incident_id=? AND i.id<>mine.incident_id AND i.lifecycle<>'Resolved' AND (${publicIncidentSubscriptionSql("i")})
    ORDER BY i.id LIMIT 20`).bind(id).all<{ id: string; reference: string }>();
  return results;
}

// The intake service saves an empty first notice for the source creator.
// Never return a private draft ID as the revision of a public incident.
export async function incidentProgress(binding: D1Database, id: string, operator: string) {
  return binding.prepare(`
    WITH totals AS (SELECT count(*) AS published FROM incident_updates WHERE incident_id=?)
    SELECT i.id, i.reference, i.lifecycle, i.opened_at, i.resolved_at,
      CASE WHEN published=0 THEN 'intake'
        WHEN i.lifecycle='Resolved' THEN 'resolved' ELSE 'active' END AS state,
      CASE WHEN published=0 THEN d.id||':0'
        WHEN d.id IS NULL OR ${untouchedPreparationSql("d")} THEN '-:'||published END AS revision
    FROM incidents i CROSS JOIN totals LEFT JOIN incident_drafts d ON d.incident_id=i.id
    WHERE i.id=? AND ((${publicIncidentSubscriptionSql("i")}) OR (
      published=0 AND i.deleted_at IS NULL AND i.public_hidden=0 AND i.lifecycle='Investigating'
      AND i.created_by_operator_id=? AND d.author_operator_id=i.created_by_operator_id
      AND d.created_at=i.created_at AND d.lifecycle=i.lifecycle
      AND d.customer_impact='' AND d.affected_audience='' AND d.what_still_works='' AND d.details=''
      AND d.next_update_at IS NULL AND d.scheduled_publish_at IS NULL AND d.reviewed_at IS NULL
      AND d.corrects_update_id IS NULL AND d.component_changes_json='[]' AND d.page_paths IS NULL
      AND EXISTS (SELECT 1 FROM alert_receipts r WHERE r.incident_id=i.id AND r.state='firing')
    ))`).bind(id, id, operator).first<{
      id: string; reference: string; lifecycle: IncidentLifecycle; opened_at: string; resolved_at: string | null;
      state: "intake" | "active" | "resolved"; revision: string | null;
    }>();
}

/** The saved draft that hides a public incident's revision. Lamp's untouched reminder draft hides nothing. */
export async function pendingDraft(binding: D1Database, id: string, operator: string) {
  const draft = await binding.prepare(`SELECT d.id||':'||(SELECT count(*) FROM incident_updates WHERE incident_id=d.incident_id) AS revision,
      d.author_operator_id=? AS mine, d.scheduled_publish_at, ${preparationSql("d")} AS prepared
    FROM incident_drafts d WHERE d.incident_id=? AND NOT ${untouchedPreparationSql("d")}`).bind(operator, id)
    .first<{ revision: string; mine: number; scheduled_publish_at: string | null; prepared: number }>();
  if (!draft) return null;
  const mine = draft.mine === 1, agent_may_replace = mine && !draft.scheduled_publish_at && !draft.prepared;
  const reason = !mine ? "Another operator saved this draft, so you cannot read, replace or publish over it. Ask them to publish or discard it in Lamp."
    : draft.scheduled_publish_at ? "This draft is scheduled to publish. A person must change or cancel the schedule in Lamp first."
    : draft.prepared ? "Lamp prepared this reminder draft and a person has reviewed it. Only a person can save, publish or discard it in Lamp."
    : "Your operator's own draft. lamp.incidents.drafts returns its revision. Ask them before replacing wording you did not save. Policy can still refuse to replace the only copy.";
  return {
    // The operator's own editable draft is read through lamp.incidents.drafts.
    revision: agent_may_replace ? null : draft.revision, author: mine ? "your_operator" as const : "another_operator" as const,
    scheduled_publish_at: draft.scheduled_publish_at, agent_may_replace, reason,
  };
}

/** Every saved draft this operator's agent can edit or publish now, newest first, including one an alert opened.
 * Lamp's reminder draft is left out while it holds Lamp's words, which no tool publishes.
 * Titles and wording stay out: an alert's title is private evidence, and lamp.incidents.read returns the operator's own. */
export async function waitingDrafts(binding: D1Database, operator: string, limit: number) {
  const { results } = await binding.prepare(`
    WITH mine AS (
      SELECT i.id, i.reference, i.opened_at, i.lifecycle, d.id AS draft_id,
        (SELECT count(*) FROM incident_updates u WHERE u.incident_id=i.id) AS published_updates,
        EXISTS (SELECT 1 FROM alert_receipts r WHERE r.incident_id=i.id) AS opened_by_alert,
        (${publicIncidentSubscriptionSql("i")}) AS is_public
      FROM incident_drafts d JOIN incidents i ON i.id=d.incident_id
      WHERE d.author_operator_id=? AND d.scheduled_publish_at IS NULL AND i.deleted_at IS NULL
        AND NOT ${preparationSql("d")}
    )
    SELECT *, count(*) OVER () AS total, (
      SELECT json_group_array(json_object('id',c.component_id,'name',c.component_name,'state',c.state))
      FROM incident_components c WHERE c.incident_id=mine.id
    ) AS components
    FROM mine WHERE (published_updates>0 AND is_public) OR (published_updates=0 AND lifecycle<>'Resolved')
    ORDER BY opened_at DESC, id DESC LIMIT ?`).bind(operator, limit).all<{
      id: string; reference: string; opened_at: string; draft_id: string; published_updates: number;
      opened_by_alert: number; total: number; components: string;
    }>();
  return {
    total: results[0]?.total ?? 0,
    drafts: results.map(row => ({
      id: row.id, reference: row.reference, revision: `${row.draft_id}:${row.published_updates}`, opened_at: row.opened_at,
      opened_by_alert: row.opened_by_alert === 1, published_updates: row.published_updates,
      components: JSON.parse(row.components) as Array<{ id: string | null; name: string; state: ComponentState }>,
    })),
  };
}
