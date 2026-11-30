import { componentStateLabel } from "../../shared/component-state-label";
import type { ComponentState } from "../../shared/domain";

/** A mark's colour follows the share of its period that was lost, not whether a notice touched it: a one-minute
 *  blip in a quarter stays green, a long outage turns amber or red. Shares count weighted downtime minutes. */
export const HEALTHY_LOSS_SHARE = 0.001;
export const MAJOR_LOSS_SHARE = 0.01;

export type MarkTone = "good" | "minor" | "major" | "no-data";

export function markTone(lostMinutes: number | null, coverageMinutes: number): MarkTone {
  if (lostMinutes === null || coverageMinutes <= 0) return "no-data";
  const share = lostMinutes / coverageMinutes;
  return share <= HEALTHY_LOSS_SHARE ? "good" : share <= MAJOR_LOSS_SHARE ? "minor" : "major";
}

/** The share of the period that stayed up, rounded down like every other Lamp figure. */
export function upShare(lostMinutes: number, coverageMinutes: number) {
  return `${Math.max(0, Math.floor((100 - (lostMinutes / coverageMinutes) * 100) * 100) / 100).toFixed(2)}%`;
}

/** What a mark's period lost, and the worst state it reached when it lost any. */
export function lossDetail(lostMinutes: number, coverageMinutes: number, worst: ComponentState | null) {
  if (lostMinutes <= 0) return "No time lost";
  return `${upShare(lostMinutes, coverageMinutes)} up · ${lostText(lostMinutes)}${lostMinutes > 0 && worst ? ` · worst: ${componentStateLabel(worst)}` : ""}`;
}

export function lostText(minutes: number) {
  if (minutes <= 0) return "No time lost";
  if (minutes < 1) return "Under 1 min lost";
  const whole = Math.round(minutes);
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${hours ? `${hours} h${rest ? ` ${rest} min` : ""}` : `${whole} min`} lost (weighted)`;
}

const percent = (share: number) => `${(100 - share * 100).toFixed(1)}%`;
export const markToneNames: Record<MarkTone, string> = {
  good: `${percent(HEALTHY_LOSS_SHARE)} or more up`,
  minor: `${percent(MAJOR_LOSS_SHARE)} to ${percent(HEALTHY_LOSS_SHARE)} up`,
  major: `Under ${percent(MAJOR_LOSS_SHARE)} up`,
  "no-data": "No data",
};

/** The key beside the first bar: what each colour means and how to read a mark. */
export function markKey() {
  const tones = (["good", "minor", "major", "no-data"] as const).map(tone => `<li><i class="key-swatch ${tone}"></i>${markToneNames[tone]}</li>`).join("");
  return `<aside class="mark-key" aria-label="Key to the bars"><ul>${tones}</ul><p>Each bar runs from its oldest mark on the left to today on the right. Point at, tap or focus a mark for details.</p></aside>`;
}

export const markToneMethod = `A mark is green when ${percent(HEALTHY_LOSS_SHARE)} or more of its period was up, amber from ${percent(MAJOR_LOSS_SHARE)} to under ${percent(HEALTHY_LOSS_SHARE)}, and red below ${percent(MAJOR_LOSS_SHARE)}, counting weighted downtime; a notice alone does not colour a mark.`;
