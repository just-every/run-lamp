import { componentStateLabel } from "../../shared/component-state-label";
import { groupComponentsByHeading } from "../../shared/component-order";
import { DAY, escapeHtml, timestamp } from "./format";
import { markKey, markToneMethod } from "./mark-tone";
import { statePill } from "./record-markup";
import { allTimeOverview, componentAllTime, groupAllTime, reliabilityMethod } from "./reliability-markup";
import type { PublicSnapshotModel } from "./renderer";
import { statuspageUptimeMarkup, uptimeMarkup } from "./uptime";
import { uptimeMethod } from "./uptime-method";

/** The default page's Components section: the key, the all-time bar, each group and component with its 90-day bar,
 *  where the record starts and how the figures are worked out. */
function componentMarkup(component: PublicSnapshotModel["visibleComponents"][number], model: PublicSnapshotModel, heading: "h3" | "h4") {
  return `<article class="component"><div class="component-name"><${heading}>${escapeHtml(component.name)}</${heading}>${statePill(component.state, "component-state", componentStateLabel(component.state))}${component.description ? `<details class="component-description"><summary>About ${escapeHtml(component.name)}</summary><p>${escapeHtml(component.description)}</p></details>` : ""}${component.note ? `<p class="component-note">${escapeHtml(component.note)}</p>` : ""}</div><div class="component-status">${uptimeMarkup(component, model.marks, Date.parse(model.generatedAt) - model.theme.historyDays * DAY)}${componentAllTime(model, component)}${statuspageUptimeMarkup(component.statuspageUptime)}</div></article>`;
}

/** Where the page's record starts: the all-time bar and every figure count from there, never from before it. */
function recordSince(model: PublicSnapshotModel) {
  const since = model.reliability.page?.since;
  return since ? `<p class="availability-since">This page's record starts ${timestamp(since, model.settings.timezone)}.</p>` : "";
}

export function componentHealthMarkup(model: PublicSnapshotModel) {
  const { visibleComponents: components, settings } = model;
  // Groups and ungrouped components in one public order; an ungrouped component stands on its own, with no heading.
  const charts = groupComponentsByHeading(components).map(([heading, values]) => {
    const rows = values.map((component) => componentMarkup(component, model, heading === null ? "h3" : "h4")).join("");
    if (heading === null) return `<div class="component-group">${rows}</div>`;
    const groupId = values[0]?.groupId ?? null;
    const description = values[0]?.groupDescription;
    const about = description ? `<p>${escapeHtml(description)}</p>` : "";
    const group = groupAllTime(model, groupId, heading);
    return model.theme.groupsCollapsed ? `<details class="component-group"><summary>${escapeHtml(heading)}</summary>${about}${group}${rows}</details>` : `<section class="component-group">${group ? `<div class="group-head"><h3>${escapeHtml(heading)}</h3>${group}</div>` : `<h3>${escapeHtml(heading)}</h3>`}${about}${rows}</section>`;
  }).join("");
  // A page with no visible components has no components section at all.
  if (!charts) return "";
  const method = `<p>Days run midnight to midnight in ${escapeHtml(settings.timezone)}. ${escapeHtml(uptimeMethod(model.theme.historyDays, model.policies))} ${escapeHtml(reliabilityMethod)} ${escapeHtml(markToneMethod)}</p>`;
  return `<section class="component-health" aria-labelledby="components-title"><header class="section-heading"><h2 id="components-title">Components</h2></header>${markKey()}<div class="availability-charts">${allTimeOverview(model.reliability, model.marks)}${charts}</div>${recordSince(model)}<div class="availability-foot"><details class="availability-method"><summary>How availability is calculated</summary>${method}</details></div></section>`;
}
