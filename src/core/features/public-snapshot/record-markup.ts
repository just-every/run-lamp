import { maintenanceNoticeLabel, noticeWording, recordedWork, type AnnouncedWindow } from "../maintenance/window-history";
import { importedMaintenanceUpdateLabel, importedMaintenanceChangeLines } from "../../shared/imported-maintenance-update";
import type { PublishedIncidentComponentChange } from "../../shared/incident-component-changes";
import type { IncidentLifecycle } from "../../shared/domain";
import { type IncidentImpact } from "../../shared/incident-impact";
import { renderUpdateHtml } from "../../shared/update-links";

import { renderedUpdate } from "./feed-widget";
import { MINUTE, durationText, escapeHtml, maintenanceTimeRange, publicTime, stateClass, timestamp } from "./format";

/** The public record's shared pieces: state chips, incident and maintenance entries and their updates, used by the
 *  current page, history and each incident's permanent page alike. */
export interface PublicIncident {
  id: string;
  reference: string;
  title: string;
  lifecycle: IncidentLifecycle;
  derivedImpact: IncidentImpact;
  impactOverride: IncidentImpact | null;
  effectiveImpact: IncidentImpact;
  openedAt: string;
  resolvedAt: string | null;
  components: string[];
  updates: Array<{ componentChanges?: PublishedIncidentComponentChange[]; id: string; correctsUpdateId?: string | null; lifecycle: string; affectedAudience: string; customerImpact: string; whatStillWorks: string; details: string; nextUpdateAt: string | null; publishedAt: string }>;
  report: { summary: string; timeline: string; cause: string; remediation: string; publishedAt: string } | null;
}

export interface PublicMaintenance {
  id: string;
  reference: string;
  title: string;
  state: string;
  startsAt: string;
  endsAt: string;
  completedAt: string | null;
  components: string[];
  importedUpdates?: Array<{ id: string; body: string; publishedAt: string; sourceStates?: string }>;
  notices: Array<{ id: string; kind: string; body: string; publishedAt: string }>;
  announcedWindows?: Record<string, AnnouncedWindow>;
}

export type TitleHeading = "h1" | "h3" | "h4";

/** A quiet pill with a coloured dot, as the operator app draws states. */
export function statePill(state: string, className = "", label = state) {
  return `<span class="${className ? `${className} ` : ""}state-pill state-${stateClass(state)}"><strong>${escapeHtml(label)}</strong></span>`;
}

export function recordHead(kicker: string, title: string, heading: TitleHeading, state: string | null) {
  return `<header class="record-head"><div class="record-title"><p class="section-kicker">${escapeHtml(kicker)}</p><${heading}>${title}</${heading}></div>${state ? statePill(state, "lifecycle-pill") : ""}</header>`;
}

/** Correction attribution always names the immutable original, even when a summary omits that update. */
export function correctionMarkup(incident: PublicIncident, update: PublicIncident["updates"][number], timezone: string) {
  const original = incident.updates.find(row => row.id === update.correctsUpdateId);
  const correction = incident.updates.find(row => row.correctsUpdateId === update.id);
  const corrected = correction ? `<p class="update-correction" data-corrected-by-update-id="${escapeHtml(correction.id)}">Corrected · <a href="/incidents/${encodeURIComponent(incident.reference)}#update-${encodeURIComponent(correction.id)}">Read corrected update</a></p>` : "";
  if (!original) return corrected;
  const href = `/incidents/${encodeURIComponent(incident.reference)}#update-${encodeURIComponent(original.id)}`;
  return corrected + `<p class="update-correction" data-corrects-update-id="${escapeHtml(original.id)}"><strong>Correction</strong> · Corrects <a href="${href}">${escapeHtml(original.lifecycle)} · ${timestamp(original.publishedAt, timezone)}</a></p>`;
}

