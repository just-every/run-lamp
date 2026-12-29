import { projectNoticeWindows } from "../maintenance/window-history";
import type { UptimeFigures } from "../statuspage-import/component-uptime";
import { statusPagePrefix } from "../page-settings/page-selection";
import { componentStateLabel } from "../../shared/component-state-label";
import { themeSchema } from "../../shared/page-theme";
import { themeChrome } from "./theme-rendering";
import { publicMetricsSection } from "../metrics/public-chart";
import { renderMaintenanceCalendar } from "./maintenance-calendar";
import { subscriptionMarkup } from "./subscription-markup";
import { PRELAUNCH_ROBOTS_KEY, PRELAUNCH_ROBOTS_TXT } from "../prelaunch/policy";
import { incidentFollowMarkup } from "../subscribers/incident-follow-markup";
import { publicBrand, publicMasthead } from "./page-chrome";
import { effectiveTemplate, renderTemplatePage, templateArtifacts } from "./templates/index";
import { publicMaintenanceUpdate, publicUpdate } from "./public-update";
import { incidentImpact } from "../../shared/incident-impact";
import { reportMarkup } from "./report-markup";
import { historyMonths, renderHistoryContent } from "./history";
import { historyMinimumMs, isShortResolved } from "./history-minimum";
import { isPublicComponentShown } from "./component-visibility";
import { renderImportAliases } from "./import-aliases";
import { mostSevereState, type ComponentState } from "../../shared/domain";
import type { LampServerSlots } from "../../api/extensions";
import { publicComponentOrder } from "../../shared/component-order";

import type { PublicSnapshotSource } from "./repository";
import { publicPageScript } from "./assets";
import { publicStyles } from "./public-styles";
import { publicIcon } from "./icons";
import type { StoredThemeAssets } from "../page-settings/theme-assets";
import { defaultPublicSnapshotPolicies, type PublicSnapshotPolicies } from "./policies";
import { openGraphBrand, renderBrandSvg, sharePngBody } from "./branding";
import { footerSignIn, publicAccessibilityReportPath, publicSupportBlock } from "./public-footer";
import { statusPayload, updateSummary } from "./feed-widget";
import { renderWidget } from "./widget";
import { renderFeeds } from "./feeds";
import { renderBadges } from "./badges";
import { renderPublicApi } from "./public-api";
import { nativeIncidentArtifacts, nativeMaintenanceArtifacts } from "./native-api";
import { publicComponentResources } from "./component-address";
import { incidentMarkup, maintenanceMarkup, resolvedMarkup, statePill, type PublicIncident, type PublicMaintenance } from "./record-markup";
import { DAY, REPORTING_DAYS, durationText, escapeHtml, pageZoneName, publicTime, stateClass, timestamp } from "./format";
import { computeUptime, reportingDays, type Uptime } from "./uptime";
import { computeReliability } from "./reliability";
import type { MarkContext } from "./reliability-markup";
import { componentHealthMarkup } from "./components-markup";
import { monthLabel } from "./history";

export interface SnapshotArtifact {
  key: string;
  body: string;
  contentType: string;
  encoding?: "base64";
}

export interface RenderedSnapshot {
  generatedAt: string;
  artifacts: SnapshotArtifact[];
}

interface PublicComponent {
  id: string;
  name: string;
  description: string;
  region?: string | null;
  onlyShowIfDegraded?: boolean;
  uptimeStartDate?: string | null;
  statuspageUptime?: UptimeFigures[];
  groupDescription?: string;
  note: string;
  hideUptime?: boolean;
  groupId: string | null;
  groupName: string | null;
  groupOrder: number | null;
  displayOrder: number;
  pageOrder?: number | null;
  state: ComponentState;
  uptime: Uptime;
}

