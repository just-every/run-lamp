import { importedMaintenanceUpdateLabel } from "../../shared/imported-maintenance-update";
import { ARCHIVE_PAGE_SIZE, encodeArchiveCursor, type ArchivePage } from "./archive";
import type { PublicIncident, PublicMaintenance } from "./record-markup";
import { noticeMarkup, recordHead, updateMarkup } from "./record-markup";
import { DAY, durationText, escapeHtml, timestamp } from "./format";
import { historyMinimumMs, isShortResolved } from "./history-minimum";

interface HistoryModel {
  bounded?: boolean;
  archive?: ArchivePage;
  incidents: PublicIncident[];
  maintenance: PublicMaintenance[];
  generatedAt: string;
  settings: { timezone: string; historyMinIncidentMinutes?: number | null };
}

/** `short`: a resolved incident under the page's History minimum. It is not listed, but it still moves the paging cursor. */
interface HistoryRecord { id: string; kind: "incident" | "maintenance"; timestamp: string; short: boolean; html: () => string }

function historyRecords(model: HistoryModel): HistoryRecord[] {
  const timezone = model.settings.timezone;
  const minimum = historyMinimumMs(model.settings);
  return [
    ...model.incidents.filter(incident => incident.lifecycle === "Resolved" && incident.resolvedAt).map(incident => ({
      id: incident.id, kind: "incident" as const, timestamp: incident.resolvedAt!, short: isShortResolved(incident, minimum),
      html: () => `<article class="history-item" data-incident-impact="${incident.effectiveImpact}">${recordHead("Incident", `<a href="/incidents/${encodeURIComponent(incident.reference)}">${escapeHtml(incident.title)}</a>`, "h3", incident.lifecycle)}<p class="incident-meta">Opened ${timestamp(incident.openedAt, timezone)} · Resolved ${timestamp(incident.resolvedAt!, timezone)} · lasted ${escapeHtml(durationText(incident.openedAt, incident.resolvedAt!))}${incident.components.length ? ` · affected ${escapeHtml(incident.components.join(", "))}` : ""}</p><div class="updates">${incident.updates.map(update => updateMarkup(incident, update, timezone)).join("")}</div></article>`,
    })),
    ...model.maintenance.filter(item => item.state === "Completed" || item.state === "Cancelled").map(item => ({
      id: item.id, kind: "maintenance" as const, timestamp: item.completedAt ?? item.endsAt, short: false,
      html: () => `<article class="history-item">${recordHead("Maintenance", `<a href="/maintenance/${encodeURIComponent(item.reference)}">${escapeHtml(item.title)}</a>`, "h3", item.state)}<p class="incident-meta">${timestamp(item.startsAt, timezone)} – ${timestamp(item.endsAt, timezone)} · lasted ${escapeHtml(durationText(item.startsAt, item.endsAt))}${item.components.length ? ` · affected ${escapeHtml(item.components.join(", "))}` : ""}</p><div class="updates">${[...item.notices, ...(item.importedUpdates ?? []).map(update => ({ ...update, kind: importedMaintenanceUpdateLabel(update) }))].sort((left, right) => right.publishedAt.localeCompare(left.publishedAt)).map(notice => noticeMarkup(notice, timezone, item)).join("")}</div></article>`,
    })),
  ].sort((left, right) => right.timestamp.localeCompare(left.timestamp) || right.id.localeCompare(left.id) || right.kind.localeCompare(left.kind));
}

function monthKey(value: string, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, year: "numeric", month: "2-digit" }).formatToParts(new Date(value));
  return `${parts.find(part => part.type === "year")!.value}-${parts.find(part => part.type === "month")!.value}`;
}

export function monthLabel(key: string) {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "long", year: "numeric" }).format(new Date(`${key}-15T12:00:00Z`));
}

/** Newest first, skipping empty calendar months. Month boundaries use the page timezone. */
export function historyMonths(model: HistoryModel) {
  return [...new Set(historyRecords(model).filter(record => !record.short).map(record => monthKey(record.timestamp, model.settings.timezone)))].sort().reverse();
}

