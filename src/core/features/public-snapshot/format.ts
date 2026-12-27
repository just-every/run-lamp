import { zoneLabel, zoneOffset } from "../../shared/timezone-label";
export const MINUTE = 60_000;

export const DAY = 86_400_000;
export const REPORTING_DAYS = 90;

export function zonedFormatter(locale: string, options: Intl.DateTimeFormatOptions) {
  let zone: string | undefined;
  let formatter: Intl.DateTimeFormat | undefined;
  return (timezone: string) => {
    if (!formatter || zone !== timezone) {
      formatter = new Intl.DateTimeFormat(locale, { ...options, timeZone: timezone });
      zone = timezone;
    }
    return formatter;
  };
}

const dateTimeFormatter = zonedFormatter("en-US", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const dateLabelFormatter = zonedFormatter("en-US", { month: "short", day: "numeric" });
const dayKeyFormatter = zonedFormatter("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" });
const midnightFormatter = zonedFormatter("en-US", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}

function xmlSafe(value: string) {
  let result = "";
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    // XML 1.0 excludes these controls. Preserve valid surrogate pairs and
    // drop unpaired code units so operator prose cannot corrupt Atom.
    if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) continue;
    if (code >= 0xd800 && code <= 0xdbff) {
      const following = value.charCodeAt(index + 1);
      if (following < 0xdc00 || following > 0xdfff) continue;
      result += value[index] + value[index + 1];
      index += 1;
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) continue;
    result += value[index];
  }
  return result;
}

export function escapeXml(value: string) {
  return escapeHtml(xmlSafe(value));
}

function validDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("A public timestamp is invalid.");
  return date;
}

// "Oct 9, 2026, 13:12", built from the formatter's parts: engines join a date and a time with different words (V8
// writes "Oct 9, 2026, 13:12", Safari's WebKit "Oct 9, 2026 at 13:12"), and the same instant must read the same
// wherever it is formatted, or a page rendered on the server and hydrated in a browser no longer matches itself.
function dateTimeText(date: Date, timezone: string) {
  const parts = dateTimeFormatter(timezone).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value;
  return `${part("month")} ${part("day")}, ${part("year")}, ${part("hour")}:${part("minute")}`;
}

/** Technical timestamp for delivery and feeds. */
export function formatTime(value: string, timezone: string) {
  const date = validDate(value);
  return `${dateTimeText(date, timezone)} ${zoneOffset(timezone, date)}`;
}

export function formatPageTime(value: string, timezone: string) {
  return `${dateTimeText(validDate(value), timezone)} ${zoneLabel(timezone)}`;
}

const UNIVERSAL_ZONES = ["UTC", "Etc/UTC", "Etc/GMT", "GMT", "Etc/GMT0", "GMT0"];

/** The exact offset as the public page writes it beside a time: "UTC", "UTC+11", "UTC+5:30", "UTC-3". */
function pageOffset(timezone: string, at: Date) {
  return zoneOffset(timezone, at).replace(/^UTC([+-])0?(\d{1,2}):(\d{2})$/, (_, sign: string, hours: string, minutes: string) => hours === "0" && minutes === "00" ? "UTC" : `UTC${sign}${hours}${minutes === "00" ? "" : `:${minutes}`}`);
}

/** Every time on the public page reads one way: "Nov 18, 2025, 12:07 UTC" (or "… 23:07 UTC+11"), the exact offset
 *  beside the time, so no time needs a fold-out to say which clock it is on. */
export function publicTime(value: string, timezone: string) {
  const date = validDate(value);
  return `${dateTimeText(date, timezone)} ${pageOffset(timezone, date)}`;
}

/** The absolute time behind an alternate template's relative "Updated 2 minutes ago" (PAGE-009, RL-1). */
export function timestampDetails(timezone: string, ...entries: Array<[label: string, instant: string]>) {
  return `<details class="time-details"><summary>Time details</summary>${entries.map(([label, instant]) =>
    `<div>${escapeHtml(label)}: <time datetime="${escapeHtml(instant)}">${escapeHtml(publicTime(instant, timezone))}</time></div>`).join("")}</details>`;
}

/** The page's zone as its foot names it: "UTC", or the city's time for a zone with seasons. */
export function pageZoneName(timezone: string) {
  return UNIVERSAL_ZONES.includes(timezone) ? "UTC" : zoneLabel(timezone);
}

export function timestamp(value: string, timezone: string) {
  return `<time datetime="${escapeHtml(value)}" data-local-time>${escapeHtml(publicTime(value, timezone))}</time>`;
}

