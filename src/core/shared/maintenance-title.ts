const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH = `(${MONTHS.map(month => month === "may" ? month : month === "september" ? "sep(?:t(?:ember)?)?" : `${month.slice(0, 3)}(?:${month.slice(3)})?`).join("|")})`;
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?";
const CLOCK = /(?<![\w:.])(?:(\d{1,2})[:h](\d{2})(?:\s*([ap])\.?m\b\.?)?|(\d{1,2})(?:\.(\d{2}))?\s*([ap])\.?m\b\.?|(noon|midnight)\b)(?![\d:])/gi;
const DATE = new RegExp(`\\b(?:(\\d{4})-(\\d{2})-(\\d{2})|${DAY}\\s+(?:of\\s+)?${MONTH}|${MONTH}\\s+${DAY})\\b`, "gi");
const WEEKDAY = /\b(?:sun|mon|tues|wednes|thurs|fri|satur)day\b/gi;

/** The start and end as a clock on the page's wall, and in UTC, shows them. */
function boundaries(instants: string[], timezone: string) {
  return [timezone, "UTC"].flatMap(timeZone => instants.map(instant => {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, month: "numeric", day: "numeric", weekday: "long", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(instant));
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(entry => entry.type === type)!.value;
    return { minutes: Number(part("hour")) * 60 + Number(part("minute")), day: `${Number(part("month"))}-${Number(part("day"))}`, weekday: part("weekday").toLowerCase() };
  }));
}

/** A person wrote the title, so Lamp never rewrites it. This names each time or
 * day in it that is neither the start nor the end of the window as it is now. */
export function staleTitleTimes(title: string, window: { startsAt: string; endsAt: string }, timezone: string): string[] {
  const edges = boundaries([window.startsAt, window.endsAt], timezone);
  const stale: Array<{ at: number; words: string }> = [];
  const check = (match: RegExpMatchArray, current: boolean) => { if (!current) stale.push({ at: match.index!, words: match[0] }); };
  for (const match of title.matchAll(CLOCK)) {
    const [, hourText, minuteText, suffix, shortHour, shortMinute, shortSuffix, word] = match;
    const half = (suffix ?? shortSuffix)?.toLowerCase();
    const hour = word ? (word.toLowerCase() === "noon" ? 12 : 0) : Number(hourText ?? shortHour);
    const minute = Number(minuteText ?? shortMinute ?? 0);
    if (hour > (half ? 12 : 24) || minute > 59) continue;
    const minutes = ((half ? hour % 12 + (half === "p" ? 12 : 0) : hour) * 60 + minute) % 1440;
    // "5:30" without am or pm may mean either half of the day.
    const either = !half && !word && hour >= 1 && hour <= 12 && !hourText!.startsWith("0");
    check(match, edges.some(edge => edge.minutes === minutes || either && edge.minutes % 720 === minutes % 720));
  }
  for (const match of title.matchAll(DATE)) {
    const [, , isoMonth, isoDay, dayBefore, monthAfter, monthBefore, dayAfter] = match;
    // "Step 2 may slow logins" is no date.
    if (monthAfter === "may" || monthBefore === "may") continue;
    const name = (monthAfter ?? monthBefore)?.slice(0, 3).toLowerCase();
    const month = name ? MONTHS.findIndex(entry => entry.startsWith(name)) + 1 : Number(isoMonth);
    check(match, edges.some(edge => edge.day === `${month}-${Number(isoDay ?? dayBefore ?? dayAfter)}`));
  }
  for (const match of title.matchAll(WEEKDAY)) check(match, edges.some(edge => edge.weekday === match[0].toLowerCase()));
  return [...new Set(stale.sort((left, right) => left.at - right.at).map(entry => entry.words.trim()))];
}

/** What the person or agent who moved the window is told, or null when the title names no other time. */
export function staleTitleWarning(title: string, window: { startsAt: string; endsAt: string }, timezone: string): string | null {
  const times = staleTitleTimes(title, window, timezone);
  return times.length ? `The title still says ${times.map(time => `“${time}”`).join(" and ")}, which is not when this work now starts or ends. Customers read the title as written.` : null;
}