export function renderHistoryContent(model: HistoryModel, selectedMonth?: string) {
  const read = historyRecords(model);
  const records = read.filter(record => !record.short);
  const cutoff = Date.parse(model.generatedAt) - 365 * DAY;
  const months = [...new Set(records.map(record => monthKey(record.timestamp, model.settings.timezone)))].sort().reverse();
  const inPage = (record: HistoryRecord) => selectedMonth ? monthKey(record.timestamp, model.settings.timezone) === selectedMonth : model.archive ? true : Date.parse(record.timestamp) >= cutoff;
  const candidates = records.filter(inPage);
  const shown = candidates.slice(0, ARCHIVE_PAGE_SIZE);
  // A page whose records were all short continues after the last one it read, so no longer record is skipped.
  const last = shown.at(-1) ?? read.filter(inPage).at(-1);
  const more = model.archive ? model.archive.nextCursor : candidates.length > ARCHIVE_PAGE_SIZE || (model.bounded && read.length >= ARCHIVE_PAGE_SIZE)
    ? encodeArchiveCursor(last ? { at: last.timestamp, id: last.id, kind: last.kind } : { at: new Date(cutoff).toISOString(), id: "zzzz", kind: "incident" }) : null;
  const base = selectedMonth ? `/history/${selectedMonth}` : "/history";
  const paging = `<nav class="not-found-links" aria-label="History pages"><span>Up to ${ARCHIVE_PAGE_SIZE} records per page.</span>${model.archive?.cursor ? '<a class="text-link" href="/history">Latest history</a>' : ""}${more ? `<a class="text-link" rel="next" href="${base}?cursor=${encodeURIComponent(more)}">Older history</a>` : ""}</nav>`;
  const groups = new Map<string, string[]>();
  for (const record of shown) {
    const key = monthKey(record.timestamp, model.settings.timezone);
    groups.set(key, [...(groups.get(key) ?? []), record.html()]);
  }
  const index = selectedMonth ? months.indexOf(selectedMonth) : -1;
  const previous = model.archive ? model.archive.previousMonth : index >= 0 ? months[index + 1] : undefined;
  const next = model.archive ? model.archive.nextMonth : index > 0 ? months[index - 1] : undefined;
  const navigation = selectedMonth ? `<nav class="not-found-links" aria-label="History months">${previous ? `<a class="text-link" rel="prev" href="/history/${previous}">Previous month: ${escapeHtml(monthLabel(previous))}</a>` : ""}<a class="text-link" href="/history">Last 12 months</a>${next ? `<a class="text-link" rel="next" href="/history/${next}">Next month: ${escapeHtml(monthLabel(next))}</a>` : ""}</nav>` : "";
  const older = [...new Set(records.filter(record => Date.parse(record.timestamp) < cutoff).map(record => monthKey(record.timestamp, model.settings.timezone)))].sort().reverse();
  const archive = !selectedMonth && older.length ? `<section class="history-month"><h2>Earlier history</h2><ul>${older.map(month => `<li><a class="text-link" href="/history/${month}">${escapeHtml(monthLabel(month))}</a></li>`).join("")}</ul></section>` : "";
  const introduction = selectedMonth ? `Past incidents and maintenance in ${monthLabel(selectedMonth)}.` : "Past incidents and maintenance (12 months).";
  return `<section class="history"><header class="history-intro"><h1>${selectedMonth ? escapeHtml(monthLabel(selectedMonth)) : "History"}</h1><p>${escapeHtml(introduction)}</p></header>${navigation}${[...groups].map(([month, entries]) => `<section class="history-month"><h2>${escapeHtml(monthLabel(month))}</h2>${entries.join("")}</section>`).join("") || '<p class="empty-state">No past incidents or maintenance in the last 12 months.</p>'}${archive}${navigation}${paging}</section>`;
}
