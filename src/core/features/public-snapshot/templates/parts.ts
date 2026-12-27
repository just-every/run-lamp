import { noScriptSubscribeLink, subscribeHoneypot } from "../../subscribers/public-subscribe-markup";
import { emailSubscriptionsUnavailable, updatesPaused } from "../../subscribers/public-subscription-channels";
import { componentStateLabel } from "../../../shared/component-state-label";
import { maintenanceNoticeBody, maintenanceNoticeContent } from "../record-markup";
import { maintenanceTimeRange } from "../format";
import { importedMaintenanceUpdateLabel } from "../../../shared/imported-maintenance-update";
import { themeChrome } from "../theme-rendering";
import { openGraphBrand } from "../branding";
import { footerSignIn, publicSupportBlock } from "../public-footer";
import type { PublicSnapshotModel } from "../renderer";
import type { PublicIncident, PublicMaintenance } from "../record-markup";
import { mostSevereState, type ComponentState } from "../../../shared/domain";
import { renderUpdateHtml } from "../../../shared/update-links";
import { DAY, REPORTING_DAYS, dayKey, durationText, escapeHtml, pageZoneName, publicTime, timestampDetails } from "../format";
import { dayDetails, statuspageUptimeMarkup, uptimeMarkLabel, type Uptime } from "../uptime";
import { markAttributes } from "../mark-markup";
import type { MarkContext } from "../reliability-markup";
import { lampMark, lineIcon } from "./icons";
import { historyMinimumMs, isShortResolved } from "../history-minimum";

export type TemplateName = "calm" | "uptime" | "regions";
export type Component = PublicSnapshotModel["visibleComponents"][number];

/** What the renderer lends a template: the owner's extension slots and the footer's feed and badge links. */
export interface TemplateParts {
  slot(id: "status-page.header.after.v1" | "status-page.components.after.v1" | "status-page.footer.before.v1"): string;
  incidentSlot(incident: PublicIncident): string;
  footerResources: string;
  signIn: string;
  otherSubscriptions: string;
}

export function templateShell(template: TemplateName, model: PublicSnapshotModel, parts: TemplateParts, body: string) {
  const { settings, overall } = model;
  const title = /\bstatus\s*$/i.test(settings.pageName.trim()) ? settings.pageName : `${settings.pageName} status`;
  const website = model.websiteUrl ? new URL(model.websiteUrl) : null;
  const meta = `<p class="tpl-foot-meta">${website ? `<a href="${escapeHtml(website.href)}">${escapeHtml(website.hostname)}</a>` : ""}<span class="host" data-timezone-label data-timezone="${escapeHtml(settings.timezone)}" data-zone-name="${escapeHtml(pageZoneName(settings.timezone))}">Times shown in ${escapeHtml(pageZoneName(settings.timezone))}</span>${footerSignIn(model.theme.publicFooter?.showOperatorSignIn, parts.signIn)}</p>`;
  const credit = settings.footerCreditEnabled ? `<p class="tpl-credit">${template === "calm" ? "" : lampMark()}<span>Powered by <span class="tpl-credit-name">Lamp</span></span></p>` : "";
  const footer = `<footer class="tpl-foot" data-lamp-footer><div class="wrap">${themeChrome(model.theme, "footer")}${parts.slot("status-page.footer.before.v1")}${publicSupportBlock(model.theme.publicFooter)}<div class="tpl-foot-row">${credit}${meta}</div>${parts.footerResources}</div></footer>`;
  const otherSubscriptions = parts.otherSubscriptions ? `<div class="wrap">${parts.otherSubscriptions}</div>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${model.theme.hideFromSearch ? '<meta name="robots" content="noindex">' : ""}<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="description" content="${escapeHtml(settings.tagline)}">${openGraphBrand(settings.pageName, overall, model.origin, model.shareImage)}<title>${escapeHtml(title)}</title><link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/template.css"></head><body class="lamp-public" data-template="${template}"><main class="tpl tpl-${template}">${themeChrome(model.theme, "header")}${body}${otherSubscriptions}${footer}</main><script src="/assets/template.js" defer></script></body></html>`;
}

export function brand(model: PublicSnapshotModel) {
  return `<a class="tpl-brand" href="/"><img class="${model.settings.logoKey ? "tpl-logo" : "tpl-mark"}" src="${model.settings.logoKey ? "/assets/logo" : "/assets/mark.svg"}" alt=""><span>${escapeHtml(model.settings.pageName)}</span></a>`;
}