export function updateMarkup(incident: PublicIncident, update: PublicIncident["updates"][number], timezone: string) {
  const rendered = renderedUpdate(incident, update, timezone);
  const fields = rendered.public.fields.map((field) => `<div><dt>${escapeHtml(field.label)}</dt><dd>${field.instant ? timestamp(field.instant, timezone) : renderUpdateHtml(field.value)}</dd></div>`).join("");
  const isResolutionTime = incident.lifecycle === "Resolved" && update.lifecycle === "Resolved" && update.publishedAt === incident.resolvedAt;
  const published = isResolutionTime ? `Resolved at ${timestamp(update.publishedAt, timezone)}` : timestamp(update.publishedAt, timezone);
  return `<article class="update" id="update-${escapeHtml(update.id)}" data-update-id="${escapeHtml(update.id)}"><div class="update-head"><strong>${escapeHtml(rendered.public.lifecycle)}</strong><span>${published}</span></div>${correctionMarkup(incident, update, timezone)}<dl>${fields}</dl></article>`;
}

export function incidentMarkup(incident: PublicIncident, timezone: string, maximumUpdates?: number, label = "Incident", heading: TitleHeading = "h3") {
  const updates = maximumUpdates === undefined ? incident.updates : incident.updates.slice(0, maximumUpdates);
  const more = maximumUpdates !== undefined ? `<a class="text-link" href="/incidents/${encodeURIComponent(incident.reference)}">${incident.updates.length > updates.length ? `View all ${incident.updates.length} updates` : "View incident"}</a>` : "";
  return `<article class="incident" data-incident-impact="${incident.effectiveImpact}">${recordHead(label, escapeHtml(incident.title), heading, heading === "h1" ? null : incident.lifecycle)}${incident.components.length ? `<p class="incident-meta">Affecting ${escapeHtml(incident.components.join(", "))}</p>` : ""}<div class="updates">${updates.map((update) => updateMarkup(incident, update, timezone)).join("")}</div>${more}</article>`;
}

/** A recently resolved incident on the current page: what it was, when it ended and what customers were told last. */
export function resolvedMarkup(incident: PublicIncident, timezone: string) {
  const title = `<a href="/incidents/${encodeURIComponent(incident.reference)}">${escapeHtml(incident.title)}</a>`;
  const impact = incident.updates[0]?.customerImpact.trim();
  const meta = [
    incident.resolvedAt ? `Resolved ${timestamp(incident.resolvedAt, timezone)} · lasted ${escapeHtml(durationText(incident.openedAt, incident.resolvedAt))}` : "",
    incident.components.length ? `Affected ${escapeHtml(incident.components.join(", "))}` : "",
  ].filter(Boolean).join(" · ");
  return `<article class="incident resolved-incident" data-incident-impact="${incident.effectiveImpact}">${recordHead("Resolved incident", title, "h4", incident.lifecycle)}<p class="incident-meta">${meta}</p>${impact ? `<p class="resolved-summary">${renderUpdateHtml(impact)}</p>` : ""}${incident.updates[0] ? correctionMarkup(incident, incident.updates[0], timezone) : ""}</article>`;
}

type MaintenanceNotice = PublicMaintenance["notices"][number] & { previousBody?: string };
type MaintenanceHeading = Pick<PublicMaintenance, "reference" | "title" | "announcedWindows">;

export function maintenanceNoticeBody(notice: MaintenanceNotice, item: MaintenanceHeading) {
  const { heading, fields } = noticeWording(notice, item, notice.previousBody);
  const title = heading ? `<p>${heading.label} <strong>${escapeHtml(heading.title)}</strong></p>` : "";
  return title + fields.map(field => {
    const value = renderUpdateHtml(field.value);
    if (!field.label) return `<p>${value}</p>`;
    const wording = notice.kind === "completed" ? `<q>${value}</q>` : value;
    return `<dl><div><dt>${escapeHtml(field.label)}</dt><dd>${wording}</dd></div></dl>`;
  }).join("");
}

