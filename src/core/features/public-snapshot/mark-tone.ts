
import { MINUTE } from "./format";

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

// A half-weight millisecond is the smallest built-in loss. Recover those exact durations from
// the public minute values only when they round-trip, preserving other policy weights.
export function milliseconds(minutes: number) {
  const ms = minutes * MINUTE;
  const exact = Math.round(ms * 2) / 2;
  return exact / MINUTE === minutes ? exact : ms;
}

/** Rounding loss up to a hundredth floors uptime, even when the loss is very small. */
export function upShare(lostMinutes: number, coverageMinutes: number) {
  const hundredths = 10_000 - Math.ceil(milliseconds(lostMinutes) * 10_000 / milliseconds(coverageMinutes));
  return `${(Math.max(0, hundredths) / 100).toFixed(2)}%`;
}

/** What a mark's period lost, in the page's own words: the share that was up. What happened is in its notices. */
export function lossDetail(lostMinutes: number, coverageMinutes: number) {
  return lostMinutes <= 0 ? "No time lost" : `${upShare(lostMinutes, coverageMinutes)} up`;
}

/** A mark for time the page holds no record of: before a component was added, or before the page's record starts. */
export const NO_RECORD = "No record yet";

const percent = (share: number) => `${(100 - share * 100).toFixed(1)}%`;
export const markToneNames: Record<MarkTone, string> = {
  good: `${percent(HEALTHY_LOSS_SHARE)} or more up`,
  minor: `${percent(MAJOR_LOSS_SHARE)} to ${percent(HEALTHY_LOSS_SHARE)} up`,
  major: `Under ${percent(MAJOR_LOSS_SHARE)} up`,
  "no-data": NO_RECORD,
};

/** The key beside the first bar: what each colour means and how to read a mark. */
export function markKey() {
  const tones = (["good", "minor", "major", "no-data"] as const).map(tone => `<li><i class="key-swatch ${tone}"></i>${markToneNames[tone]}</li>`).join("");
  return `<aside class="mark-key" aria-label="Key to the bars"><ul>${tones}</ul><p>Each bar runs from its oldest mark on the left to today on the right. Point at, tap or focus a mark for details.</p></aside>`;
}

export const markToneMethod = `A mark is green when ${percent(HEALTHY_LOSS_SHARE)} or more of its period was up, amber from ${percent(MAJOR_LOSS_SHARE)} to under ${percent(HEALTHY_LOSS_SHARE)}, and red below ${percent(MAJOR_LOSS_SHARE)}, counting lost time as above; a notice alone does not colour a mark. Grey means no record for that time.`;