export function tagline(model: PublicSnapshotModel) {
  return model.settings.tagline.trim() ? `<p class="tpl-tagline">${escapeHtml(model.settings.tagline)}</p>` : "";
}

/** The subscribe form of SUB-001: a plain POST that works without script. Components are chosen later, on the
 *  management page every confirmation links to (SUB-004). */
export function subscribeForm(model: PublicSnapshotModel, id: string, className = "", placeholder = "Your email address") {
  if (model.prelaunch) return "";
  if (model.subscriptionChannels.paused) return `<p>${updatesPaused}</p>`;
  if (!model.subscriptionChannels.email) return emailSubscriptionsUnavailable;
  return `<form class="tpl-subscribe${className ? ` ${className}` : ""}" method="post" action="/subscribe" data-subscribe-check><label class="sr-only" for="${id}">Email address</label><input id="${id}" name="email" type="email" autocomplete="email" required placeholder="${placeholder}"><button type="submit">Subscribe</button>${subscribeHoneypot}</form>${noScriptSubscribeLink("subscribe", "Subscribe by email")}`;
}

export function feedLinks(className = "", label = "Status feeds") {
  return `<nav class="tpl-feeds${className ? ` ${className}` : ""}" aria-label="${label}"><a href="/feed.rss">${lineIcon("rss")}RSS</a><a href="/feed.atom">${lineIcon("atom")}Atom</a></nav>`;
}

/** A timestamp in the page's zone with its zone name; the date is omitted on the day given. */
export function when(value: string, timezone: string, sameDayAs?: string) {
  const full = publicTime(value, timezone);
  const shown = sameDayAs && dayKey(Date.parse(value), timezone) === dayKey(Date.parse(sameDayAs), timezone) ? full.replace(/^[A-Z][a-z]{2} \d{1,2}, \d{4}, /, "") : full;
  return `<time datetime="${escapeHtml(value)}" data-local-time>${escapeHtml(shown)}</time>`;
}

export function toneOf(state: ComponentState) {
  return state === "Operational" ? "ok" : state === "Under maintenance" ? "maint" : state === "Major outage" ? "major" : state === "Partially unavailable" ? "partial" : "degraded";
}

function clean(text: string) {
  return text.trim().replace(/\s+/g, " ");
}

