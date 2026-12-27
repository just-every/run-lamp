import { componentStateLabel } from "../../shared/component-state-label";
import { COMPONENT_STATE_SEVERITY, type ComponentState } from "../../shared/domain";
import { durationText, escapeHtml, publicTime } from "./format";
import type { ReliabilityRow } from "./reliability-history";

/** A public incident as a bar mark names it: what happened, when, and where its notice lives. */
export interface MarkNotice {
  reference: string;
  title: string;
  openedAt: string;
  resolvedAt: string | null;
  impact: ComponentState;
  componentIds: string[];
}

export type MarkNoticeRow = ReliabilityRow & { reference: string; title: string };

/** One entry per incident from the per-attachment reliability rows, oldest first. */
export function collectMarkNotices(rows: readonly MarkNoticeRow[]): MarkNotice[] {
  const notices = new Map<string, MarkNotice>();
  for (const row of rows) {
    const notice = notices.get(row.reference);
    if (!notice) notices.set(row.reference, { reference: row.reference, title: row.title, openedAt: row.openedAt, resolvedAt: row.resolvedAt, impact: row.impact, componentIds: [row.componentId] });
    else {
      if (!notice.componentIds.includes(row.componentId)) notice.componentIds.push(row.componentId);
      if (COMPONENT_STATE_SEVERITY.indexOf(row.impact) < COMPONENT_STATE_SEVERITY.indexOf(notice.impact)) notice.impact = row.impact;
    }
  }
  return [...notices.values()].sort((left, right) => left.openedAt.localeCompare(right.openedAt) || left.reference.localeCompare(right.reference));
}

/** The notices that touched any of the given components (every component when none are given) within [from, to). */
export function noticesWithin(notices: readonly MarkNotice[], componentIds: ReadonlySet<string> | null, from: number, to: number, now: number) {
  return notices.filter(notice => Date.parse(notice.openedAt) < to && (notice.resolvedAt ? Date.parse(notice.resolvedAt) : now) > from
    && (!componentIds || notice.componentIds.some(id => componentIds.has(id))));
}

/** The interval belongs to the whole incident. Its peak can come from a different component or another day.
 * There is no history of time in each state in a MarkNotice. Use the same facts with and without script. */
export function noticeDetails(notices: readonly MarkNotice[], timezone: string, now: number) {
  if (!notices.length) return { spoken: "", attribute: "" };
  const data = notices.map(({ reference, title, openedAt, resolvedAt, impact }) => {
    const until = resolvedAt ?? new Date(now).toISOString();
    const opened = publicTime(openedAt, timezone);
    const elapsed = durationText(openedAt, until) + (resolvedAt ? "" : " so far");
    const endLabel = resolvedAt ? "Resolved" : "As of";
    const end = publicTime(until, timezone);
    const peak = componentStateLabel(impact);
    return [reference, title, opened, elapsed, { openedAt, until, endLabel, end, peak }] as const;
  });
  const descriptions = data.map(([, title, opened, elapsed, { endLabel, end, peak }]) =>
    `${title}. Opened ${opened}. ${endLabel} ${end}. Incident duration ${elapsed}. Peak impact ${peak}.`);
  return {
    spoken: `; ${data.length} notice${data.length === 1 ? "" : "s"}: ${descriptions.join(" ")}`,
    attribute: ` data-notices="${escapeHtml(JSON.stringify(data))}"`,
  };
}