function toPublicModel(source: PublicSnapshotSource, generatedAt: string, policies: PublicSnapshotPolicies, includeUptime = true) {
  const theme = themeSchema.parse(JSON.parse(source.settings.theme ?? "{}"));
  const claims = new Map<string, ComponentState[]>();
  for (const claim of source.claims) claims.set(claim.componentId, [...(claims.get(claim.componentId) ?? []), claim.state]);
  const now = new Date(generatedAt).getTime();
  const windowStart = now - theme.historyDays * DAY;
  const uptimeWindow = theme.historyDays === REPORTING_DAYS ? undefined : { startsAt: windowStart, endsAt: now };
  const calendar = includeUptime ? reportingDays(windowStart, uptimeWindow ? now - 1 : now, source.settings.timezone) : undefined;
  const components: PublicComponent[] = publicComponentOrder(source.components).map(component => {
    const hideUptime = component.showcase === false || theme.hiddenUptimeComponentIds.includes(component.id);
    return {
      ...component,
      // COMP-006 fixes individual component derivation. The rollup policy is
      // deliberately only for the single overall page status.
      state: mostSevereState(claims.get(component.id) ?? []),
      hideUptime,
      statuspageUptime: hideUptime ? undefined : component.statuspageUptime,
      uptime: includeUptime && component.showcase !== false ? computeUptime(source, component.id, now, source.settings.timezone, policies, component.uptimeStartDate, uptimeWindow, calendar) : { percentage: null, trackingSince: null, coverageDays: 0, coverageMinutes: 0, marks: [] },
    };
  });
  if (theme.historyDays !== REPORTING_DAYS) for (const component of components) component.uptime.marks = component.uptime.marks.slice(-theme.historyDays);
  const visibleComponents = components.filter(isPublicComponentShown);
  // The page holds a record from its own set-up, or from its oldest incident or maintenance record when history moved
  // in from an earlier page: no figure or mark speaks for time before that.
  const recordStart = Math.min(Date.parse(source.settings.createdAt), source.oldestRecordAt ? Date.parse(source.oldestRecordAt) : Infinity);
  const reliability = includeUptime
    ? computeReliability(source.reliabilityHistory ?? {}, source.components.filter(component => component.showcase !== false), now, source.settings.timezone, policies, recordStart)
    : { components: new Map(), groups: new Map(), page: null };
  const marks: MarkContext = { timezone: source.settings.timezone, now, notices: source.reliabilityNotices ?? [] };
  const visibleNativeIds = new Set(visibleComponents.map(component => component.id));
  const attachedIncidentIds = new Set(source.incidentComponents.map(component => component.incidentId));
  const attachedMaintenanceIds = new Set(source.maintenanceComponents.map(component => component.maintenanceId));
  const byPublicOrder = new Map(components.map(({ id }, index) => [id, index]));
  const inComponentOrder = (left: { componentId: string | null }, right: { componentId: string | null }) =>
    (byPublicOrder.get(left.componentId ?? "") ?? components.length) - (byPublicOrder.get(right.componentId ?? "") ?? components.length);
  const attachedByIncident = new Map<string, string[]>();
  for (const component of source.incidentComponents.filter(component => !component.componentId || visibleNativeIds.has(component.componentId)).sort(inComponentOrder)) attachedByIncident.set(component.incidentId, [...(attachedByIncident.get(component.incidentId) ?? []), component.componentName]);
  const updatesByIncident = new Map<string, PublicIncident["updates"]>();
  for (const update of source.updates) updatesByIncident.set(update.incidentId, [...(updatesByIncident.get(update.incidentId) ?? []), publicUpdate(source, update, visibleNativeIds)]);
  const reportsByIncident = new Map(source.reports.map((report) => [report.incidentId, report]));
  const incidents: PublicIncident[] = source.incidents.map((incident) => ({
    ...incident,
    ...incidentImpact(source.incidentImpacts?.[incident.id], incident.impactOverride, source.incidentComponents.filter(component => component.incidentId === incident.id).map(component => component.state)),
    components: attachedByIncident.get(incident.id) ?? [],
    updates: updatesByIncident.get(incident.id) ?? [],
    report: reportsByIncident.get(incident.id) ?? null,
  })).filter((incident) => incident.updates.length > 0 && (source.protectedPage || incident.pageWide === 1 || attachedIncidentIds.has(incident.id)));
  const attachedByMaintenance = new Map<string, string[]>();
  for (const component of source.maintenanceComponents.filter(component => !component.componentId || visibleNativeIds.has(component.componentId)).sort(inComponentOrder)) attachedByMaintenance.set(component.maintenanceId, [...(attachedByMaintenance.get(component.maintenanceId) ?? []), component.componentName]);
  const noticesByMaintenance = new Map<string, PublicSnapshotSource["maintenanceNotices"]>();
  for (const notice of source.maintenanceNotices) noticesByMaintenance.set(notice.maintenanceId, [...(noticesByMaintenance.get(notice.maintenanceId) ?? []), notice]);
  const visibleSourceIds = new Set(visibleComponents.map(component => source.publicApiIds?.[component.id] ?? component.id));
  const maintenance = source.maintenance
    .map((item) => ({ ...item, components: attachedByMaintenance.get(item.id) ?? [], ...projectNoticeWindows(noticesByMaintenance.get(item.id) ?? []), importedUpdates: (source.importedMaintenanceUpdates ?? []).filter(update => update.maintenanceId === item.id).map(update => publicMaintenanceUpdate(update, visibleNativeIds, visibleSourceIds)) }))
    .filter((item) => source.protectedPage || attachedMaintenanceIds.has(item.id)) satisfies PublicMaintenance[];
  return { bounded: source.bounded, archive: source.archive, protectedPage: source.protectedPage, shareImage: source.shareImage, theme, prelaunch: source.prelaunch === true, subscriptionChannels: source.subscriptionChannels, incidentIncludeReport: source.incidentIncludeReport === true, metrics: source.metrics ?? [], websiteUrl: source.websiteUrl, origin: source.publicOrigin ?? `https://${source.settings.hostname}`, settings: source.settings, components, visibleComponents, reliability, marks, incidents, maintenance, oldestRecordAt: source.oldestRecordAt, generatedAt, policies, overall: policies.pageStatusRollup([...components.map((component) => component.state), ...(source.dependencies ?? []).filter(row => row.mode === "rollup" && row.state !== null).map(row => row.state!)]) };
}

