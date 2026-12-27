import { escapeHtml } from "./format";
import type { MarkTone } from "./mark-tone";
import { noticeDetails, type MarkNotice } from "./mark-notices";

/** One mark as every bar draws it: its colour, the period it covers, what that period lost, and what was reported. */
export interface MarkView {
  tone: MarkTone;
  period: string;
  detail: string;
  notices: MarkNotice[];
  hasLoss: boolean;
}

/** Store a quiet period's name once. A native title names a list item, and CSS can show an aria-label
 * without script. Losses (even without a visible notice) and notices keep both ways to read the details. */
export function markAttributes(summary: string, { notices, hasLoss }: Pick<MarkView, "notices" | "hasLoss">,
  timezone: string, now: number, position: "earlier" | "newest" | "copy", quietName: "aria-label" | "title" = "aria-label") {
  const { spoken, attribute } = noticeDetails(notices, timezone, now);
  const label = escapeHtml(summary + spoken);
  if (position === "copy") return ` title="${label}"${attribute}`;
  const focus = position === "newest" ? ' tabindex="0"' : "";
  if (!hasLoss && !notices.length) return `${focus} ${quietName}="${label}"`;
  return `${focus} aria-label="${label}" title="${label}"${attribute}`;
}

/** A page already open can receive new bars while still running the previous script. Keep its span targets
 * on the daily record and the page overview. Repeated component and group histories use native list items. */
export function markBar(kind: "uptime" | "overview" | "reliability", label: string, marks: readonly MarkView[], timezone: string, now: number) {
  const prefix = kind === "uptime" ? "uptime" : "reliability";
  const tag = kind === "reliability" ? "ol" : "div";
  const last = marks.length - 1;
  const items = marks.map((mark, index) => {
    const attributes = markAttributes(`${mark.period}: ${mark.detail}`, mark, timezone, now,
      index === last ? "newest" : "earlier", kind === "reliability" ? "title" : "aria-label");
    const ordinary = mark.tone === "good" && index !== last && !mark.hasLoss && !mark.notices.length;
    const classes = `${prefix}-mark ${mark.tone}`;
    if (kind === "reliability") return `<li class="${ordinary ? "reliability-mark" : classes}"${attributes}>`;
    if (kind === "uptime" && ordinary) return `<span class=uptime-mark role="listitem"${attributes}></span>`;
    return `<span class="${classes}" role="listitem"${attributes}></span>`;
  }).join("");
  return `<${tag} class="${prefix}-marks" role="list" aria-label="${escapeHtml(label)}" data-mark-bar>${items}</${tag}>`;
}

/** The labelled ends under a bar, so a first-time reader knows which end is today; the figure sits between them. */
export function barEnds(oldest: string, figure: string) {
  return `<p class="bar-ends"><span class="bar-end">${escapeHtml(oldest)}</span>${figure}<span class="bar-end">Today</span></p>`;
}
