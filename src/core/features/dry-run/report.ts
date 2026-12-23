import { lengthText, publicTime } from "../public-snapshot/format";
import type { Replay, ReplayedCase } from "./replay";
import type { Better, ChannelCount, DryRunAnswer, DryRunCase, DryRunInput, DryRunRow, Verdict } from "./schema";

const minute = 60_000;
const channelNames: Record<string, string> = { email: "email", sms: "SMS", webhook: "webhook", slack: "Slack", teams: "Teams" };
const number = (value: number) => value.toLocaleString("en-US");
const plural = (value: number, one: string, many = `${one}s`) => `${number(value)} ${value === 1 ? one : many}`;
const list = (counts: ChannelCount[]) => counts.map(({ channel, count }) => `${number(count)} by ${channelNames[channel] ?? channel}`).join(", ");
const total = (counts: ChannelCount[]) => counts.reduce((sum, row) => sum + row.count, 0);
/** The Business page that shows this answer takes sentences up to these lengths. Lamp's own page has them whole. */
const longest = { title: 160, side: 240 };
const fitted = (text: string, limit: number) => text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;
/** Whole notes as far as they fit, so that no note breaks off before it says what it means. Lamp's own page has the rest. */
const fittedNotes = ([first, ...rest]: string[], limit: number) => rest.reduce((text, note) => text.length + note.length < limit ? `${text} ${note}` : text, fitted(first, limit));
const named = (names: string[]) => names.length > 4 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ");
const minutesBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / minute);

/** The people one event told: each channel's widest notice, since its later notices go to the same people. */
function widest(rows: DryRunRow[], counts: (row: DryRunRow) => ChannelCount[]) {
  const people = new Map<string, number>();
  for (const { channel, count } of rows.flatMap(counts)) people.set(channel, Math.max(people.get(channel) ?? 0, count));
  return [...people].map(([channel, count]) => ({ channel, count }));
}
const oldReached = (row: DryRunRow) => row.old?.reached ?? [];
const lampReached = (row: DryRunRow) => row.lamp?.reached ?? [];
const missed = (item: DryRunCase) => total(widest(item.rows, row => row.missed));
const told = (item: DryRunCase, side: "old" | "lamp") => widest(item.rows, side === "old" ? oldReached : lampReached);
/** How many of the people the old page told about this event Lamp would have told about it too. */
const kept = (item: DryRunCase) => total(told(item, "old").map(({ channel, count }) => ({ channel, count: Math.min(count, told(item, "lamp").find(row => row.channel === channel)?.count ?? 0) })));