export type PublicSnapshotModel = ReturnType<typeof toPublicModel>;

type GeneralPublicSlot = Exclude<keyof LampServerSlots, "status-page.incident.after.v1">;

function slotContext(model: ReturnType<typeof toPublicModel>) {
  return { pageName: model.settings.pageName, hostname: model.settings.hostname, overall: model.overall };
}

function slotMarkup(slots: LampServerSlots, id: GeneralPublicSlot, model: ReturnType<typeof toPublicModel>) {
  const markup = slots[id]?.(slotContext(model));
  if (markup !== undefined && typeof markup !== "string") throw new Error(`Lamp public extension slot ${id} must return HTML text.`);
  return markup ?? "";
}

function incidentSlotMarkup(slots: LampServerSlots, incident: PublicIncident, model: ReturnType<typeof toPublicModel>) {
  const markup = slots["status-page.incident.after.v1"]?.({ ...slotContext(model), incident: { id: incident.id, reference: incident.reference, title: incident.title, lifecycle: incident.lifecycle } });
  if (markup !== undefined && typeof markup !== "string") throw new Error("Lamp public extension slot status-page.incident.after.v1 must return HTML text.");
  return markup ?? "";
}

function footerResources(model: PublicSnapshotModel) {
  const vpat = model.protectedPage ? "/docs/accessibility/vpat" : model.theme.publicFooter?.accessibilityUrl || publicAccessibilityReportPath;
  const components = model.visibleComponents.map(component => {
    const resources = publicComponentResources(component);
    return `<li><span data-resource-name>${escapeHtml(component.name)}</span>: <a href="${resources.atom}">Atom</a> · <a href="${resources.rss}">RSS</a> · <a href="${resources.badge}">Status badge</a> · <a href="${resources.uptime}">Uptime badge</a></li>`;
  }).join("");
  return `<details class="footer-resources"><summary>Feeds and badges</summary><p><a href="/feed.atom">Atom feed</a> · <a href="/feed.rss">RSS feed</a> · <a href="/maintenance.ics">Maintenance calendar</a> · <a href="${escapeHtml(vpat)}">Accessibility (VPAT)</a> · <a href="/badge.svg">Status badge</a></p>${components ? `<ul>${components}</ul>` : ""}</details>`;
}

