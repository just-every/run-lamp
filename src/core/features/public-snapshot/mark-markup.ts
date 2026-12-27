import { escapeHtml } from "./format";
import type { MarkTone } from "./mark-tone";
import { noticeDetails, type MarkNotice } from "./mark-notices";

type BarKind = "uptime" | "overview" | "reliability";

/** One mark as every bar draws it: its colour, the period it covers, what that period lost, and what was reported. */
export interface MarkView {
  tone: MarkTone;
  period: string;
  detail: string;
  recorded?: string;
  notices: MarkNotice[];
  hasLoss: boolean;
}

/** Store a quiet period's name once. A native title names a list item, and CSS can show an aria-label
 * without script. Losses (even without a visible notice) and notices keep both ways to read the details. */
export function markAttributes(summary: string, { notices, hasLoss, recorded }: Pick<MarkView, "notices" | "hasLoss" | "recorded">,
  timezone: string, now: number, position: "earlier" | "newest" | "copy", kind: BarKind | "compact" = "compact") {
  const { spoken, attribute } = noticeDetails(notices, timezone, now);
  // The second line belongs to the component. Keep it ahead of any whole-incident durations.
  const label = escapeHtml(summary + (recorded ? `\n${recorded}` : "") + spoken);
  if (position === "copy") return ` title="${label}"${attribute}`;
  const focus = position === "newest" ? ' tabindex="0"' : "";
  const quietName = kind === "reliability" ? "title" : "aria-label";
  if (!hasLoss && !notices.length && !recorded) return `${focus} ${quietName}="${label}"`;
  // A compact mark with no notices can keep its short name and a separate description.
  const name = kind === "compact" && recorded && !notices.length
    ? `aria-label="${escapeHtml(summary)}" aria-description="${escapeHtml(recorded)}"`
    : `aria-label="${label}"`;
  return `${focus} ${name} title="${label}"${attribute}`;
}

/** A page already open can receive new bars while still running the previous script. Keep its span targets
 * on the daily record and the page overview. Repeated component and group histories use native list items. */
export function markBar(kind: BarKind, label: string, marks: readonly MarkView[], timezone: string, now: number, componentName?: string) {
  const prefix = kind === "uptime" ? "uptime" : "reliability";
  const tag = kind === "reliability" ? "ol" : "div";
  const last = marks.length - 1;
  const items = marks.map((mark, index) => {
    const attributes = markAttributes(`${mark.period}: ${mark.detail}`, mark, timezone, now,
      index === last ? "newest" : "earlier", kind);
    const ordinary = mark.tone === "good" && index !== last && !mark.hasLoss && !mark.notices.length;
    const classes = `${prefix}-mark ${mark.tone}`;
    if (kind === "reliability") return `<li class="${ordinary ? "reliability-mark" : classes}"${attributes}>`;
    if (kind === "uptime" && ordinary) return `<span class=uptime-mark role="listitem"${attributes}></span>`;
    return `<span class="${classes}" role="listitem"${attributes}></span>`;
  }).join("");
  const subject = componentName ? `="${escapeHtml(componentName)}"` : "";
  return `<${tag} class="${prefix}-marks" role="list" aria-label="${escapeHtml(label)}" data-mark-bar${subject}>${items}</${tag}>`;
}

/** The labelled ends under a bar, so a first-time reader knows which end is today; the figure sits between them. */
export function barEnds(oldest: string, figure: string) {
  return `<p class="bar-ends"><span class="bar-end">${escapeHtml(oldest)}</span>${figure}<span class="bar-end">Today</span></p>`;
}
