import { escapeHtml, zonedFormatter } from "./format";
import { barEnds, markBar, type MarkView } from "./mark-markup";
import { noticesWithin, type MarkNotice } from "./mark-notices";
import { lossDetail, markTone } from "./mark-tone";
import type { Reliability, ReliabilityMark, ReliabilityRecord } from "./reliability";

/** What every bar on one page shares: its zone, its instant and the public notices its marks can name. */
export interface MarkContext {
  timezone: string;
  now: number;
  notices: readonly MarkNotice[];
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
  const detail = mark.coverageMinutes <= 0 ? "No data" : lossDetail(mark.downtimeMinutes, mark.coverageMinutes, mark.worstState);
  return { tone: markTone(mark.downtimeMinutes, mark.coverageMinutes), period: periodText(mark), detail, notices };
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
  return `${markBar("reliability-marks", "reliability-mark", `All-time record for ${subject}`, marks, context.timezone, context.now)}${barEnds(oldest, figure(reliability, context.timezone))}`;
}

/** The all-time record once for the whole page, near the first bar: every public component at once. */
export function allTimeOverview(record: ReliabilityRecord, context: MarkContext) {
  const page = record.page;
  if (!page || page.percentage === null || !page.since) return "";
  return `<section class="all-time" aria-labelledby="all-time-title"><header class="all-time-head"><h3 id="all-time-title">All time, every service</h3><p>${escapeHtml(markSpan(page))}</p></header><div class="reliability">${allTimeBar(page, "every service", null, context)}</div></section>`;
}

/** A component's or group's all-time record, only where it differs from the page's: its own bar when its colours
 *  differ, its own figure when only the figure does, and nothing when both match. */
export function reliabilityMarkup(reliability: Reliability | undefined, record: ReliabilityRecord, subject: string, componentIds: ReadonlySet<string>, context: MarkContext, className = "") {
  if (!reliability || reliability.percentage === null || !reliability.since || !record.page) return "";
  const sameMarks = tones(reliability) === tones(record.page);
  if (sameMarks && reliability.percentage === record.page.percentage) return "";
  const body = sameMarks ? `<p class="bar-ends">${figure(reliability, context.timezone)}</p>` : allTimeBar(reliability, subject, componentIds, context);
  return `<div class="reliability${className ? ` ${className}` : ""}">${body}</div>`;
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
export const reliabilityMethod = "All time counts every public incident from its start to its resolution, or to now while it is open, on the components it affected, at the downtime weight of the incident's impact; when incidents overlap, the most severe counts once. The page's all-time bar counts the time any service was affected; a component or group shows its own all-time record only where it differs. A component's record starts at its uptime start date, or else at the earlier of its creation and its first incident. A group combines its components' downtime over their tracked time. Scheduled maintenance does not count.";