function pageShell(title: string, body: string, model: ReturnType<typeof toPublicModel>, slots: LampServerSlots, current: "root" | "history" | "other", signIn?: string) {
  const { settings, overall } = model;
  const masthead = publicMasthead(publicBrand(settings), current === "root" ? "status" : current === "history" ? "history" : undefined, !model.prelaunch && !model.subscriptionChannels.paused);
  const website = model.websiteUrl ? new URL(model.websiteUrl) : null;
  const websiteLink = website ? `<a href="${escapeHtml(website.href)}">← ${escapeHtml(website.hostname)}</a>` : "";
  const meta = `<p class="page-meta">${websiteLink}<span class="host" data-timezone-label data-timezone="${escapeHtml(settings.timezone)}">Times shown in ${escapeHtml(pageZoneName(settings.timezone))}</span></p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">${model.theme.hideFromSearch ? '<meta name="robots" content="noindex">' : ""}<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="description" content="${escapeHtml(settings.tagline)}">${openGraphBrand(settings.pageName, overall, model.origin, model.shareImage)}<title>${escapeHtml(title)}</title><link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/status-page.css"></head><body class="lamp-public"><main class="page${current === "root" ? " root-page" : ""}">${themeChrome(model.theme, "header")}${masthead}${slotMarkup(slots, "status-page.header.after.v1", model)}${body}${meta}<footer data-lamp-footer>${themeChrome(model.theme, "footer")}${slotMarkup(slots, "status-page.footer.before.v1", model)}${publicSupportBlock(model.theme.publicFooter)}${footerResources(model)}${footerSignIn(model.theme.publicFooter?.showOperatorSignIn, signIn ?? "/signin")}${settings.footerCreditEnabled ? `${model.theme.publicFooter?.showOperatorSignIn !== false ? " · " : ""}Powered by Lamp` : ""}</footer></main><script src="/assets/status-page.js" defer></script></body></html>`;
}

function timelineEntry(kind: "incident" | "maintenance" | "resolved", body: string) {
  return `<div class="timeline-entry timeline-${kind}">${body}</div>`;
}

