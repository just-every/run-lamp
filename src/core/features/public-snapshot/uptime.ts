import type { UptimeFigures } from "../statuspage-import/component-uptime";
import { componentStateLabel } from "../../shared/component-state-label";
import type { PublicSnapshotSource } from "./repository";
import type { PublicSnapshotPolicies } from "./policies";
import { COMPONENT_STATE_SEVERITY, mostSevereState, type ComponentState } from "../../shared/domain";
import { DAY, MINUTE, REPORTING_DAYS, addCalendarDays, dayKey, escapeHtml, localMidnight, zonedFormatter } from "./format";
import { barEnds, markBar, type MarkView } from "./mark-markup";
import { noticesWithin } from "./mark-notices";
import { NO_RECORD, lossDetail, markTone, upShare } from "./mark-tone";
import type { MarkContext } from "./reliability-markup";

// The component API serializes these same marks. Keep elapsed state times local to the display.
const stateTime = Symbol("recorded milliseconds by state");

export interface Uptime {
  percentage: string | null;
  trackingSince: string | null;
  coverageDays: number;
  coverageMinutes: number;
  marks: Array<{
    day: string;
    downtimeMinutes: number | null;
    worstDowntimeState: ComponentState | null;
    [stateTime]?: Partial<Record<ComponentState, number>>;
  }>;
}

export function reportingDays(windowStart: number, now: number, timezone: string) {
  const days: Array<{ day: string; startsAt: number; endsAt: number }> = [];
  const last = dayKey(now, timezone);
  let day = dayKey(windowStart, timezone);
  let startsAt = localMidnight(day, timezone);
  while (day <= last) {
    const next = addCalendarDays(day, 1);
    const endsAt = localMidnight(next, timezone);
    days.push({ day, startsAt, endsAt });
    day = next;
    startsAt = endsAt;
  }
  return days;
}

type UptimeSource = Pick<PublicSnapshotSource, "history" | "corrections">;

function componentRecord(source: UptimeSource, componentId: string) {
  return {
    events: source.history.filter((entry) => entry.componentId === componentId && entry.causeType !== "correction").sort((left, right) => left.changedAt.localeCompare(right.changedAt) || left.createdAt.localeCompare(right.createdAt) || (left.id ?? "").localeCompare(right.id ?? "")),
    corrections: source.corrections.filter((entry) => entry.componentId === componentId).sort((left, right) => left.createdAt.localeCompare(right.createdAt)),
  };
}

/** Each stretch of one recorded state, with the change or correction it comes from. Every uptime figure adds these up. */
export function stateSegments({ events, corrections }: ReturnType<typeof componentRecord>, start: number, end: number) {
  const boundaries = new Set<number>([start, end]);
  for (const event of events) boundaries.add(new Date(event.changedAt).getTime());
  for (const correction of corrections) { boundaries.add(new Date(correction.startsAt).getTime()); boundaries.add(new Date(correction.endsAt).getTime()); }
  const instants = [...boundaries].filter((instant) => instant >= start && instant <= end).sort((left, right) => left - right);
  return instants.slice(0, -1).map((startsAt, index) => {
    const endsAt = instants[index + 1]!;
    const midpoint = startsAt + (endsAt - startsAt) / 2;
    const correction = corrections.filter((entry) => new Date(entry.startsAt).getTime() <= midpoint && midpoint < new Date(entry.endsAt).getTime()).at(-1);
    const event = events.filter((entry) => new Date(entry.changedAt).getTime() <= midpoint).at(-1);
    return { startsAt, endsAt, state: correction?.state ?? event?.newState ?? "Operational" as ComponentState, event, correction };
  });
}

/** The stretches a component was shown as anything but Operational, for the same record and period as its figure. */
export function reportedStates(source: UptimeSource, componentId: string, start: number, end: number) {
  const reported: ReturnType<typeof stateSegments> = [];
  for (const segment of end > start ? stateSegments(componentRecord(source, componentId), start, end) : []) {
    const last = reported.at(-1);
    if (last && last.endsAt === segment.startsAt && last.state === segment.state && last.correction?.id === segment.correction?.id
      && last.event?.causeType === segment.event?.causeType && last.event?.causeId === segment.event?.causeId) last.endsAt = segment.endsAt;
    else reported.push(segment);
  }
  return reported.filter(({ state }) => state !== "Operational");
}