/** Each announcement keeps its own plan even after another change to the same maintenance. */
export function maintenanceNoticeWindow(notice: MaintenanceNotice, timezone: string, item: MaintenanceHeading, time = publicTime) {
  const plan = item.announcedWindows?.[notice.id];
  const label = maintenanceNoticeLabel(notice.kind, plan);
  if (!plan) return { label, window: label === "scheduled" || label === "rescheduled" ? "Window at announcement unavailable" : "" };
  const duration = escapeHtml(durationText(plan.startsAt, plan.endsAt));
  const window = label === "extended" && plan.previousEndsAt
    ? `Previous end ${time(plan.previousEndsAt, timezone)} · New end ${time(plan.endsAt, timezone)} (${duration} planned)`
    : `Announced window ${time(plan.startsAt, timezone)} – ${time(plan.endsAt, timezone)} (${duration} planned)`;
  return { label, window };
}

export function maintenanceNoticeContent(notice: MaintenanceNotice, timezone: string, item: MaintenanceHeading) {
  const { label, window } = maintenanceNoticeWindow(notice, timezone, item, timestamp);
  const html = (window ? `<p>${window}</p>` : "") + maintenanceNoticeBody(notice, item);
  return { label, html };
}

function noticeMarkup(notice: MaintenanceNotice & { changes?: string[] }, timezone: string, item: MaintenanceHeading) {
  const { label, html } = maintenanceNoticeContent(notice, timezone, item);
  const changes = (notice.changes ?? []).map(line => `<p>${escapeHtml(line)}</p>`).join("");
  return `<article class="update maintenance-notice"><div class="update-head"><strong>${escapeHtml(label)}</strong><span>${timestamp(notice.publishedAt, timezone)}</span></div>${html}${changes}</article>`;
}

export function maintenanceTimeline(item: PublicMaintenance, timezone: string, surface: "record" | "history") {
  const native = item.notices.map((notice, index) => ({ ...notice, previousBody: item.notices[index + 1]?.body }));
  const imported = (item.importedUpdates ?? []).map(update => ({
    ...update, kind: importedMaintenanceUpdateLabel(update), changes: surface === "record" ? importedMaintenanceChangeLines(update) : undefined,
  }));
  return [...native, ...imported].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
    .map(notice => noticeMarkup(notice, timezone, item)).join("");
}

function recordedWorkMarkup(item: PublicMaintenance, timezone: string) {
  if (item.state !== "Completed") return "";
  const { startedAt, completedAt, unconfirmed } = recordedWork(item);
  if (!completedAt) return `<p class="incident-meta">Completion time ${unconfirmed ? "unconfirmed" : "unavailable"}</p>`;
  if (!startedAt) return `<p class="incident-meta">Recorded completion ${timestamp(completedAt, timezone)}</p>`;
  return `<p class="incident-meta">Recorded work ${timestamp(startedAt, timezone)} – ${timestamp(completedAt, timezone)} · ${escapeHtml(durationText(startedAt, completedAt))}</p>`;
}

export function maintenanceMarkup(item: PublicMaintenance, timezone: string, generatedAt: string, permalink = false) {
  const overrun = item.state === "In progress" && new Date(item.endsAt).getTime() + 15 * MINUTE <= new Date(generatedAt).getTime();
  const notices = maintenanceTimeline(item, timezone, "record");
  const title = permalink ? escapeHtml(item.title) : `<a href="/maintenance/${encodeURIComponent(item.reference)}">${escapeHtml(item.title)}</a>`;
  const head = recordHead(item.state === "Scheduled" ? "Planned maintenance" : "Maintenance", title, permalink ? "h1" : "h4", item.state);
  const window = `<p class="maintenance-window" data-maintenance-state="${escapeHtml(item.state)}" data-maintenance-ends-at="${escapeHtml(item.endsAt)}">${item.state === "Completed" ? "Scheduled window " : ""}${maintenanceTimeRange(item.startsAt, item.endsAt, timezone)}${overrun ? ` <span class="overrun">Running longer than planned</span>` : ""}</p>`;
  const components = item.components.length ? `<p class="incident-meta">${item.state === "Completed" ? "Affected" : "Affects"} ${escapeHtml(item.components.join(", "))}</p>` : "";
  return `<article class="maintenance">${head}${window}${recordedWorkMarkup(item, timezone)}${components}${notices ? `<div class="updates">${notices}</div>` : ""}</article>`;
}
