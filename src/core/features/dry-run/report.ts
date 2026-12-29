import { lengthText, publicTime } from "../public-snapshot/format";
import type { Replay, ReplayedCase } from "./replay";
import { channelName, channelSummary, list, number } from "./audience";
import { dryRunReport, legacyDryRunReport, type DryRunAnswer, type DryRunCase, type DryRunInput, type DryRunReport, type DryRunScope, type Verdict } from "./schema";

const minute = 60_000;
const plural = (value: number, one: string, many = `${one}s`) => `${number(value)} ${value === 1 ? one : many}`;
/** The Business page that shows this answer takes sentences up to these lengths. Lamp's own page has them whole. */
const longest = { title: 160, side: 240 };
const fitted = (text: string, limit: number) => text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;
/** Keep the page verdict's first reason, then add whole notes as they fit. Lamp's own page has the rest. */
function fittedNotes([first, ...rest]: string[], limit: number) {
  const scope = "Page comparison only. Recipient overlap is unknown.";
  if (!first) return scope;
  return rest.reduce((text, note) => text.length + note.length < limit ? `${text} ${note}` : text, fitted(`${scope} ${first}`, limit));
}
const named = (names: string[]) => names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
const minutesBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / minute);

function judge(item: ReplayedCase, position: number, timezone: string, imported: boolean): DryRunCase {
  // What sits aside is a difference that decides nothing.
  const worse: string[] = [], unsure: string[] = [], improved: string[] = [], aside: string[] = [];
  const unknown = item.components.filter(component => !component.known).map(component => component.name);
  if (item.refused) worse.push(`Lamp would have refused ${item.visible ? "part of " : ""}this: ${item.refused}${item.components.length ? "" : " For a notice about everything, attach every component."}`);
  if (unknown.length) worse.push(`Lamp has no component named ${named(unknown)}. If Lamp only calls it something else, run this again with Lamp’s name.`);
  if (!item.refused && !item.visible) worse.push(`Lamp’s page would have shown nothing${item.components.length ? ", because it hides every component this names" : ""}.`);
  const unanswered = item.refused ? [] : item.rows.filter(row => row.old && !row.lamp);
  const progress = unanswered.filter(({ old }) => old!.status === "Update").length;
  // Only a reminder for the final window counts. One that went out before the work moved named another time.
  const final = (at: string) => !item.movedAt || at > item.movedAt;
  const reminders = (side: "old" | "lamp") => item.rows.flatMap(row => row[side]?.status === "Reminder" ? [row[side].at] : []);
  const theirs = reminders("old").find(final), ours = reminders("lamp").find(final), lostReminder = item.windowLost && reminders("old").some(at => !final(at));
  const other = unanswered.filter(({ old }) => old!.status !== "Update" && !(lostReminder && old!.status === "Reminder" && !final(old!.at)));
  if (progress) worse.push(`Lamp has no progress update for maintenance under way, so ${plural(progress, "update")} would not have appeared. An extension can include new wording.`);
  if (other.length) {
    const unreminded = !ours && other.some(({ old }) => old!.status === "Reminder");
    worse.push(`Lamp would have published nothing for: ${other.map(({ old }) => old!.status).join(", ")}.${unreminded ? " It reminds people 24 hours before the start, unless it announced or moved the work after that." : ""}`);
  }
  if (item.closedAt && item.visible) worse.push(`The old page closed this ${publicTime(item.closedAt, timezone)} without an update. Lamp keeps it open, and its components in trouble, until somebody publishes Resolved.`);
  // Compare what the pages can publish. A difference in counts cannot identify missed or additional recipients.
  if (item.datedBack.length) {
    const rule = "Backdated updates select no page channels. A backdated first update also clears page channels for later updates in this replay.";
    if (item.datedBack.some(at => item.assumed.includes(at))) unsure.push(`${rule} The old page’s notification choice is unknown.`);
    else aside.push(rule);
  }
  const quiet = item.rows.filter(({ old, lamp }) => old?.notified === false && lamp);
  if (quiet.length && item.visible) {
    if (item.kind === "incident") aside.push("Quiet updates select no page channels. Direct incident followers may still qualify for a live public update, including a correction.");
    else worse.push("The old page marked a maintenance notice quiet. Lamp has no per-notice switch for maintenance.");
  }
  const unrecorded = item.kind === "maintenance" && item.visible ? item.rows.filter(({ old, lamp }) => old && lamp && item.assumed.includes(old.at)).map(({ old }) => old!.status) : [];
  if (unrecorded.length) unsure.push(`Lamp cannot publish maintenance quietly, and the history does not say whether the old page told anyone of: ${unrecorded.join(", ")}.`);
  if (item.rows.some(({ old }) => old?.status === "Report" && old.reached.some(row => row.channel === "slack" || row.channel === "teams"))) {
    aside.push("Lamp offers email, webhook and SMS for post-incident reports. Slack and Teams are unavailable for reports.");
  }
  if (lostReminder) unsure.push("The old page reminded people before the work moved, and the history no longer says of what time. Nobody can tell whether Lamp would have reminded them of it too.");
  else if (item.windowLost) aside.push("The history does not say when the work was planned before it moved, so a reminder Lamp may have sent for that time is not counted.");
  const early = item.rows.find(({ old, lamp }) => !old && lamp?.status === "Reminder" && !final(lamp.at))?.lamp;
  if (early) aside.push(`The replay also schedules a reminder for ${publicTime(early.at, timezone)}, before the work moved.`);
  if (ours && !theirs && imported) aside.push("Lamp schedules a reminder the day before. The import does not keep whether the old page sent one.");
  // The old page may have had its reminder switched off, which Lamp cannot do.
  else if (ours && !theirs) aside.push("Lamp schedules a reminder the day before. The supplied history shows none. Lamp cannot switch it off. Which is better is for the owner to say.");
  if (ours && theirs && item.startsAt) {
    const [oldLead, lampLead] = [theirs, ours].map(at => minutesBetween(at, item.startsAt!));
    if (Math.abs(oldLead - lampLead) > 60) aside.push(`The old page reminded people ${lengthText(oldLead)} before the start, Lamp ${lengthText(lampLead)} before. Which is better is for the owner to say.`);
  }
  const started = item.rows.find(row => (row.lamp ?? row.old)!.status === "Started"), finished = item.rows.find(row => (row.lamp ?? row.old)!.status === "Completed");
  if (started?.lamp) {
    const late = started.old && minutesBetween(started.lamp.at, started.old.at);
    if (late === null) improved.push("Lamp would have announced the start. The history shows no start notice.");
    else if (late > 1) improved.push(`Lamp would have announced the start at the planned time. The old page did ${lengthText(late)} later.`);
  }
  if (finished?.lamp && finished.old && minutesBetween(finished.lamp.at, finished.old.at) > 1) {
    worse.push(`Lamp would have said Completed at the planned end, ${lengthText(minutesBetween(finished.lamp.at, finished.old.at))} before the old page did. Extend work that overruns, or turn Auto-complete off and complete it yourself.`);
  } else if (finished?.lamp && !finished.old) improved.push("Lamp would have announced the end. The history shows no completion notice.");
  if (item.endLost && imported) unsure.push("The old page wrote again while the work ran. The import does not keep whether that moved the end, and Lamp announces only a new end during the work.");
  else if (item.endLost && item.completes) unsure.push("The work got a new end while it ran, and the history does not say when it was to end before. Lamp says Completed at the planned end unless a person extends the work first, so nobody can tell whether it would have said so too early.");
  for (const { component, state, title } of item.wiped) {
    improved.push(`The old page showed ${component} as Operational before “${title}” was over. Lamp would have kept it at ${state}.`);
  }
  if (item.watched.length) unsure.push(`An alert rule here publishes trouble on ${named(item.watched)} by itself. This history holds no monitoring record, so nobody can tell whether Lamp would have published sooner, or twice.`);
  for (const { status, characters, limit } of item.tooLong) {
    unsure.push(`${status}: the message had ${number(characters)} characters and Lamp takes ${number(limit)}. A person would have had to shorten it first. Nobody can tell how late that makes it or what would be left out.`);
  }
  const better: Verdict = worse.length ? "old" : unsure.length ? "unknown" : improved.length ? "new" : "same";
  const { title, kind, at, components, visible, refused, rows } = item;
  return { title, kind, at, components, visible, refused, rows, number: position, better, notes: [...worse, ...unsure, ...improved, ...aside] };
}

