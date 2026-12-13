import type { PublicSnapshotSource } from "./repository";
import type { PublicIncident } from "./record-markup";

/** Project the immutable update into public fields before any surface renders it. */
export function publicUpdate(source: Pick<PublicSnapshotSource, "incidentComponents" | "protectedPage"> & { components: { id: string }[] }, update: PublicSnapshotSource["updates"][number], visibleComponentIds: ReadonlySet<string>): PublicIncident["updates"][number] {
  const attachments = source.incidentComponents.filter(row => row.incidentId === update.incidentId);
  const componentChanges = (update.componentChanges ?? []).filter(change => (source.protectedPage || !change.internal) && attachments.some(row =>
    row.componentId ? row.componentId === change.componentId && visibleComponentIds.has(row.componentId) :
      row.componentName === change.name && (!change.componentId || !source.components.some(component => component.id === change.componentId))));
  // Statuspage has no authored audience field. Its generated list of names is
  // valid only on pages that can display the entire imported component scope.
  const affectedAudience = update.importedAudienceComponentIds === null || update.importedAudienceComponentIds?.some(id => !visibleComponentIds.has(id))
    ? "Affected customers" : update.affectedAudience;
  return {
    id: update.id, correctsUpdateId: update.correctsUpdateId, lifecycle: update.lifecycle, affectedAudience,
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