// What is open or in progress now sits directly under the status plate; planned and
// recently resolved records follow the components. With nothing active the page keeps
// one "Incidents and maintenance" section after the components. A section with no
// entries is left out entirely, heading included.
function timelineMarkup(model: ReturnType<typeof toPublicModel>, slots: LampServerSlots) {
  const { incidents, maintenance, settings, generatedAt } = model;
  const newestFirst = (left: string, right: string) => right.localeCompare(left);
  const activeMaintenance = maintenance.filter((item) => item.state === "In progress").sort((left, right) => left.startsAt.localeCompare(right.startsAt));
  const upcomingMaintenance = maintenance.filter((item) => item.state === "Scheduled" && new Date(item.startsAt).getTime() <= new Date(generatedAt).getTime() + 14 * DAY).sort((left, right) => left.startsAt.localeCompare(right.startsAt));
  const unresolved = incidents.filter((incident) => incident.lifecycle !== "Resolved").sort((left, right) => newestFirst(left.updates[0]?.publishedAt ?? left.openedAt, right.updates[0]?.publishedAt ?? right.openedAt));
  const recentResolved = incidents.filter((incident) => incident.lifecycle === "Resolved" && incident.resolvedAt && Date.parse(incident.resolvedAt) >= Date.parse(generatedAt) - model.theme.historyDays * DAY && !isShortResolved(incident, historyMinimumMs(settings))).sort((left, right) => newestFirst(left.resolvedAt ?? "", right.resolvedAt ?? "")).slice(0, 6);
  const now = [
    ...unresolved.map((incident) => timelineEntry("incident", `${incidentMarkup(incident, settings.timezone, 5, "Current incident", "h4")}${incidentSlotMarkup(slots, incident, model)}`)),
    ...activeMaintenance.map((item) => timelineEntry("maintenance", maintenanceMarkup(item, settings.timezone, generatedAt))),
  ].join("");
  const upcoming = upcomingMaintenance.map((item) => timelineEntry("maintenance", maintenanceMarkup(item, settings.timezone, generatedAt))).join("");
  const resolved = recentResolved.map((incident) => timelineEntry("resolved", resolvedMarkup(incident, settings.timezone))).join("");
  const resolvedGroup = resolved ? `<div class="timeline-group"><h3>Recently resolved</h3><div class="resolved-list">${resolved}</div></div>` : "";
  if (now) {
    const active = `<section id="incidents" class="history-timeline" aria-labelledby="active-title"><header class="section-heading"><h2 id="active-title">Happening now</h2></header><div class="timeline-group">${now}</div></section>`;
    const rest = [upcoming ? `<div class="timeline-group"><h3>Upcoming</h3>${upcoming}</div>` : "", resolvedGroup].join("");
    return { active, rest: rest ? `<section id="earlier" class="history-timeline" aria-labelledby="timeline-title"><header class="section-heading"><h2 id="timeline-title">Incidents and maintenance</h2></header>${rest}</section>` : "" };
  }
  const groups = [
    upcoming ? `<div class="timeline-group"><h3>Now and upcoming</h3>${upcoming}</div>` : "",
    resolvedGroup,
  ].join("");
  if (!groups) return { active: "", rest: "" };
  return { active: "", rest: `<section id="incidents" class="history-timeline" aria-labelledby="timeline-title"><header class="section-heading"><h2 id="timeline-title">Incidents and maintenance</h2></header>${groups}</section>` };
}

function renderPage(model: ReturnType<typeof toPublicModel>, slots: LampServerSlots, signIn?: string) {
  const template = effectiveTemplate(model);
  if (template !== "default") return renderTemplatePage(template, model, {
    slot: (id) => slotMarkup(slots, id, model),
    incidentSlot: (incident) => incidentSlotMarkup(slots, incident, model),
    footerResources: footerResources(model),
    signIn: signIn ?? "/signin",
    otherSubscriptions: subscriptionMarkup(model, false),
  });
  const { settings, incidents, overall, generatedAt } = model;
  const newest = incidents.filter((incident) => incident.lifecycle !== "Resolved").flatMap((incident) => incident.updates.map((update) => ({ incident, update }))).sort((left, right) => right.update.publishedAt.localeCompare(left.update.publishedAt))[0];
  const statusIcon = overall === "Operational" ? "check" : overall === "Under maintenance" ? "maintenance" : "alert";
  const status = `<section class="status-banner ${stateClass(overall)}" aria-labelledby="overall-status" data-live-banner><div id="status-live" role="status" aria-live="polite" aria-atomic="true" data-live="status"><div class="status-summary">${publicIcon(statusIcon, "overall-status-icon")}<div><p class="eyebrow">Current status</p><h1 id="overall-status" data-overall>${escapeHtml(componentStateLabel(overall))}</h1></div></div><p class="status-live-update" data-newest-update>${escapeHtml(newest ? updateSummary(newest.incident, newest.update) : "There are no open incidents.")}</p></div><p class="status-generated" data-generated-at data-live="generated">${publicIcon("clock", "status-clock")}Updated: <time datetime="${escapeHtml(generatedAt)}" data-local-time>${escapeHtml(publicTime(generatedAt, settings.timezone))}</time></p></section>`;
  const pageTitle = /\bstatus\s*$/i.test(settings.pageName.trim()) ? settings.pageName : `${settings.pageName} status`;
  const timeline = timelineMarkup(model, slots);
  // What a new snapshot can change sits in live parts the page script swaps in place (PAGE-014): notices, components
  // and their states, and the records after them.
  const live = (name: string, markup: string) => `<div class="live-part" data-live="${name}">${markup}</div>`;
  return pageShell(pageTitle, `${status}${live("now", timeline.active)}${live("components", componentHealthMarkup(model))}<div class="component-extension">${slotMarkup(slots, "status-page.components.after.v1", model)}</div>${live("records", timeline.rest)}${subscriptionMarkup(model)}`, model, slots, "root", signIn);
}