function sideText(item: DryRunCase, side: "old" | "lamp", timezone: string, peak: string) {
  const notices = item.rows.flatMap(row => row[side] ?? []);
  if (!notices.length || (side === "lamp" && !item.visible)) return side === "old" ? "No notice in this history." : "No notice shown in the replay.";
  const names = side === "old" ? item.components : item.rows.find(row => row.lamp)!.lamp!.components;
  const where = names.length ? ` on ${named(names.map(({ name }) => name))}` : "";
  const [first, last] = [notices[0], notices.at(-1)!];
  const when = notices.length === 1 ? publicTime(first.at, timezone) : `${publicTime(first.at, timezone)} to ${publicTime(last.at, timezone)}`;
  return fitted(`${plural(notices.length, "notice")}. Peak per notice by channel — ${peak}. ${when}${where}.`, longest.side);
}

function measures(cases: DryRunCase[], scope: DryRunScope | null): DryRunAnswer["measures"] {
  if (!cases.length) return [];
  const shown = cases.filter(item => item.visible).length, rows = cases.flatMap(item => item.rows);
  const { sum, peak, copies } = channelSummary(rows, scope);
  return [
    { label: "Events shown on the page", old: number(cases.length), new: number(shown), better: scope ? shown === cases.length ? "same" : "old" : null },
    { label: "Notices shown on the page", old: number(rows.filter(row => row.old).length), new: number(cases.filter(item => item.visible).flatMap(item => item.rows.filter(row => row.lamp)).length), better: null },
    { label: "Peak per notice by channel", ...peak, better: null },
    { label: "Channel counts added across notices", ...sum, better: null },
    { label: "Modeled copies including component changes", old: "Unknown", new: number(copies), better: null },
  ];
}

