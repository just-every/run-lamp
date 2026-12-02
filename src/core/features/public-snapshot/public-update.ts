import type { PublicSnapshotSource } from "./repository";
import type { PublicIncident } from "./record-markup";

/** Project the immutable update into public fields before any surface renders it. */
export function publicUpdate(source: PublicSnapshotSource, update: PublicSnapshotSource["updates"][number]): PublicIncident["updates"][number] {
  const attachments = source.incidentComponents.filter(row => row.incidentId === update.incidentId);
  const componentChanges = (update.componentChanges ?? []).filter(change => (source.protectedPage || !change.internal) && attachments.some(row =>
    row.componentId === change.componentId || (row.componentId === null && row.componentName === change.name)));
  return {
    id: update.id, correctsUpdateId: update.correctsUpdateId, lifecycle: update.lifecycle, affectedAudience: update.affectedAudience,
    customerImpact: update.customerImpact, whatStillWorks: update.whatStillWorks, details: update.details,
    nextUpdateAt: update.nextUpdateAt, publishedAt: update.publishedAt, componentChanges,
  };
}

/** A maintenance update keeps the IDs and names recorded at publication.
 * Project its component changes against this page before providing the JSON
 * to templates, compatible APIs or native public collections. */
export function publicMaintenanceUpdate(
  update: NonNullable<PublicSnapshotSource["importedMaintenanceUpdates"]>[number],
  nativeIds: Set<string>, sourceIds: Set<string>,
) {
  if (!update.sourceStates) return update;
  const source = JSON.parse(update.sourceStates);
  const components = Array.isArray(source) ? source : source?.components;
  if (!Array.isArray(components)) return update;
  const visible = components.filter(change => change?.nativeId ? nativeIds.has(change.nativeId) : sourceIds.has(change?.code));
  return { ...update, sourceStates: JSON.stringify(Array.isArray(source) ? visible : { ...source, components: visible }) };
}