function judge(item: ReplayedCase, position: number, disconnected: string[], timezone: string, imported: boolean): DryRunCase {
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
  if (progress) worse.push(`Lamp has no progress update for maintenance under way, so ${plural(progress, "update")} would not have appeared. Extending the work with new wording does tell people.`);
  if (other.length) {
    const unreminded = !ours && other.some(({ old }) => old!.status === "Reminder");
    worse.push(`Lamp would have published nothing for: ${other.map(({ old }) => old!.status).join(", ")}.${unreminded ? " It reminds people 24 hours before the start, unless it announced or moved the work after that." : ""}`);
  }
  if (item.closedAt && item.visible) worse.push(`The old page closed this ${publicTime(item.closedAt, timezone)} without an update. Lamp keeps it open, and its components in trouble, until somebody publishes Resolved.`);
  // A channel nobody has connected yet would decide every event alike, so the headline says it once.
  // It still decides an event that Lamp would have told nobody about.
  const heard = item.rows.some(row => row.lamp?.reached.length);
  const missing = item.rows.map(row => ({ ...row, missed: heard ? row.missed.filter(({ channel }) => !disconnected.includes(channel)) : row.missed })).filter(row => row.lamp && row.missed.length);
  const history = item.rows.every(({ old }) => !old || old.status === "Report" || item.datedBack.includes(old.at));
  const rule = `Lamp sends no notice of an update that is dated back${history ? ", nor of any update of an incident whose first one was" : ""}.`;
  // Lamp keeps these quiet, and the history does not say that the old page did not.
  const doubtful = missing.filter(({ old }) => item.datedBack.includes(old!.at) && item.assumed.includes(old!.at)), lost = missing.filter(row => !doubtful.includes(row));
  if (doubtful.length && item.visible) unsure.push(`${rule} The history does not say whether the old page told anyone of: ${doubtful.map(({ lamp }) => lamp!.status).join(", ")}.`);
  if (lost.length && item.visible) {
    const most = lost.reduce((left, right) => total(right.missed) > total(left.missed) ? right : left);
    const without = most.missed.filter(({ channel }) => !channelNames[channel]).map(({ channel }) => channel);
    worse.push(`${most.lamp!.status}: the old page told more people, ${list(most.missed)}.${without.length ? ` Lamp has no ${named(without)} channel.` : ""}`);
    const post = lost.find(row => row.lamp!.status === "Report")?.missed.filter(({ channel }) => channel === "slack" || channel === "teams") ?? [];
    if (post.length) worse.push(`Lamp sends a report by email, webhook and SMS, not to ${named(post.map(({ channel }) => channelNames[channel]))}.`);
    const silenced = lost.filter(({ old }) => item.datedBack.includes(old!.at)).map(({ lamp }) => lamp!.status);
    if (silenced.length) worse.push(`${rule} Here people would have missed: ${silenced.join(", ")}. Publish it at the present time and they hear of it.`);
  }
  const widerWhere = (fits: (old: NonNullable<DryRunRow["old"]>) => boolean) => item.rows.filter(row => row.old && fits(row.old) && row.extra.length)
    .toSorted((left, right) => total(right.extra) - total(left.extra));
  // Telling people more than the old page chose to is not an improvement.
  // The two reminders go out at different times, so a wider one is a difference and not an advantage.
  const quiet = widerWhere(old => !old.notified), wider = widerWhere(old => old.notified && old.status !== "Reminder").at(0), reminded = widerWhere(old => old.notified && old.status === "Reminder").at(0);
  if (quiet.length) {
    const statuses = item.rows.filter(row => quiet.includes(row)).map(row => row.old!.status).join(", ");
    worse.push(`${statuses}: the old page chose to tell nobody. Lamp cannot publish maintenance quietly, so it would have told ${list(quiet[0].extra)}.`);
  }
  const unrecorded = item.kind === "maintenance" && item.visible ? item.rows.filter(({ old, lamp }) => old && lamp?.reached.length && item.assumed.includes(old.at)).map(({ old }) => old!.status) : [];
  if (unrecorded.length) unsure.push(`Lamp cannot publish maintenance quietly, and the history does not say whether the old page told anyone of: ${unrecorded.join(", ")}.`);
  if (wider) improved.push(`${wider.old!.status}: Lamp would have told more people, ${list(wider.extra)}.`);
  if (reminded) aside.push(`Lamp’s reminder would also have gone to ${list(reminded.extra)}.`);
  if (lostReminder) unsure.push("The old page reminded people before the work moved, and the history no longer says of what time. Nobody can tell whether Lamp would have reminded them of it too.");
  else if (item.windowLost) aside.push("The history does not say when the work was planned before it moved, so a reminder Lamp may have sent for that time is not counted.");
  const early = item.rows.find(({ old, lamp }) => !old && lamp?.status === "Reminder" && !final(lamp.at))?.lamp;
  if (early) aside.push(`Lamp would also have reminded people ${publicTime(early.at, timezone)}, before the work moved.`);
  if (ours && !theirs && imported) aside.push("Lamp would have sent a reminder the day before. The import does not keep whether the old page sent one.");
  // The old page may have had its reminder switched off, which Lamp cannot do.
  else if (ours && !theirs) aside.push("Lamp would have sent a reminder the day before, and the old page sent none. Lamp cannot switch it off. Which is better is for the owner to say.");
  if (ours && theirs && item.startsAt) {
    const [oldLead, lampLead] = [theirs, ours].map(at => minutesBetween(at, item.startsAt!));
    if (Math.abs(oldLead - lampLead) > 60) aside.push(`The old page reminded people ${lengthText(oldLead)} before the start, Lamp ${lengthText(lampLead)} before. Which is better is for the owner to say.`);
  }
  const started = item.rows.find(row => (row.lamp ?? row.old)!.status === "Started"), finished = item.rows.find(row => (row.lamp ?? row.old)!.status === "Completed");
  if (started?.lamp) {
    const late = started.old && minutesBetween(started.lamp.at, started.old.at);
    if (late === null) improved.push("Lamp would have announced the start. The old page did not.");
    else if (late > 1) improved.push(`Lamp would have announced the start at the planned time. The old page did ${lengthText(late)} later.`);
    else if (late < -1) worse.push(`Lamp would have announced the start at the planned time, ${lengthText(-late)} after the old page.`);
  }
  if (finished?.lamp && finished.old && minutesBetween(finished.lamp.at, finished.old.at) > 1) {
    worse.push(`Lamp would have said Completed at the planned end, ${lengthText(minutesBetween(finished.lamp.at, finished.old.at))} before the old page did. Extend work that overruns, or turn Auto-complete off and complete it yourself.`);
  } else if (finished?.lamp && !finished.old) improved.push("Lamp would have announced the end. The old page did not.");
  if (item.endLost && imported) unsure.push("The old page wrote again while the work ran. The import does not keep whether that moved the end, and Lamp tells people during the work only of a new end.");
  else if (item.endLost && item.completes) unsure.push("The work got a new end while it ran, and the history does not say when it was to end before. Lamp says Completed at the planned end unless a person extends the work first, so nobody can tell whether it would have said so too early.");
  for (const { component, state, title } of item.wiped) {
    improved.push(`The old page showed ${component} as Operational before “${title}” was over. Lamp would have kept it at ${state}.`);
  }
  if (item.watched.length) unsure.push(`An alert rule here publishes trouble on ${named(item.watched)} by itself. This history holds no monitoring record, so nobody can tell whether Lamp would have told people sooner, or twice.`);
  for (const { status, characters, limit } of item.tooLong) {
    unsure.push(`${status}: the message had ${number(characters)} characters and Lamp takes ${number(limit)}. A person would have had to shorten it first. Nobody can tell how late that makes it or what would be left out.`);
  }
  const better: Verdict = worse.length ? "old" : unsure.length ? "unknown" : improved.length ? "new" : "same";
  const { title, kind, at, components, visible, refused, rows } = item;
  return { title, kind, at, components, visible, refused, rows, number: position, better, notes: [...worse, ...unsure, ...improved, ...aside] };
}

