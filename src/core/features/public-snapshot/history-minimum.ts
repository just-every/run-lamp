/**
 * Settings › Look "Shortest incident in History (minutes)" (page_settings.history_min_incident_minutes). Resolved
 * incidents shorter than it leave the History pages, the front page's recently resolved list and the bars' details.
 * The figures, bar colours, permalinks, feeds, the public API and notifications still carry every incident, and an
 * open incident always shows. Length is opened → resolved, the span the figures and the "lasted" line use. 0 is off.
 */
export function historyMinimumMs(settings: { historyMinIncidentMinutes?: number | null }) {
  const minutes = settings.historyMinIncidentMinutes ?? 0;
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) throw new Error("History minimum incident length is invalid.");
  return minutes * 60_000;
}

/** A resolved incident shorter than the minimum; never an open one. */
export function isShortResolved(incident: { openedAt: string; resolvedAt: string | null }, minimumMs: number) {
  return minimumMs > 0 && incident.resolvedAt !== null && Date.parse(incident.resolvedAt) - Date.parse(incident.openedAt) < minimumMs;
}

/** The same test as SQL over incidents aliased `i`, for the archive's History seeks. Rounded to the millisecond. */
export function longEnoughSql(minimumMs: number) {
  return minimumMs > 0 ? ` AND CAST(round((julianday(i.resolved_at)-julianday(i.opened_at))*86400000) AS INTEGER)>=${minimumMs}` : "";
}