function renderIncidentPage(incident: PublicIncident, model: ReturnType<typeof toPublicModel>, slots: LampServerSlots) {
  const timezone = model.settings.timezone;
  const report = reportMarkup(incident.report);
  const resolutionUpdateCarriesTime = incident.updates.some((update) => update.lifecycle === "Resolved" && update.publishedAt === incident.resolvedAt);
  const resolved = incident.lifecycle === "Resolved" && incident.resolvedAt
    ? `<p class="incident-resolution">${resolutionUpdateCarriesTime ? "" : `Resolved at ${timestamp(incident.resolvedAt, timezone)}. `}Duration: ${escapeHtml(durationText(incident.openedAt, incident.resolvedAt))}</p>`
    : "";
  const content = `<div class="incident-document"><div class="incident-document-main">${incidentMarkup(incident, timezone, undefined, "Incident", "h1")}${resolved ? `<section class="about"><h2>About this incident</h2>${resolved}</section>` : ""}${report}${model.prelaunch ? "" : incidentFollowMarkup(incident, model.subscriptionChannels, model.incidentIncludeReport, model.settings.pageName, incident.lifecycle === "Resolved")}</div><aside class="incident-summary" aria-label="Incident status"><p class="eyebrow">Incident status</p><h2 class="summary-state">${statePill(incident.lifecycle)}</h2><dl><div><dt>Opened</dt><dd>${timestamp(incident.openedAt, timezone)}</dd></div><div><dt>Updates</dt><dd>${incident.updates.length}</dd></div></dl><a class="text-link" href="/">Current status</a></aside></div>`;
  return pageShell(`${incident.title} · ${model.settings.pageName}`, content, model, slots, "other");
}

function renderNotFoundPage(model: ReturnType<typeof toPublicModel>, slots: LampServerSlots) {
  const content = `<section class="history not-found" aria-labelledby="missing-title"><h1 id="missing-title">We couldn't find that page</h1><p>The address may be mistyped, or what it pointed to may have moved. The current status and every past notice are a click away.</p><nav class="not-found-links" aria-label="Status navigation"><a class="text-link" href="/">Current status</a><a class="text-link" href="/history">History</a></nav></section>`;
  return pageShell(`Page not found · ${model.settings.pageName}`, content, model, slots, "other");
}

/** For links into the Sorry page this one replaced: Sorry's notice emails, subscribe and manage pages. When the move
 * carried the page's email subscribers, it tells them they are still subscribed here; the Subscribe form stays for
 * everyone else. */
function renderSorryMovedPage(model: ReturnType<typeof toPublicModel>, slots: LampServerSlots, subscribersCarried: boolean) {
  const subscribe = subscriptionMarkup(model);
  // Only where Lamp mails them itself: a page whose email channel is off makes no promise.
  const promised = subscribersCarried && model.subscriptionChannels.email;
  const carried = promised ? "<p><strong>We brought our email subscribers over from the previous page.</strong> If you were one, you still get updates here, with the same choices, and every email has a link to unsubscribe.</p>" : "";
  const offer = subscribe ? `<p>${promised ? "If no update has reached you, subscribe below." : "To get updates by email, subscribe below."}</p>` : "";
  const content = `<section class="history not-found" aria-labelledby="moved-title"><h1 id="moved-title">Our status page has moved here</h1><p>You followed a link to our previous status page. This is our status page now: the current status and every past notice are here.</p>${carried}${offer}<nav class="not-found-links" aria-label="Status navigation"><a class="text-link" href="/">Current status</a><a class="text-link" href="/history">History</a></nav></section>${subscribe}`;
  return pageShell(`Our status page has moved · ${model.settings.pageName}`, content, model, slots, "other").replace('<meta charset="utf-8">', '<meta charset="utf-8"><meta name="robots" content="noindex">');
}

