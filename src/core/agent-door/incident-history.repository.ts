import { and, asc, eq, getTableColumns, inArray, isNull, or, sql } from "drizzle-orm";
import type { ComponentsService } from "../features/components/service";
import { isPublicComponentShown } from "../features/public-snapshot/component-visibility";
import { publicUpdate } from "../features/public-snapshot/public-update";
import { projectIncidentUpdateWording } from "../features/statuspage-import/imported-update.repository";
import { publicIncidentSubscriptionSql } from "../features/subscribers/incident-visibility";
import { createDatabase } from "../platform/db/client";
import { components, incidentComponents, incidents, incidentUpdates } from "../shared/schema";

type Cursor = { incident_id: string; published_at: string; update_id: string };

// Seek on published updates so even a single long incident has bounded pages.
// A cursor is only a position. Every page independently applies public visibility.
export async function publishedHistory(binding: D1Database, catalogue: ComponentsService, limit: number, cursor?: Cursor) {
  const db = createDatabase(binding);
  const rows = await db.select({
    id: incidents.id, title: incidents.title, reference: incidents.reference, lifecycle: incidents.lifecycle,
    opened_at: incidents.openedAt, resolved_at: incidents.resolvedAt, update: incidentUpdates,
  }).from(incidentUpdates).innerJoin(incidents, eq(incidents.id, incidentUpdates.incidentId))
    .where(and(sql.raw(publicIncidentSubscriptionSql("incidents")), cursor && sql`
      (${incidentUpdates.incidentId}, ${incidentUpdates.publishedAt}, ${incidentUpdates.id})
      > (${cursor.incident_id}, ${cursor.published_at}, ${cursor.update_id})`))
    .orderBy(asc(incidentUpdates.incidentId), asc(incidentUpdates.publishedAt), asc(incidentUpdates.id))
    .limit(limit + 1).all();
  const page = rows.slice(0, limit);
  const last = page.at(-1)?.update;
  const next_cursor = rows.length > limit && last
    ? { incident_id: last.incidentId, published_at: last.publishedAt, update_id: last.id } : null;
  if (!page.length) return { incidents: [], next_cursor };

  const ids = [...new Set(page.map(row => row.id))];
  const [items, attachments, updates] = await Promise.all([
    catalogue.list(),
    db.select(getTableColumns(incidentComponents)).from(incidentComponents)
      .leftJoin(components, eq(incidentComponents.componentId, components.id))
      .where(and(inArray(incidentComponents.incidentId, ids), sql`incident_components.published_at IS NOT NULL`,
        or(eq(components.internal, false), and(isNull(incidentComponents.componentId), sql`incident_components.detached_internal=0`))))
      .orderBy(asc(incidentComponents.id)).all(),
    projectIncidentUpdateWording(binding, page.map(row => row.update)),
  ]);
  const visible = new Set(items.filter(item => !item.internal && isPublicComponentShown({
    ...item, state: item.publicState,
  })).map(item => item.id));
  const source = { components: items, incidentComponents: attachments };
  return {
    next_cursor,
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
            body: update.customerImpact, affected_audience: update.affectedAudience,
            what_still_works: update.whatStillWorks, details: update.details,
            next_update_at: update.lifecycle === "Resolved" ? null : update.nextUpdateAt,
            corrects_update_id: update.correctsUpdateId,
            component_changes: (update.componentChanges ?? []).map(change => ({
              component_id: change.componentId, name: change.name, previous_state: change.previousState, new_state: change.newState,
            })),
          };
        }),
      };
    }),
  };
}
