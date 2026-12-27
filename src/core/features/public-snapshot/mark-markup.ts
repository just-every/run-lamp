import { escapeHtml } from "./format";
import type { MarkContext } from "./reliability-markup";
import type { MarkTone } from "./mark-tone";
import { noticeDetails, type MarkNotice } from "./mark-notices";

type BarKind = "uptime" | "overview" | "reliability";

// Neither a notice nor weighted loss alone tells us how long this component was Down.
function dailyNoticeGuide(hasTimes: boolean) {
  const record = hasTimes ? "Use the daily record for time Down." : "This day shows weighted loss without a breakdown by state.";
  return `${record} Notices keep their wording even if the record changes. Duration and peak refer to the whole incident`;
}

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
  const daily = kind === "uptime" || kind === "compact";
  const times = recorded ? `Recorded time · ${recorded}` : "";
  // Older tabs read the first two lines. Reserve the second for state times even when only loss is known.
  const lines = [summary];
  if (daily && notices.length) lines.push(times, dailyNoticeGuide(Boolean(times)));
  else if (times) lines.push(times);
  const label = escapeHtml(lines.join("\n") + spoken);
  if (position === "copy") return ` title="${label}"${attribute}`;
  const focus = position === "newest" ? ' tabindex="0"' : "";
  const quietName = kind === "reliability" ? "title" : "aria-label";
  if (!hasLoss && !notices.length && !recorded) return `${focus} ${quietName}="${label}"`;
  // A compact mark with no notices can keep its short name and a separate description.
  const name = kind === "compact" && times && !notices.length
    ? `aria-label="${escapeHtml(summary)}" aria-description="${escapeHtml(times)}"`
    : `aria-label="${label}"`;
  return `${focus} title="${label}"${attribute} ${name}`;
}

/** Native list items supply the role and end tag. Keep the Default and Calm
 * class names and literal names for tabs still using the previous assets. */
export function markBar(kind: BarKind, label: string, marks: readonly MarkView[], context: MarkContext, componentName?: string) {
  const prefix = kind === "uptime" ? "uptime" : "reliability";
  const tag = kind === "overview" ? "div" : "ol";
  const last = marks.length - 1;
  const items = marks.map((mark, index) => {
    const ordinary = mark.tone === "good" && !mark.hasLoss && !mark.notices.length && !mark.recorded;
    const summary = `${mark.period}: ${mark.detail}`;
    const position = index === last ? "newest" : "earlier";
    if (kind !== "overview" && ordinary && position === "earlier") {
      if (kind === "uptime") return `<li title="${escapeHtml(summary)}" class=uptime-mark>`;
      const shared = context.quiet?.attributes("month", index, summary);
      return shared ? `<li${shared}>` : `<li class=reliability-mark title="${escapeHtml(summary)}">`;
    }
    const attributes = markAttributes(summary, mark, context.timezone, context.now, position, kind);
    const classes = `${prefix}-mark ${mark.tone}`;
    if (kind === "overview") return `<span class="${classes}" role="listitem"${attributes}></span>`;
    return `<li class="${classes}"${attributes}>`;
  }).join("");
  const subject = componentName ? `="${escapeHtml(componentName)}"` : "";
  return `<${tag} class="${prefix}-marks" role="list" aria-label="${escapeHtml(label)}" data-mark-bar${subject}>${items}</${tag}>`;
}

/** The labelled ends under a bar, so a first-time reader knows which end is today; the figure sits between them. */
export function barEnds(oldest: string, figure: string) {
  return `<p class="bar-ends"><span class="bar-end">${escapeHtml(oldest)}</span>${figure}<span class="bar-end">Today</span></p>`;
}
