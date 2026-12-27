import type { QuietPeriods } from "./templates/quiet-periods";
import { escapeHtml, zonedFormatter } from "./format";
import { barEnds, markBar, type MarkView } from "./mark-markup";
import { noticesWithin, type MarkNotice } from "./mark-notices";
import { NO_RECORD, lossDetail, markTone } from "./mark-tone";
import type { Reliability, ReliabilityMark, ReliabilityRecord } from "./reliability";

/** What every bar on one page shares: its zone, its instant and the public notices its marks can name. */
export interface MarkContext {
  timezone: string;
  now: number;
  notices: readonly MarkNotice[];
  quiet?: QuietPeriods;
}

const monthFormatter = zonedFormatter("en-US", { month: "short", year: "numeric" });
const shortMonth = zonedFormatter("en-US", { month: "short" });
const monthDate = (key: string) => new Date(`${key}-15T00:00:00Z`);

function periodText(mark: ReliabilityMark) {
  if (mark.from === mark.to) return monthFormatter("UTC").format(monthDate(mark.from));
  const sameYear = mark.from.slice(0, 4) === mark.to.slice(0, 4);
  return `${sameYear ? shortMonth("UTC").format(monthDate(mark.from)) : monthFormatter("UTC").format(monthDate(mark.from))} to ${monthFormatter("UTC").format(monthDate(mark.to))}`;
}

function markView(mark: ReliabilityMark, componentIds: ReadonlySet<string> | null, context: MarkContext): MarkView {
  const notices = mark.coverageMinutes > 0 ? noticesWithin(context.notices, componentIds, mark.startsAt, Math.min(mark.endsAt, context.now), context.now) : [];
  const detail = mark.coverageMinutes <= 0 ? NO_RECORD : lossDetail(mark.downtimeMinutes, mark.coverageMinutes);
  return { tone: markTone(mark.downtimeMinutes, mark.coverageMinutes), period: periodText(mark), detail, notices, hasLoss: mark.downtimeMinutes > 0 };
}

function tones(reliability: Reliability) {
  return reliability.marks.map(mark => markTone(mark.downtimeMinutes, mark.coverageMinutes)).join(" ");
}

function markSpan(reliability: Reliability) {
  const first = reliability.marks[0];
  if (!first) return "";
  const months = (Number(first.to.slice(0, 4)) * 12 + Number(first.to.slice(5, 7))) - (Number(first.from.slice(0, 4)) * 12 + Number(first.from.slice(5, 7))) + 1;
  return months === 1 ? "Each mark is a month" : `Each mark is ${months} months`;
}

function figure(reliability: Reliability, timezone: string) {
  return `<span class="reliability-number"><span class="reliability-caption">All time</span> <span class="reliability-value">${escapeHtml(reliability.percentage!)}</span> <span class="reliability-since">since ${escapeHtml(monthFormatter(timezone).format(new Date(reliability.since!)))}</span></span>`;
}

function allTimeBar(reliability: Reliability, subject: string, componentIds: ReadonlySet<string> | null, context: MarkContext) {
  const marks = reliability.marks.map(mark => markView(mark, componentIds, context));
  const oldest = monthFormatter(context.timezone).format(new Date(reliability.since!));
  return `${markBar(componentIds ? "reliability" : "overview", `All-time record for ${subject}`, marks, context)}${barEnds(oldest, figure(reliability, context.timezone))}`;
}

/** The all-time record once for the whole page, near the first bar: every public component at once. */
export function allTimeOverview(record: ReliabilityRecord, context: MarkContext) {
  const page = record.page;
  if (!page || page.percentage === null || !page.since) return "";
  return `<section class="all-time" aria-labelledby="all-time-title"><header class="all-time-head"><h3 id="all-time-title">All time, every service</h3><p>${escapeHtml(markSpan(page))}</p></header><div class="reliability">${allTimeBar(page, "every service", null, context)}</div></section>`;
}

/** A component's or group's all-time record, only where its colours differ from the page's bar: a figure a hundredth
 *  apart under every row would say nothing the page's bar does not. */
export function reliabilityMarkup(reliability: Reliability | undefined, record: ReliabilityRecord, subject: string, componentIds: ReadonlySet<string>, context: MarkContext, className = "") {
  if (!reliability || reliability.percentage === null || !reliability.since || !record.page) return "";
  if (tones(reliability) === tones(record.page)) return "";
  return `<div class="reliability${className ? ` ${className}` : ""}">${allTimeBar(reliability, subject, componentIds, context)}</div>`;
}

interface AllTimeModel {
  reliability: ReliabilityRecord;
  marks: MarkContext;
  components: ReadonlyArray<{ id: string; groupId: string | null }>;
}

export function componentAllTime(model: AllTimeModel, component: { id: string; name: string }) {
  return reliabilityMarkup(model.reliability.components.get(component.id), model.reliability, component.name, new Set([component.id]), model.marks);
}

export function groupAllTime(model: AllTimeModel, groupId: string | null | undefined, heading: string) {
  if (!groupId) return "";
  const members = new Set(model.components.filter(component => component.groupId === groupId).map(component => component.id));
  return reliabilityMarkup(model.reliability.groups.get(groupId), model.reliability, `the ${heading} group`, members, model.marks, "group-reliability");
}

/** The stated method beside the figures (plain text; the caller escapes it). */
export const reliabilityMethod = "The all-time bar counts each published notice from when it opened until it was resolved, or until now while it is open, on the services it affected, with the same weights; where notices overlap, the worst state counts once. Each component's all-time record starts when it was added, or when this page's record starts if that is later; a group adds its components together. A component or group shows its own all-time bar only where its colours differ from the page's. Planned maintenance does not count.";