export function computeUptime(source: UptimeSource, componentId: string, now: number, timezone: string, policies: PublicSnapshotPolicies, startDate: string | null = null, window?: { startsAt: number; endsAt: number }, calendar?: ReturnType<typeof reportingDays>): Uptime {
  const windowEnd = window?.endsAt ?? now;
  const { events, corrections } = componentRecord(source, componentId);
  const windowStart = window?.startsAt ?? now - REPORTING_DAYS * DAY;
  const configuredStart = startDate ? localMidnight(startDate, timezone) : Number.NEGATIVE_INFINITY;
  const days = calendar ?? reportingDays(windowStart, window ? windowEnd - 1 : now, timezone);
  const marks: Uptime["marks"] = days.map(({ day }) => ({ day, downtimeMinutes: null, worstDowntimeState: null }));
  const earliest = Math.min(...events.map((event) => new Date(event.changedAt).getTime()), ...corrections.map((correction) => new Date(correction.startsAt).getTime()));
  if (!Number.isFinite(earliest)) return { percentage: null, trackingSince: null, coverageDays: 0, coverageMinutes: 0, marks };
  const coverageStart = Math.max(windowStart, earliest, configuredStart);
  const coverageMinutes = Math.max(0, (windowEnd - coverageStart) / MINUTE);
  if (coverageMinutes <= 0) return { percentage: null, trackingSince: new Date(Math.max(earliest, configuredStart)).toISOString(), coverageDays: 0, coverageMinutes: 0, marks };

  // Sum elapsed time before converting to minutes, including when changes split one loss into many spans.
  let weightedMs = 0;
  const dailyMs = days.map(() => 0);
  let firstDay = 0;
  for (const { startsAt: segmentStart, endsAt: segmentEnd, state } of stateSegments({ events, corrections }, coverageStart, windowEnd)) {
    const weight = policies.uptimeDowntimeWeight(state);
    if (weight === 0 && state === "Operational") continue;
    weightedMs += (segmentEnd - segmentStart) * weight;
    while (firstDay < days.length && days[firstDay]!.endsAt <= segmentStart) firstDay += 1;
    for (let day = firstDay; day < days.length && days[day]!.startsAt < segmentEnd; day += 1) {
      const overlap = Math.max(0, Math.min(segmentEnd, days[day]!.endsAt) - Math.max(segmentStart, days[day]!.startsAt));
      if (overlap > 0) {
        const mark = marks[day]!;
        // These disjoint stretches already account for corrections and local day boundaries.
        // A state can be recorded even when the selected policy assigns it no loss.
        if (state !== "Operational") {
          const times = mark[stateTime] ??= {};
          times[state] = (times[state] ?? 0) + overlap;
        }
        if (weight === 0) continue;
        dailyMs[day] += overlap * weight;
        mark.worstDowntimeState = mostSevereState([mark.worstDowntimeState ?? state, state]);
      }
    }
  }
  for (let day = 0; day < days.length; day += 1) {
    const { startsAt, endsAt } = days[day]!;
    if (Math.min(endsAt, windowEnd) > Math.max(startsAt, coverageStart)) marks[day]!.downtimeMinutes = dailyMs[day]! / MINUTE;
  }
  const percentage = upShare(weightedMs / MINUTE, coverageMinutes);
  return { percentage, trackingSince: new Date(Math.max(earliest, configuredStart)).toISOString(), coverageDays: Math.floor(coverageMinutes / (24 * 60)), coverageMinutes, marks };
}

function firstDayCoverage(uptime: Uptime) {
  const minutes = Math.floor(uptime.coverageMinutes);
  if (minutes < 1) return "less than 1 minute";
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours ? `${hours} hour${hours === 1 ? "" : "s"}` : "", remainder ? `${remainder} minute${remainder === 1 ? "" : "s"}` : ""].filter(Boolean).join(" ");
}

// Use the same precision for elapsed and weighted minutes. A brief loss must never read as zero.
function minuteAmount(minutes: number) {
  return minutes > 0 && minutes < 0.01 ? "<0.01" : Number(minutes.toFixed(2));
}

/** Keep zero loss explicitly weighted beside a notice or a recorded state with no downtime weight. */
export function uptimeMarkLabel(mark: Uptime["marks"][number], hasNotice = false) {
  if (mark.downtimeMinutes === null) return `${mark.day}: no data`;
  if (mark.downtimeMinutes === 0 && !mark[stateTime] && !hasNotice) return `${mark.day}: no downtime`;
  const minutes = minuteAmount(mark.downtimeMinutes);
  const worst = mark.worstDowntimeState ? `; worst state: ${componentStateLabel(mark.worstDowntimeState)}` : "";
  return `${mark.day}: Downtime ${minutes} minute${minutes === 1 ? "" : "s"} (weighted)${worst}`;
}

const dayFormatter = zonedFormatter("en-US", { month: "short", day: "numeric", year: "numeric" });