function renderHistory(model: ReturnType<typeof toPublicModel>, slots: LampServerSlots, month?: string) {
  return pageShell(`${month ? `${monthLabel(month)} · History` : "History"} · ${model.settings.pageName}`, `${renderHistoryContent(model, month)}`, model, slots, "history");
}

export function renderPublicSnapshot(source: PublicSnapshotSource, generatedAt = new Date().toISOString(), policies: PublicSnapshotPolicies = defaultPublicSnapshotPolicies, branding: { logoDataUrl: string | null; iconDataUrl?: string | null; shareDataUrl?: string | null } = { logoDataUrl: null }, slots: LampServerSlots = {}, signIn?: string, feed?: PublicSnapshotSource | null): RenderedSnapshot {
  const model = toPublicModel(source, generatedAt, policies);
  const dependencies = source.dependencies ?? [];
  const vendorMarkup = dependencies.length ? `<section class="history" aria-label="Upstream providers"><h2>Upstream providers</h2><p>Vendor reports are separate from buyer incidents.</p>${dependencies.map(row => {
    const state = row.state && componentStateLabel(row.state);
    const status = row.unavailableAt
      ? `Vendor status unavailable since ${timestamp(row.unavailableAt, model.settings.timezone)}.${state ? ` Last reported: ${escapeHtml(state)}.` : ""}`
      : escapeHtml(state ?? "Waiting for first read");
    return `<article class="component"><div class="component-name"><h3>${escapeHtml(row.name)}</h3><p><a href="${escapeHtml(row.statusPageUrl)}">Reported by ${escapeHtml(row.vendorName)}</a></p><p>${status}</p></div></article>`;
  }).join("")}</section>` : "";
  // History and permalinks need complete records. Only the feeds use the
  // independently selected publication window, shared by both formats.
  if (source.bounded && !feed) throw new Error("Missing first feed pages for the public snapshot.");
  const feeds = feed ? renderFeeds(toPublicModel(feed, generatedAt, policies, false), feed) : renderFeeds(model, source);
  const protectedPrefix = source.protectedPage ? statusPagePrefix(source.protectedPage) : "";
  const artifacts: SnapshotArtifact[] = [
    { key: "page.html", body: renderPage(model, slots, signIn).replace("<footer", vendorMarkup + publicMetricsSection(model.metrics, model.visibleComponents, model.generatedAt, model.settings.timezone) + "<footer"), contentType: "text/html; charset=utf-8" },
    ...feeds,
    { key: "maintenance.ics", body: renderMaintenanceCalendar(model), contentType: "text/calendar; charset=utf-8" },
    ...(model.prelaunch ? [{ key: PRELAUNCH_ROBOTS_KEY, body: PRELAUNCH_ROBOTS_TXT, contentType: "text/plain; charset=utf-8" }] : []),
    ...renderBadges(model),
    ...renderPublicApi(model, source),
    { key: "api/public/dependencies", body: JSON.stringify({ dependencies }), contentType: "application/json; charset=utf-8" },
    { key: "widget.js", body: renderWidget(statusPayload(model), model.settings, "banner", protectedPrefix, model.origin), contentType: "application/javascript; charset=utf-8" },
    { key: "embed/script.js", body: renderWidget(statusPayload(model), model.settings, "floating", protectedPrefix, model.origin), contentType: "application/javascript; charset=utf-8" },
    { key: "status.json", body: JSON.stringify(statusPayload(model)), contentType: "application/json; charset=utf-8" },
    { key: "assets/status-page.js", body: protectedPrefix ? publicPageScript.replace("fetch('/api/public/status'", `fetch('${protectedPrefix}/api/public/status'`) : publicPageScript, contentType: "application/javascript; charset=utf-8" },
    { key: "assets/status-page.css", body: publicStyles(model.settings.accentColor, model.theme, model.origin, (JSON.parse(model.settings.themeAssets ?? "{}") as StoredThemeAssets).headerText), contentType: "text/css; charset=utf-8" },
    { key: "assets/mark.svg", body: renderBrandSvg({ settings: model.settings, overall: model.overall, logoDataUrl: branding.logoDataUrl, iconDataUrl: branding.iconDataUrl }, "mark"), contentType: "image/svg+xml; charset=utf-8" },
    { key: "assets/favicon.svg", body: renderBrandSvg({ settings: model.settings, overall: model.overall, logoDataUrl: branding.logoDataUrl, iconDataUrl: branding.iconDataUrl }, "favicon"), contentType: "image/svg+xml; charset=utf-8" },
    { key: "assets/og.png", body: sharePngBody(model.overall, branding.shareDataUrl), contentType: "image/png", encoding: "base64" },
    { key: "assets/og.svg", body: renderBrandSvg({ settings: model.settings, overall: model.overall, logoDataUrl: branding.logoDataUrl, iconDataUrl: branding.iconDataUrl }, "og"), contentType: "image/svg+xml; charset=utf-8" },
    { key: "not-found.html", body: renderNotFoundPage(model, slots), contentType: "text/html; charset=utf-8" },
    ...model.incidents.map((incident) => ({ key: `incidents/${encodeURIComponent(incident.reference)}.html`, body: renderIncidentPage(incident, model, slots), contentType: "text/html; charset=utf-8" })),
  ];
  artifacts.push(...model.maintenance.map((item) => ({ key: `maintenance/${encodeURIComponent(item.reference)}.html`, body: pageShell(`${item.title} · ${model.settings.pageName}`, `${maintenanceMarkup(item, model.settings.timezone, generatedAt, true)}`, model, slots, "other"), contentType: "text/html; charset=utf-8" })));
  if (!source.bounded) artifacts.push(...historyMonths(model).map(month => ({ key: `history/${month}.html`, body: renderHistory(model, slots, month), contentType: "text/html; charset=utf-8" })));
  artifacts.push(...renderImportAliases(source, model.incidents, model.maintenance, renderHistory(model, slots), () => renderSorryMovedPage(model, slots, source.carriedSubscriberNamespaces?.includes("sorry") ?? false)));
  artifacts.push(...templateArtifacts(model));
  return { generatedAt, artifacts };
}

