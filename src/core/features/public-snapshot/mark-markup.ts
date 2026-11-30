import { escapeHtml } from "./format";
import type { MarkTone } from "./mark-tone";
import { noticesAttribute, noticesSpoken, type MarkNotice } from "./mark-notices";

/** One mark as every bar draws it: its colour, the period it covers, what that period lost, and what was reported. */
export interface MarkView {
  tone: MarkTone;
  period: string;
  detail: string;
  notices: MarkNotice[];
}

/** A bar of marks, oldest on the left. The newest mark takes the bar's one tab stop; the arrow keys move along the bar
 *  and the page script shows the pointed-at mark's details, read from the label each mark speaks without script:
 *  "<period>: <detail>[; <n> notices: <titles>]". The same words are each mark's title, so with scripts off a hover still
 *  reads the date and state; the page script drops a mark's title once its own details open. */
export function markBar(className: string, markClass: string, label: string, marks: readonly MarkView[], timezone: string, now: number) {
  const last = marks.length - 1;
  const items = marks.map((mark, index) => {
    const spoken = `${mark.period}: ${mark.detail}${noticesSpoken(mark.notices)}`;
    return `<span class="${markClass} ${mark.tone}" role="listitem"${index === last ? ' tabindex="0"' : ""} aria-label="${escapeHtml(spoken)}" title="${escapeHtml(spoken)}"${noticesAttribute(mark.notices, timezone, now)}></span>`;
  }).join("");
  return `<div class="${className}" role="list" aria-label="${escapeHtml(label)}" data-mark-bar>${items}</div>`;
}

/** The labelled ends under a bar, so a first-time reader knows which end is today; the figure sits between them. */
export function barEnds(oldest: string, figure: string) {
  return `<p class="bar-ends"><span class="bar-end">${escapeHtml(oldest)}</span>${figure}<span class="bar-end">Today</span></p>`;
}
