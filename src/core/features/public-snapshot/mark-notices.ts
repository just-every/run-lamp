import { componentStateLabel } from "../../shared/component-state-label";
import { COMPONENT_STATE_SEVERITY, type ComponentState } from "../../shared/domain";
import { escapeHtml, lengthText, publicTime } from "./format";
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

/** What the notice says happened, in the page's state names: "Slow for 4 h 58 min", "Partly down for 20 min so far". */
function happened(notice: MarkNotice, now: number) {
  const minutes = Math.max(0, ((notice.resolvedAt ? Date.parse(notice.resolvedAt) : now) - Date.parse(notice.openedAt)) / 60_000);
  return `${componentStateLabel(notice.impact)} for ${lengthText(minutes)}${notice.resolvedAt ? "" : " so far"}`;
}

/** The mark's notices as data the popover reads: [reference, title, when it opened, what happened]. */
export function noticesAttribute(notices: readonly MarkNotice[], timezone: string, now: number) {
  if (!notices.length) return "";
  const data = notices.map(notice => [notice.reference, notice.title, publicTime(notice.openedAt, timezone), happened(notice, now)]);
  return ` data-notices="${escapeHtml(JSON.stringify(data))}"`;
}

export function noticesSpoken(notices: readonly MarkNotice[]) {
  if (!notices.length) return "";
  return `; ${notices.length} notice${notices.length === 1 ? "" : "s"}: ${notices.map(notice => notice.title).join(", ")}`;
}