/** Render one cold historical page using its generation's public presentation. */
export function renderArchiveArtifact(source: PublicSnapshotSource, key: string, generatedAt: string, policies: PublicSnapshotPolicies = defaultPublicSnapshotPolicies, slots: LampServerSlots = {}): SnapshotArtifact | null {
  // Archive documents use component names and visibility, never uptime charts.
  const model = toPublicModel(source, generatedAt, policies, false);
  const html = (body: string): SnapshotArtifact => ({ key, body, contentType: "text/html; charset=utf-8" });
  switch (source.archive?.kind) {
    case "history": case "month": return html(renderHistory(model, slots, source.archive.month));
    case "incident": return model.incidents[0] ? html(renderIncidentPage(model.incidents[0], model, slots)) : null;
    case "maintenance": return model.maintenance[0] ? html(pageShell(`${model.maintenance[0].title} · ${model.settings.pageName}`, maintenanceMarkup(model.maintenance[0], model.settings.timezone, generatedAt, true), model, slots, "other")) : null;
    case "feed": return renderFeeds(model, source).find(artifact => artifact.key === `${source.archive?.componentSlug ? `components/${source.archive.componentSlug}/` : ""}${key.endsWith(".rss") ? "feed.rss" : "feed.atom"}`) ?? null;
    case "api-incidents": return nativeIncidentArtifacts(model, source.archive).find(artifact => artifact.key === key) ?? null;
    case "api-maintenance": return nativeMaintenanceArtifacts(model, source.archive).find(artifact => artifact.key === key) ?? null;
    default: return null;
  }
}
