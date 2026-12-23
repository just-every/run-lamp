import { mostSevereState } from "./domain";
import { statuspageStates, statuspageImpacts, statuspageMaintenanceStatuses, statuspageNoticeStatuses, statuspagePublicId } from "./statuspage-mapping";
import type { PublicSnapshotModel } from "../features/public-snapshot/renderer";
import type { PublicSnapshotSource } from "../features/public-snapshot/repository";
import { updateText } from "../features/public-snapshot/feed-widget";
import { importedMaintenanceUpdateLabel, importedMaintenanceUpdateFacts } from "./imported-maintenance-update";
import { groupComponentsByHeading } from "./component-order";

type Component = Pick<PublicSnapshotModel["visibleComponents"][number],"id"|"name"|"description"|"state"|"displayOrder">;
export type StatuspageProjectionModel=Pick<PublicSnapshotModel,"settings"|"origin"|"generatedAt"|"overall"|"incidents"|"maintenance"> & {visibleComponents:Component[]};

/** PAGE-016 and subscriber webhooks project the very same public records. */
export function projectStatuspageRecords(model:StatuspageProjectionModel,source:PublicSnapshotSource) {
  const id = (native: string) => statuspagePublicId(native,source.publicApiIds);
  const page = { id: id(model.settings.feedId), name: model.settings.pageName, url: model.origin, time_zone: model.settings.timezone, updated_at: model.generatedAt };
  const status = { indicator: statuspageImpacts[model.overall], description: model.overall === "Operational" ? "All Systems Operational" : model.overall };
  const byId = new Map(source.components.map(component => [component.id, component]));
  const visible = model.visibleComponents.map(component => ({ ...byId.get(component.id)!, ...component }));
  const renderComponent = (component: typeof visible[number], position: number) => ({
    id: id(component.id), name: component.name, description: component.description || null, status: statuspageStates[component.state], position,
    group_id: component.groupId ? id(component.groupId) : null, group: false, only_show_if_degraded: component.onlyShowIfDegraded,
    page_id: page.id, created_at: component.createdAt, updated_at: component.updatedAt, ...(component.showcase !== undefined ? { showcase: component.showcase } : {}), ...(component.uptimeStartDate ? { start_date: component.uptimeStartDate } : {}),
  });
  const publicComponents = groupComponentsByHeading(visible).flatMap(([heading, members], position) => {
    const [first] = members;
    if (heading === null || !first.groupId) return [renderComponent(first, position)];
    const group = { id: id(first.groupId), name: heading, description: first.groupDescription || null, status: statuspageStates[mostSevereState(members.map(component => component.state))], position, group_id: null, group: true, components: members.map(component => id(component.id)), only_show_if_degraded: false, page_id: page.id, created_at: first.groupCreatedAt, updated_at: first.groupUpdatedAt };
    return [group, ...members.map(component => renderComponent(component, component.displayOrder))];
  });
  const components = publicComponents.filter(component => !component.group);
  const componentIds = new Set(model.visibleComponents.map(component => component.id));
  const incidentComponents = (incidentId: string) => source.incidentComponents.filter(row => row.incidentId === incidentId && row.componentId && componentIds.has(row.componentId)).flatMap(row => {
    const component = components.find(component => component.id === id(row.componentId!));
    return component ? [component] : [];
  });
  const storedUpdates = new Map(source.updates.map(update => [update.id, update]));
  const incidents = model.incidents.map(incident => {
    const stored = source.incidents.find(row => row.id === incident.id)!;
    const originalIncident = incident.updates.map(update => storedUpdates.get(update.id)?.sourceStatuspage).find(Boolean);
    // Older journals wrote the move-in time to the parent row. Its source
    // creation clock distinguishes those rows from newly preserved timestamps.
    const sourceClocks = originalIncident?.incidentCreatedAt === stored.createdAt;
    return {
      id: id(incident.id), page_id: page.id, name: incident.title,
      status: incident.lifecycle.toLowerCase(), impact: incident.effectiveImpact,
      postmortem_body: incident.report ? [incident.report.summary, incident.report.timeline, incident.report.cause, incident.report.remediation].filter(Boolean).join("\n\n") : null,
      postmortem_published_at: incident.report?.publishedAt ?? null,
      shortlink: `${page.url}/incidents/${incident.reference}`,
      created_at: originalIncident?.incidentCreatedAt ?? incident.openedAt,
      updated_at: sourceClocks ? stored.updatedAt : incident.updates[0]?.publishedAt ?? stored.updatedAt,
      started_at: incident.openedAt, resolved_at: incident.resolvedAt, reminder_intervals: null,
      monitoring_at: incident.updates.find(update => update.lifecycle === "Monitoring")?.publishedAt ?? null,
      components: incidentComponents(incident.id),
      incident_updates: incident.updates.map(update => {
        const original = storedUpdates.get(update.id)?.sourceStatuspage;
        let body: string | null = update.customerImpact;
        if (!original) body = updateText(incident, update, model.settings.timezone);
        else if (original.blankBody !== undefined) body = original.blankBody;
        const affected = (update.componentChanges ?? []).filter(change => change.componentId && componentIds.has(change.componentId));
        return {
          id: id(update.id), incident_id: id(incident.id), status: original?.status ?? update.lifecycle.toLowerCase(),
          body,
          created_at: original?.createdAt ?? update.publishedAt, updated_at: original ? original.updatedAt : update.publishedAt, display_at: original ? original.displayAt : update.publishedAt,
          deliver_notifications: null, custom_tweet: null, tweet_id: null,
          affected_components: affected.map(change => ({ code: id(change.componentId!), name: change.name, old_status: statuspageStates[change.previousState], new_status: statuspageStates[change.newState] })),
        };
      }),
    };
  });
  const maintenance = model.maintenance.map(item => {
    const stored = source.maintenance.find(row => row.id === item.id)!;
    // The public page lists a window's own notices and the updates carried in from the page it moved
    // from; the compatible API lists the same messages. An imported update whose source kept no
    // lifecycle has no status rather than the window's present-day one.
    // Moving the end of work under way is a reschedule too. Lamp writes a started notice whenever it starts work,
    // so a window that ran without one was already running when it was carried in.
    const startedAt = item.notices.find(notice => notice.kind === "started")?.publishedAt
      ?? (["In progress", "Completed"].includes(item.state) ? "" : null);
    const noticeStatus = (notice: typeof item.notices[number]) => notice.kind === "rescheduled" && startedAt !== null && notice.publishedAt >= startedAt
      ? statuspageMaintenanceStatuses["In progress"] : statuspageNoticeStatuses[notice.kind] ?? null;
    const updates = [
      ...item.notices.map(notice => ({ id: notice.id, body: notice.body, status: noticeStatus(notice),publishedAt: notice.publishedAt, createdAt: notice.publishedAt, updatedAt: notice.publishedAt, displayAt: notice.publishedAt, hasSourceClocks: false, affected: [] })),
      ...(item.importedUpdates ?? []).map(update => {
        const facts = importedMaintenanceUpdateFacts(update);
        const affected = facts.components.flatMap(change => {
          const visible = components.find(component => component.id === (change.nativeId ? id(change.nativeId) : change.code));
          return visible ? [{ code: visible.id, name: change.name || visible.name, old_status: change.old_status ?? null, new_status: change.new_status }] : [];
        });
        return { id: update.id, body: facts.bodyWasNull ? null : update.body, status: statuspageMaintenanceStatuses[importedMaintenanceUpdateLabel(update)] ?? null, publishedAt: update.publishedAt, createdAt: facts.createdAt, updatedAt: facts.updatedAt, displayAt: facts.displayAt, hasSourceClocks: facts.hasSourceClocks, affected };
      }),
    ].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    return {
      id: id(item.id), page_id: page.id, name: item.title, status: statuspageMaintenanceStatuses[item.state], impact: "maintenance", shortlink: `${page.url}/maintenance/${item.reference}`, created_at: stored.createdAt, updated_at: updates[0]?.hasSourceClocks ? stored.updatedAt : updates[0]?.publishedAt ?? stored.updatedAt, resolved_at: item.completedAt, monitoring_at: null, started_at: item.startsAt, scheduled_for: item.startsAt, scheduled_until: item.endsAt, scheduled_auto_in_progress: Boolean(stored.autoStart ?? true), scheduled_auto_completed: Boolean(stored.autoComplete ?? true),
      components: source.maintenanceComponents.filter(row => row.maintenanceId === item.id && row.componentId && componentIds.has(row.componentId)).flatMap(row => components.filter(component => component.id === id(row.componentId!))),
      incident_updates: updates.map(update => ({ id: id(update.id), incident_id: id(item.id), body: update.body, status: update.status, created_at: update.createdAt, updated_at: update.updatedAt, display_at: update.displayAt, affected_components: update.affected, deliver_notifications: null, custom_tweet: null, tweet_id: null })),
    };
  });
  return {page,status,components:publicComponents,incidents,maintenance};
}