const overlap = "Recipient overlap, unique people and delivery are unknown.";
const counts = "Equal counts can hide different recipients. One person can use several channels. Lamp counts each eligible page subscription once per notice, even with separate component copies. Missing old counts, including SMS, are unknown.";
const follows = "This model excludes direct incident follows. They can still qualify for live public updates, corrections and resolutions with all page channels cleared. A matching page copy replaces the direct copy for the same destination unless webhook formats differ.";
const omissions = "The replay cannot see off-page messages or link corrections to their originals. Before retiring a script, check its recipients, corrections and any missing, edited or deleted notices separately.";

/** The shared answer compares page behavior. Channel counts never decide a winner. */
export function compare(replayed: Replay, options: { period: DryRunInput["period"]; ranAt: string; timezone: string; page: string; scope: DryRunScope; smsCountries?: string }): { answer: DryRunAnswer; cases: DryRunCase[] } {
  const { scope } = options, imported = scope.history === "imported";
  const cases = replayed.cases.map((item, index) => judge(item, index + 1, options.timezone, imported));
  const won = <Side extends Verdict>(side: Side) => cases.filter((item): item is DryRunCase & { better: Side } => item.better === side);
  const old = won("old").toSorted((a, b) => Number(b.refused !== null) - Number(a.refused !== null));
  const lamp = won("new"), same = won("same");
  const undecided = won("unknown"), shown = cases.filter(item => item.visible).length;
  const planned = cases.filter(item => item.kind === "maintenance");
  const reminded = (side: "old" | "lamp") => number(planned.filter(item => item.rows.some(row => row[side]?.status === "Reminder")).length);
  // The worst cases come first, and a few of the others keep the list from hiding what went well.
  const picked = [...old.slice(0, Math.max(9, 12 - lamp.length - same.length)), ...lamp, ...same].slice(0, 12);
  const source = imported ? "retained imported history" : "supplied history";
  const history = imported
    ? "The replay uses retroactive updates and reports on imported incidents, plus imported maintenance records. It omits live incident updates and lacks original notification choices, reminders and earlier windows."
    : "Only the supplied events are replayed.";
  const results = [];
  if (old.length) results.push(`${old.length} favored the old page`);
  if (lamp.length) results.push(`${lamp.length} favored Lamp`);
  if (same.length) results.push(`${same.length} showed no difference`);
  const pause = scope.paused ? "Sending was paused at run time." : "Sending was not paused at run time.";
  const unconnected = scope.disconnected.length ? ` Disconnected at this run — ${scope.disconnected.map(channelName).join(", ")}.` : "";
  return { cases, answer: {
    basis: "replay", period: options.period, ran_at: options.ranAt, cases: cases.length,
    headline: cases.length
      ? `Lamp would have shown ${number(shown)} of ${plural(cases.length, "event")} in the ${source}. ${overlap}${results.length ? ` On page behavior alone, ${results.join(", ")}.` : ""}${undecided.length ? ` Nobody can tell for ${number(undecided.length)}: ${named(undecided.map(({ title }) => `“${title}”`))}.` : ""}${scope.paused ? ` ${pause}` : ""}${unconnected}`
      : `No matching events in the ${source}. This cannot establish whether anyone published or sent an update.`,
    measures: cases.length ? [
      ...measures(cases, scope),
      { label: "Modeled page subscriptions eligible at least once", old: "Unknown", new: list(replayed.eligible) || "0", better: null },
      { label: "Modeled page subscriptions at period end", old: number(replayed.oldAudience), new: number(replayed.lampAudience), better: null },
      ...(planned.length ? [{ label: "Maintenance windows with a reminder", old: imported ? "Not kept by the import" : reminded("old"), new: reminded("lamp"), better: null }] : []),
    ] : [],
    examples: picked.map(item => {
      const { peak } = channelSummary(item.rows, scope);
      return {
        at: item.at, title: fitted(item.title, longest.title),
        old: sideText(item, "old", options.timezone, peak.old), new: sideText(item, "lamp", options.timezone, peak.new),
        better: item.better, note: fittedNotes(item.notes, longest.side), url: `${options.page}#case-${item.number}`,
      };
    }),
    not_compared: [
      `${history} The period selects whole events, including their notices outside it.${replayed.outside ? ` ${plural(replayed.outside, "other event")} outside the period provided context only.` : ""} ${omissions}`,
      `${counts}${replayed.estimated ? " Estimates use subscription groups where notice counts are absent." : ""}${replayed.assumed ? ` For ${plural(replayed.assumed, "update")} the history does not say whether anyone was told. The replay assumes notifications were selected.` : ""}`,
      `${scope.subscriptions === "current" ? "The model uses the active page subscriptions and preferences at run time throughout the period. Historical joins and departures are unknown." : "The model uses supplied groups with default preferences. Only supplied join and leave times change membership."}${replayed.disconnected.length ? ` Excluded at period end on disconnected channels — ${list(replayed.disconnected)}.` : ""}${replayed.unshown ? ` ${plural(replayed.unshown, "subscription")} excluded at period end because no selected component is visible.` : ""}`,
      `${follows} ${pause} A pause blocks sending to both groups. Waiting messages are suppressed on resume. Past pauses are unknown.`,
      `Lamp models eligibility before dispatch under the rules at run time. It assumes an operator selects all connected page channels for live incident updates unless marked quiet. An agent omits page SMS and needs an operator if a direct follow requires a text.${options.smsCountries ? ` SMS assumes consent and an eligible number in ${options.smsCountries}.` : ""} This run sent nothing. It cannot compare alert timing, wording or page and feed readers.`,
      ...(undecided.length ? [`${undecided.slice(0, 3).map(({ title, notes }) => `Nobody can tell for “${fitted(title, longest.title)}”. ${notes[0]}`).join(" ")}${undecided.length > 3 ? ` The page explains ${number(undecided.length - 3)} more.` : ""}`] : []),
    ],
    url: options.page,
  } };
}

/** Older verdicts and prose included inferred overlaps. Keep the recorded rows
 * and anchors without rerunning under today's settings or rewriting the blob. */
export function readReport(value: unknown): DryRunReport {
  if (value && typeof value === "object" && "scope" in value) return dryRunReport.parse(value);
  const saved = legacyDryRunReport.parse(value);
  const cases = saved.cases.map((item): DryRunCase => ({
    ...item, better: "unknown", notes: item.refused ? [item.refused] : [],
    rows: item.rows.map(({ old, lamp }) => ({ old: old && { ...old, notified: old.notified === false ? false : null }, lamp })),
  }));
  return { ...saved, scope: null, cases, answer: {
    ...saved.answer, headline: `Earlier dry run with ${plural(cases.length, "saved event")}. ${overlap}`,
    measures: measures(cases, null), examples: [],
    not_compared: [
      "This run did not retain the history source, subscription source or sending pause. It combined assumptions with notification choices and dropped zero counts. Its original verdicts cannot be verified.",
      counts, follows, "A subscriber pause stops sending to both groups. Modeled eligibility gives no evidence of dispatch.", omissions,
    ],
  } };
}
