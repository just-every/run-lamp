const maintenanceStates: Record<string, string> = {
  scheduled: "Scheduled", in_progress: "In progress", verifying: "Verifying",
  completed: "Completed", cancelled: "Cancelled",
};

/** Legacy imports retained only component states. Those cannot establish a
 * message's authored lifecycle; neither can a window's present-day state. */
export function importedMaintenanceUpdateLabel(update: { sourceStates?: string }): string {
  if (!update.sourceStates) return "Imported update";
  const source: unknown = JSON.parse(update.sourceStates);
  if (!source || typeof source !== "object" || Array.isArray(source)) return "Imported update";
  const status = (source as { status?: unknown }).status;
  return typeof status === "string" && Object.hasOwn(maintenanceStates, status) ? maintenanceStates[status] : "Imported update";
}

/** New Statuspage captures retain the capture clocks and source component IDs.
 * Legacy entries may contain just an array or a lifecycle and component list. */
export function importedMaintenanceUpdateFacts(update: { sourceStates?: string; publishedAt: string }) {
  const value = update.sourceStates ? JSON.parse(update.sourceStates) : null;
  const components: Array<{ code: string; name?: string; old_status?: string; new_status: string; nativeId?: string }> =
    Array.isArray(value?.components) ? value.components : [];
  return {
    components,
    bodyWasNull: value?.bodyWasNull === true,
    hasSourceClocks: typeof value?.createdAt === "string" && value.updatedAt !== undefined,
    displayAt: value?.displayAt === undefined ? update.publishedAt : value.displayAt,
    createdAt: value?.createdAt ?? update.publishedAt,
    updatedAt: value?.updatedAt === undefined ? update.publishedAt : value.updatedAt,
  };
}

export function importedMaintenanceChangeLines(update: { sourceStates?: string; publishedAt: string }, visibleNames?: readonly string[]): string[] {
  return importedMaintenanceUpdateFacts(update).components.flatMap(change => {
    if (!change.name || (visibleNames && !visibleNames.includes(change.name))) return [];
    const before = change.old_status ? change.old_status.replaceAll("_", " ") + " → " : "";
    return [`${change.name}: ${before}${change.new_status.replaceAll("_", " ")}`];
  });
}