function sideText(item: DryRunCase, side: "old" | "lamp", timezone: string) {
  const notices = item.rows.flatMap(row => row[side] ? [row[side]] : []);
  if (!notices.length || (side === "lamp" && !item.visible)) return "Nothing shown and nobody told.";
  const names = side === "old" ? item.components : item.rows.find(row => row.lamp)!.lamp!.components;
  const where = names.length ? ` on ${named(names.map(({ name }) => name))}` : "";
  const [first, last] = [notices[0], notices.at(-1)!];
  const told = notices.reduce((left, right) => total(right.reached) > total(left.reached) ? right : left).reached;
  const when = notices.length === 1 ? publicTime(first.at, timezone) : `${publicTime(first.at, timezone)} to ${publicTime(last.at, timezone)}`;
  return `${plural(notices.length, "notice")}${where}, ${when}. ${told.length ? `Told ${list(told)}.` : "Nobody was told."}`;
}

function measure(label: string, old: number, lamp: number, prefer: "higher" | "lower" | null) {
  return { label, old: number(old), new: number(lamp), better: prefer === null ? null : old === lamp ? "same" as const : (lamp > old) === (prefer === "higher") ? "new" as const : "old" as const };
}

/** The shared answer, and every case behind it. Where the old page did better on anything, the case is the old page's. */
export function compare(replayed: Replay, options: { period: DryRunInput["period"]; ranAt: string; timezone: string; page: string; imported: boolean; smsCountries?: string }): { answer: DryRunAnswer; cases: DryRunCase[] } {
  const cases = replayed.cases.map((item, index) => judge(item, index + 1, replayed.disconnected.map(({ channel }) => channel), options.timezone, options.imported));
  const unconnected = replayed.disconnected.map(({ channel, count }) => `Lamp has no working ${channelNames[channel]} connection here, so ${plural(count, "subscriber")} would hear nothing on it. `).join("");
  const won = <Side extends Verdict>(side: Side) => cases.filter((item): item is DryRunCase & { better: Side } => item.better === side);
  const untold = won("unknown");
  const sum = (value: (item: DryRunCase) => number) => cases.reduce((amount, item) => amount + value(item), 0);
  const notices = (item: DryRunCase, side: "old" | "lamp") => side === "lamp" && !item.visible ? 0 : item.rows.filter(row => row[side]).length;
  const shown = cases.filter(item => item.visible).length, planned = cases.filter(item => item.kind === "maintenance");
  const reminded = (side: "old" | "lamp") => planned.filter(item => item.rows.some(row => row[side]?.status === "Reminder")).length;
  const ordered: Array<DryRunCase & { better: Better }> = [...won("old").toSorted((a, b) => Number(b.refused !== null) - Number(a.refused !== null) || missed(b) - missed(a)), ...won("new"), ...won("same")];
  // The worst cases come first, and a few of the others keep the list from hiding what went well.
  const losses = won("old").length, picked = [...ordered.slice(0, Math.min(losses, Math.max(9, 12 - (ordered.length - losses)))), ...ordered.slice(losses)].slice(0, 12);
  const oldTold = sum(item => total(told(item, "old")));
  return { cases, answer: {
    basis: "replay", period: options.period, ran_at: options.ranAt, cases: cases.length,
    headline: cases.length
      ? `${unconnected}${replayed.unshown ? `${plural(replayed.unshown, "subscriber")} would hear nothing at all, because Lamp has or shows none of the components they chose. ` : ""}Lamp would have shown ${number(shown)} of ${plural(cases.length, "event")}${oldTold ? ` and told ${Math.floor(100 * sum(kept) / oldTold)}% of the people the old page told` : ""}${unconnected ? `. Leaving ${named(replayed.disconnected.map(({ channel }) => channelNames[channel]))} aside` : ""}: the old page did better on ${losses}, Lamp on ${won("new").length}, and ${won("same").length} came out the same.${untold.length ? ` Nobody can tell for ${number(untold.length)}: ${named(untold.map(({ title }) => `“${title}”`))}.` : ""}${options.imported ? " This knows only what the import kept, not which notices the old page sent quietly. Give the old page’s own export as events before you decide." : ""}`
      : "The old page published nothing in this period, so there is nothing to compare.",
    measures: cases.length ? [
      measure("Events shown on the page", cases.length, shown, "higher"),
      measure("Notices shown on the page", sum(item => notices(item, "old")), sum(item => notices(item, "lamp")), null),
      measure("People told, added up over the events", oldTold, sum(item => total(told(item, "lamp"))), "higher"),
      measure("People the other page told and this one did not, by notice", sum(item => total(item.rows.flatMap(row => row.extra))), sum(item => total(item.rows.flatMap(row => row.missed))), "lower"),
      measure("Messages sent", sum(item => total(item.rows.flatMap(oldReached))), sum(item => item.rows.reduce((amount, row) => amount + (row.lamp?.messages ?? 0), 0)), null),
      options.imported ? { label: "Maintenance windows with a reminder", old: "Not kept by the import", new: number(reminded("lamp")), better: null }
        : measure("Maintenance windows with a reminder", reminded("old"), reminded("lamp"), null),
      measure("Subscribers each page could reach", replayed.oldAudience, replayed.lampAudience, "higher"),
    ] : [],
    examples: picked.map(item => ({
      at: item.at, title: fitted(item.title, longest.title),
      old: fitted(sideText(item, "old", options.timezone), longest.side), new: fitted(sideText(item, "lamp", options.timezone), longest.side),
      better: item.better, ...(item.notes.length ? { note: fittedNotes(item.notes, longest.side) } : {}), url: `${options.page}#case-${item.number}`,
    })),
    not_compared: [
      "Lamp did not run at the time. This replays the old page's notices, at their own times, through Lamp's present rules and components. It cannot show faster or slower people, or what an alert would have drafted or published.",
      `A reminder, start or end the old page announced without a notice in this history counts as not announced.${options.imported ? " Imported windows keep only their final times, and an import does not keep whether an update told anyone." : ""}${replayed.outside ? ` ${plural(replayed.outside, "event")} outside the period ${replayed.outside === 1 ? "was" : "were"} replayed for overlap and not counted.` : ""}`,
      `Arrival is not tested. Counts are the people Lamp would have sent to when a person publishes, on the channels connected here today, with every subscriber moved and SMS agreed. A connected agent sends no texts: Lamp then names the number left out, and a person texts them.${options.smsCountries ? ` ${replayed.disconnected.some(({ channel }) => channel === "sms") ? "Once SMS is connected, Lamp here texts" : "Lamp here texts"} numbers in ${options.smsCountries} only, and a move leaves other numbers behind.` : ""}`,
      "Not compared: the wording of notices, what an edited notice first said, notices the old page has deleted, and people who read the page or its feeds without subscribing.",
      ...(replayed.estimated ? [`Where the old page's own counts were not given, its reach is estimated from the subscriber groups given.${replayed.assumed ? ` For ${plural(replayed.assumed, "update")} the history does not say whether anyone was told, and ${replayed.assumed === 1 ? "it counts" : "they count"} as told.` : ""} People who left and are not in the list are missing on both sides.`] : []),
      ...(untold.length ? [`${untold.slice(0, 3).map(({ title, notes }) => `Nobody can tell for “${fitted(title, longest.title)}”. ${notes[0]}`).join(" ")}${untold.length > 3 ? ` The page explains ${number(untold.length - 3)} more.` : ""}`] : []),
    ],
    url: options.page,
  } };
}