function sentence(text: string) {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

function newestOpenUpdate(model: PublicSnapshotModel) {
  return model.incidents.filter((incident) => incident.lifecycle !== "Resolved").flatMap((incident) => incident.updates.map((update) => ({ incident, update }))).sort((left, right) => right.update.publishedAt.localeCompare(left.update.publishedAt))[0];
}

function names(components: Component[]) {
  return components.length === 1 ? components[0]!.name : components.length === 2 ? `${components[0]!.name} and ${components[1]!.name}` : `${components.length} services`;
}

/** One plain situational sentence: what customers notice and what still works, from the newest published update;
 *  otherwise what is in maintenance or affected right now; otherwise that everything works. */
export function situation(model: PublicSnapshotModel) {
  const open = model.incidents.filter((incident) => incident.lifecycle !== "Resolved");
  const newest = newestOpenUpdate(model);
  if (newest) {
    const parts = [clean(newest.update.customerImpact), clean(newest.update.whatStillWorks)].filter(Boolean).map(sentence);
    const others = open.length - 1;
    return `${parts.join(" ") || sentence(newest.incident.title)}${others > 0 ? ` We are also working on ${others} other incident${others === 1 ? "" : "s"}.` : ""}`;
  }
  const maintenance = model.maintenance.filter((item) => item.state === "In progress");
  if (maintenance.length) return maintenance.length === 1 ? `Planned maintenance is in progress: ${sentence(clean(maintenance[0]!.title))}` : `${maintenance.length} planned maintenance windows are in progress.`;
  const affected = model.visibleComponents.filter((component) => component.state !== "Operational");
  if (!affected.length) return "Everything is working normally.";
  const worst = mostSevereState(affected.map((component) => component.state));
  const lead = affected.filter((component) => component.state === worst);
  const rest = affected.length - lead.length;
  const state = worst === "Under maintenance" ? "in maintenance" : componentStateLabel(worst).toLowerCase();
  return `${names(lead)} ${lead.length === 1 ? "is" : "are"} ${state}.${rest ? ` ${rest} other service${rest === 1 ? " is" : "s are"} affected.` : ""}${affected.length < model.visibleComponents.length ? " Everything else is working." : ""}`;
}

export function sentenceSize(text: string) {
  return text.length <= 80 ? "size-l" : text.length <= 150 ? "size-m" : "size-s";
}

/** The overall state as one labelled state (PAGE-004) and the instant the content was generated (PAGE-014). */
export function updatedLine(model: PublicSnapshotModel, className = "tpl-updated") {
  return `<p class="${className}"><span class="tpl-state tone-${toneOf(model.overall)}" data-live="overall">${escapeHtml(componentStateLabel(model.overall))}</span><span class="tpl-sep" aria-hidden="true">·</span><span data-generated-at data-live="generation">Updated ${when(model.generatedAt, model.settings.timezone)}</span></p><div data-live="generation-details">${timestampDetails(model.settings.timezone, ["Updated", model.generatedAt])}</div>`;
}

export function uptimeCaption(uptime: Uptime) {
  const days = Math.min(REPORTING_DAYS, uptime.marks.length);
  if (uptime.percentage === null || uptime.coverageDays >= days) return `${days}-day uptime`;
  return uptime.coverageDays >= 1 ? `Uptime, ${uptime.coverageDays} day${uptime.coverageDays === 1 ? "" : "s"}` : "Uptime today";
}

export function uptimeValue(uptime: Uptime) {
  return uptime.percentage ?? "No data";
}

export function dayClass(mark: Uptime["marks"][number]) {
  if (mark.downtimeMinutes === null) return "none";
  if (mark.downtimeMinutes === 0) return "ok";
  return mark.worstDowntimeState === "Major outage" ? "major" : mark.worstDowntimeState === "Partially unavailable" ? "partial" : "degraded";
}

/** The reporting window's daily record (PAGE-001), oldest day first. */
export function recordDays(component: Component) {
  return component.uptime.marks.slice(-Math.min(REPORTING_DAYS, component.uptime.marks.length));
}

/** The heatmap and the compact bars use the same day details. Its larger phone copy is a touch target,
 * with the labelled record and keyboard navigation already in the heatmap. */
export function dayBar(component: Component, className: "calm-bar" | "rg-bar" | "hm-cells" | "up-bar", context: MarkContext) {
  const heatmap = className === "hm-cells";
  const copy = className === "up-bar";
  const tag = heatmap || copy ? "ol" : "div";
  if (component.hideUptime && !heatmap) return "";
  const days = component.hideUptime ? [] : recordDays(component);
  const items = days.map((mark, index) => {
    const { notices, recorded } = dayDetails(mark, component.id, context);
    const tone = dayClass(mark);
    const ordinary = tone === "ok" && !notices.length;
    const classes = `${heatmap ? "cell" : "day"} ${tone}${heatmap && notices.length ? " inc" : ""}`;
    const position = copy ? "copy" : index === days.length - 1 ? "newest" : "earlier";
    const attributes = markAttributes(uptimeMarkLabel(mark, notices.length > 0), { notices, hasLoss: Boolean(mark.downtimeMinutes), recorded },
      context.timezone, context.now, position);
    if (tag === "div") {
      const classAttribute = ordinary ? "class=day" : `class="${classes}"`;
      return `<span role="listitem" ${classAttribute}${attributes}></span>`;
    }
    // Native list items have an implicit role and end tag. Uptime draws every day twice,
    // so its lists supply the ordinary colour and only exceptions need a class.
    const classAttribute = ordinary ? "" : ` class="${classes}"`;
    return `<li${classAttribute}${attributes}>`;
  }).join("");
  const label = copy ? 'aria-hidden="true"' : `role="list" aria-label="${Math.min(REPORTING_DAYS, component.uptime.marks.length)}-day uptime record for ${escapeHtml(component.name)}"`;
  return `<${tag} class="${className}" ${label} data-mark-bar="${escapeHtml(component.name)}">${items}</${tag}>`;
}

export function componentNote(component: Component) {
  return `${statuspageUptimeMarkup(component.statuspageUptime)}${component.note ? `<p class="tpl-note">${escapeHtml(component.note)}</p>` : ""}${component.description ? `<details class="tpl-about"><summary>About ${escapeHtml(component.name)}</summary><p>${escapeHtml(component.description)}</p></details>` : ""}`;
}

/** What the history of a template lists: everything PAGE-001 requires, then the latest resolved incidents at or over the page's History minimum. */
export function records(model: PublicSnapshotModel) {
  const now = Date.parse(model.generatedAt);
  const minimum = historyMinimumMs(model.settings);
  const open = model.incidents.filter((incident) => incident.lifecycle !== "Resolved").sort((left, right) => (right.updates[0]?.publishedAt ?? right.openedAt).localeCompare(left.updates[0]?.publishedAt ?? left.openedAt));
  const active = model.maintenance.filter((item) => item.state === "In progress").sort((left, right) => left.startsAt.localeCompare(right.startsAt));
  const upcoming = model.maintenance.filter((item) => item.state === "Scheduled" && Date.parse(item.startsAt) <= now + 14 * DAY).sort((left, right) => left.startsAt.localeCompare(right.startsAt));
  const resolved = model.incidents.filter((incident) => incident.lifecycle === "Resolved" && incident.resolvedAt && Date.parse(incident.resolvedAt) >= now - model.theme.historyDays * DAY && !isShortResolved(incident, minimum)).sort((left, right) => (right.resolvedAt ?? "").localeCompare(left.resolvedAt ?? ""));
  return { bounded: model.bounded, historyDays: model.theme.historyDays, open, maintenance: [...active, ...upcoming], resolved: resolved.slice(0, 3), more: Math.max(0, resolved.length - 3) };
}

export function quietLine(history: ReturnType<typeof records>, className: string) {
  const text = history.bounded ? "Recent incidents are shown here." : history.more
    ? `${history.more} more incident${history.more === 1 ? "" : "s"} in the last ${history.historyDays} days.`
    : history.resolved.length || history.open.length ? `No other incidents in the last ${history.historyDays} days.` : `No incidents in the last ${history.historyDays} days.`;
  return `<p class="${className}">${text} <a href="/history">Full history</a></p>`;
}

export function incidentLink(incident: PublicIncident) {
  return `<a href="/incidents/${encodeURIComponent(incident.reference)}">${escapeHtml(incident.title)}</a>`;
}

/** What an update tells customers: the impact and what still works, then any detail. */
export function updateText(update: PublicIncident["updates"][number]) {
  const said = [update.customerImpact, update.whatStillWorks].map(clean).filter(Boolean).map(sentence).join(" ");
  return `${said ? `<p class="tpl-said">${renderUpdateHtml(said)}</p>` : ""}${clean(update.details) ? `<p class="tpl-detail">${renderUpdateHtml(clean(update.details))}</p>` : ""}`;
}

export function earlierText(update: PublicIncident["updates"][number]) {
  const said = clean(update.customerImpact) || clean(update.details);
  return said ? `<p class="tpl-said">${renderUpdateHtml(sentence(said))}</p>` : "";
}

export function resolvedSpan(incident: PublicIncident, timezone: string) {
  if (!incident.resolvedAt) return "";
  return `${when(incident.openedAt, timezone)} – ${when(incident.resolvedAt, timezone, incident.openedAt)} (${durationText(incident.openedAt, incident.resolvedAt)})`;
}

/** A maintenance window's times in the markup the public routes use to flag an overrun as it happens. */
export function maintenanceWindow(item: PublicMaintenance, timezone: string) {
  return `<p class="maintenance-window" data-maintenance-state="${escapeHtml(item.state)}" data-maintenance-ends-at="${escapeHtml(item.endsAt)}">${item.state === "Scheduled" ? "Planned" : "In progress"} · ${maintenanceTimeRange(item.startsAt, item.endsAt, timezone)}</p>`;
}

export function maintenanceNotices(item: PublicMaintenance, timezone: string) {
  const latest = item.notices.find(notice => ["scheduled", "rescheduled", "started"].includes(notice.kind));
  // These layouts show a short list. Keep the same revision labels and estimates as the full record.
  const render = (notice: PublicMaintenance["notices"][number]) => {
    if (notice.kind === "scheduled") return maintenanceNoticeBody(notice, item);
    const index = item.notices.indexOf(notice);
    const previousBody = index < 0 ? undefined : item.notices[index + 1]?.body;
    const { label, html } = maintenanceNoticeContent({ ...notice, previousBody }, timezone, item);
    return `<p class="tpl-meta">${escapeHtml(label.charAt(0).toUpperCase() + label.slice(1))} · ${when(notice.publishedAt, timezone)}</p>${html}`;
  };
  const earlier = [
    ...item.notices.filter(notice => notice.id !== latest?.id && !["scheduled", "reminder", "started"].includes(notice.kind.toLowerCase())),
    ...(item.importedUpdates ?? []).map(update => ({ ...update, kind: importedMaintenanceUpdateLabel(update) })),
  ].sort((left, right) => right.publishedAt.localeCompare(left.publishedAt)).slice(0, 3);
  return { current: latest ? render(latest) : "", earlier: earlier.map(notice => `<li>${render(notice)}</li>`).join("") };
}