export function dateLabel(value: string, timezone: string) {
  return dateLabelFormatter(timezone).format(validDate(value));
}

/** How long something lasted, as the page says it everywhere: "under a minute", "2 min", "4 h 58 min", "3 days 2 h 20 min". */
export function lengthText(minutes: number) {
  if (minutes < 1) return "under a minute";
  const whole = Math.round(minutes);
  if (whole < 60) return `${whole} min`;
  if (whole < 48 * 60) return `${Math.floor(whole / 60)} h${whole % 60 ? ` ${whole % 60} min` : ""}`;
  const hours = Math.floor(whole / 60) % 24;
  return `${Math.floor(whole / (24 * 60))} days${hours ? ` ${hours} h` : ""}${whole % 60 ? ` ${whole % 60} min` : ""}`;
}

export function durationText(startsAt: string, endsAt: string) {
  return lengthText(Math.max(0, (validDate(endsAt).getTime() - validDate(startsAt).getTime()) / MINUTE));
}

export function stateClass(state: string) {
  return state.toLowerCase().replaceAll(" ", "-");
}

export function dayKey(value: number, timezone: string) {
  const parts = dayKeyFormatter(timezone).formatToParts(value);
  const part = (kind: string) => parts.find((entry) => entry.type === kind)?.value ?? "00";
  return `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}`;
}

export function addCalendarDays(day: string, amount: number) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + amount)).toISOString().slice(0, 10);
}

// Every component's marks use the same boundaries. Keep a bounded working set across the page and its reports.
const dayStarts = new Map<string, number>();

/** First instant of a local date, or the next date's start when the entire date was skipped. */
export function localMidnight(day: string, timezone: string) {
  const key = `${timezone}/${day}`;
  const cached = dayStarts.get(key);
  if (cached !== undefined) return cached;
  const nominal = Date.parse(`${day}T00:00:00Z`);
  const start = UNIVERSAL_ZONES.includes(timezone) ? nominal : firstInstant(day, timezone, nominal);
  if (dayStarts.size >= 256) dayStarts.clear();
  dayStarts.set(key, start);
  return start;
}

function firstInstant(day: string, timezone: string, nominal: number) {
  // Start with the preceding offset to prefer the first of two midnights. Verify both sides:
  // even the offset at 00:00 UTC can already be the one in effect later in the local day.
  const before = nominal - DAY;
  const parts = midnightFormatter(timezone).formatToParts(before);
  const part = (kind: string) => Number(parts.find((entry) => entry.type === kind)?.value ?? 0);
  const offset = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second")) - before;
  const candidate = nominal - offset;
  if (dayKey(candidate - 1, timezone) < day && dayKey(candidate, timezone) >= day) return candidate;

  // An offset change can skip midnight. Find the date boundary directly, to the millisecond.
  let lower = before, upper = nominal + DAY;
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (dayKey(middle, timezone) < day) lower = middle + 1;
    else upper = middle;
  }
  return lower;
}

export function formatMaintenanceWindow(startsAt: string, endsAt: string, timezone: string) {
  const start = validDate(startsAt), end = validDate(endsAt);
  const universal = UNIVERSAL_ZONES.includes(timezone);
  const firstDay = dayKey(start.getTime(), timezone), lastDay = dayKey(end.getTime(), timezone);
  const crossesYear = firstDay.slice(0, 4) !== lastDay.slice(0, 4);
  const date = new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: crossesYear ? "numeric" : undefined });
  const clock = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "2-digit", minute: "2-digit", ...(universal ? { hourCycle: "h23" } as const : { hour12: true }) });
  // A single trailing offset misstates the start when the clocks change during the work.
  const firstOffset = pageOffset(timezone, start), lastOffset = pageOffset(timezone, end);
  const startText = `${date.format(start)}, ${clock.format(start)}${firstOffset === lastOffset ? "" : ` (${firstOffset})`}`;
  const zone = universal ? "UTC" : `${zoneLabel(timezone)} (${lastOffset})`;
  const endText = `${firstDay === lastDay ? "" : `${date.format(end)}, `}${clock.format(end)} ${zone}`;
  return { startText, endText };
}

export function maintenanceTimeRange(startsAt: string, endsAt: string, timezone: string) {
  const { startText, endText } = formatMaintenanceWindow(startsAt, endsAt, timezone);
  return `<time datetime="${escapeHtml(startsAt)}">${escapeHtml(startText)}</time> – <time datetime="${escapeHtml(endsAt)}">${escapeHtml(endText)}</time>`;
}
