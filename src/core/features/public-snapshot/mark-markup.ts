import { escapeHtml } from "./format";
import type { MarkTone } from "./mark-tone";
import { noticeDetails, type MarkNotice } from "./mark-notices";

/** One mark as every bar draws it: its colour, the period it covers, what that period lost, and what was reported. */
export interface MarkView {
  tone: MarkTone;
  period: string;
  detail: string;
  notices: MarkNotice[];
}

/** Each layout keeps its own colours and period summary. The title and accessible name carry the same incident
 * details as the panel, including when script is off. Only the newest mark starts in the tab order. */
export function markItem(className: string, summary: string, notices: readonly MarkNotice[], timezone: string, now: number, position: "earlier" | "newest" | "copy") {
  const { spoken, attribute } = noticeDetails(notices, timezone, now);
  const label = escapeHtml(summary + spoken);
  if (position === "copy") return `<span class="${className}" title="${label}"${attribute}></span>`;
  return `<span class="${className}" role="listitem"${position === "newest" ? ' tabindex="0"' : ""} aria-label="${label}" title="${label}"${attribute}></span>`;
}

export function markBar(className: string, markClass: string, label: string, marks: readonly MarkView[], timezone: string, now: number) {
  const last = marks.length - 1;
  const items = marks.map((mark, index) => markItem(`${markClass} ${mark.tone}`, `${mark.period}: ${mark.detail}`,
    mark.notices, timezone, now, index === last ? "newest" : "earlier")).join("");
  return `<div class="${className}" role="list" aria-label="${escapeHtml(label)}" data-mark-bar>${items}</div>`;
}

/** The labelled ends under a bar, so a first-time reader knows which end is today; the figure sits between them. */
export function barEnds(oldest: string, figure: string) {
  return `<p class="bar-ends"><span class="bar-end">${escapeHtml(oldest)}</span>${figure}<span class="bar-end">Today</span></p>`;
}