function recordedTime(mark: Uptime["marks"][number]) {
  const times = mark[stateTime];
  if (!times || mark.downtimeMinutes === null) return;
  const states = COMPONENT_STATE_SEVERITY.filter(state => state === "Major outage" || times[state]);
  return states.map(state => {
    const amount = minuteAmount((times[state] ?? 0) / MINUTE);
    return `${componentStateLabel(state)} ${amount}\u00a0min`;
  }).join(" · ");
}

/** Match the same visible notices to a component's local day on every layout. */
export function dayDetails(mark: Uptime["marks"][number], componentId: string, context: MarkContext) {
  const startsAt = localMidnight(mark.day, context.timezone);
  const endsAt = localMidnight(addCalendarDays(mark.day, 1), context.timezone);
  const notices = mark.downtimeMinutes === null ? [] : noticesWithin(context.notices, new Set([componentId]), startsAt, endsAt, context.now);
  return { startsAt, endsAt, notices, recorded: recordedTime(mark) };
}

/** One day of the record as its mark shows it: the share of the day's observed time that was up, and what was reported. */
function dayView(mark: Uptime["marks"][number], componentId: string, observedFrom: number, context: MarkContext, today: string): MarkView {
  const { startsAt, endsAt, notices, recorded } = dayDetails(mark, componentId, context);
  const coverage = Math.max(0, Math.min(endsAt, context.now) - Math.max(startsAt, observedFrom)) / MINUTE;
  const date = dayFormatter("UTC").format(new Date(`${mark.day}T12:00:00Z`));
  const period = mark.day === today ? `Today, ${date} (so far)` : date;
  if (mark.downtimeMinutes === null || coverage <= 0) return { tone: "no-data", period, detail: NO_RECORD, notices, hasLoss: false };
  const lost = mark.downtimeMinutes;
  let detail = lost === 0 && (recorded || notices.length) ? "0 weighted minutes lost" : lossDetail(lost, coverage);
  if (lost > 0) {
    const minutes = minuteAmount(lost);
    detail += ` · ${minutes} weighted minute${minutes === 1 ? "" : "s"} lost`;
    if (mark.worstDowntimeState) detail += ` · Worst state: ${componentStateLabel(mark.worstDowntimeState)}`;
  }
  return { tone: markTone(lost, coverage), period, detail, recorded, notices, hasLoss: lost > 0 };
}

export function uptimeMarkup(component: { id: string; name: string; uptime: Uptime; hideUptime?: boolean }, context: MarkContext, windowStart: number) {
  const coverage = component.uptime.percentage === null
    ? "No data"
    : component.uptime.coverageDays === 0
      ? `${component.uptime.percentage} over ${firstDayCoverage(component.uptime)}`
      : component.uptime.coverageDays < REPORTING_DAYS
        ? `${component.uptime.percentage} over ${component.uptime.coverageDays} whole day${component.uptime.coverageDays === 1 ? "" : "s"}`
        : component.uptime.percentage;
  const caption = component.hideUptime ? "" : "Daily record · ";
  const figure = `<span class="bar-figure">${caption}<span class="uptime-number">${escapeHtml(coverage)}</span>${component.uptime.percentage === null ? "" : " uptime"}</span>`;
  if (component.hideUptime) return `<div class="uptime"><p class="bar-ends">${figure}</p></div>`;
  const observedFrom = Math.max(windowStart, component.uptime.trackingSince ? Date.parse(component.uptime.trackingSince) : context.now);
  const today = dayKey(context.now, context.timezone);
  const marks = component.uptime.marks.map(mark => dayView(mark, component.id, observedFrom, context, today));
  const days = component.uptime.marks.length;
  const label = `${Math.min(REPORTING_DAYS, days)}-day uptime record for ${component.name}`;
  return `<div class="uptime">${markBar("uptime", label, marks, context.timezone, context.now, component.name)}${barEnds(days > 1 ? `${days - 1} days ago` : "Today", figure)}</div>`;
}


export function statuspageUptimeMarkup(ranges?: UptimeFigures[]) {
  if (!ranges?.length) return "";
  const rows = ranges.map(range => `<tr><th scope="row">${escapeHtml(range.range_start)} – ${escapeHtml(range.range_end)}</th><td>${range.uptime_percentage}%</td><td>${range.major_outage}</td><td>${range.partial_outage}</td></tr>`).join("");
  return `<details class="component-description"><summary>Statuspage uptime history</summary><table><thead><tr><th scope="col">Reported period</th><th scope="col">Uptime</th><th scope="col">Major outage (seconds)</th><th scope="col">Partial outage (seconds)</th></tr></thead><tbody>${rows}</tbody></table></details>`;
}
