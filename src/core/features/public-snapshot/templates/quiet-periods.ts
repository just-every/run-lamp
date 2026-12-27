import { escapeHtml, REPORTING_DAYS } from "../format";
import { MAX_MARKS } from "../reliability";

const columns = { day: "d", month: "m", phone: "p" };
type Bar = keyof typeof columns;

/** A calendar belongs to a single live section, so a deferred refresh cannot
 * change the name of a focused mark. Only periods without a loss, a recorded
 * state or any notices can share a name. */
export class QuietPeriods {
  private names = new Map<string, { name: string; used: boolean }>();

  attributes(bar: Bar, index: number, name: string) {
    const id = columns[bar] + (index + 1);
    const first = this.names.get(id);
    // Keep a unique name on its own mark. The aria-hidden phone copy is
    // already labelled by the heatmap and needs only the column for touch.
    if (!first) {
      this.names.set(id, { name, used: bar === "phone" });
      if (bar !== "phone") return;
    } else {
      if (first.name !== name) return;
      first.used = true;
    }
    return bar === "phone" ? "" : ` aria-labelledby=${id}`;
  }

  markup() {
    const labels = [...this.names].map(([id, entry]) =>
      entry.used ? `<span id="${id}">${escapeHtml(entry.name)}</span>` : "").join("");
    return labels ? `<div class="mark-names">${labels}</div>` : "";
  }
}

// No dates or record text in the sheet. With scripting off, the same in-page
// name appears on hover or keyboard focus, including on the phone copy.
export function quietLabelStyles(phone: boolean) {
  const rules = (bar: Bar, count: number) => Array.from({ length: count }, (_, index) => {
    const id = columns[bar] + (index + 1);
    const mark = bar === "phone" ? `.up-bar>li:nth-child(${index + 1}):not([title])` : `li[aria-labelledby=${id}]`;
    return `[data-live]:has(${mark}:is(:focus-visible,:hover))>.mark-names>#${id}{display:block}`;
  }).join("");
  return `@media(scripting:none){${rules("day", REPORTING_DAYS)}${rules("month", MAX_MARKS)}${phone ? rules("phone", REPORTING_DAYS) : ""}}`;
}
