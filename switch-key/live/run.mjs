// Plays one history through the built Lamp and returns what it did.
import { openLamp } from './lamp.mjs';
import { observe } from './observe.mjs';
import { openOperator } from './operator.mjs';
import { join, leave } from './people.mjs';
import { setUp } from './setup.mjs';

const minute = 60_000, hour = 60 * minute;

/** The minutes at which Lamp's own timers fall due, and every sixth hour so that nothing else is missed. */
function moments(history, choices) {
  const from = Date.parse(history.from), to = Date.parse(history.to), list = new Set();
  const add = (at, ...minutes) => { for (const after of minutes) list.add(at + after * minute); };
  for (let at = from + 6 * hour; at <= to; at += 6 * hour) list.add(at);
  const next = choices.next_update_minutes;
  for (const event of history.events.filter(event => !event.automatic)) {
    const at = Date.parse(event.at);
    add(at, 1);
    if (event.kind.startsWith('monitor.')) add(at, 2, 3, 5, 6, 7, next - 7, next + 3, next + 13);
    if (event.kind === 'incident.update' && event.status !== 'resolved') add(at, next - 10, next + 1, next + 10);
    if (event.starts) {
      add(Date.parse(event.starts), -24 * 60, 0);
      add(Date.parse(event.ends), 0, 15);
    }
  }
  return [...list].filter(at => at > from && at <= to);
}

/** What the import door said about each subscriber. */
const carried = ({ report }) => report.items.filter(row => row.kind === 'subscriber').map(({ sourceId, outcome, subscriberState, reason }) => ({ id: sourceId, outcome, state: subscriberState, reason: reason.split(' The saved response retains')[0] }));

/** Runs a history. `after(lamp)` may look at or do more with the same Lamp before it closes. */
export async function play(history, settings, firstDay, { after, print = () => {} } = {}) {
  const lamp = await openLamp(history.from);
  try {
    const company = await setUp(lamp, history, settings, firstDay);
    const operator = openOperator(lamp, history, settings.operator_choices, company);
    const steps = moments(history, settings.operator_choices).map(at => ({ at, order: 0 }));
    const add = (at, name, run) => steps.push({ at: Date.parse(at), order: 1, name, run });
    for (const person of history.subscribers) {
      if (person.joined) add(person.joined, person.id + ' joins', () => join(lamp, person, company.component));
      if (person.left) add(person.left, person.id + ' leaves', () => leave(lamp, person));
    }
    for (const event of history.events.filter(event => !event.automatic)) add(event.at, event.id, () => operator.act(event));
    const later = settings.operator_choices.closed_later;
    if (history.events.some(event => event.incident === later.incident)) add(later.at, 'close ' + later.incident, () => operator.closeLater(later));
    steps.sort((a, b) => a.at - b.at || a.order - b.order);
    let day;
    for (const step of steps) {
      lamp.during = step.name ?? 'the minute job';
      if (!step.run) { await lamp.minute(step.at); continue; }
      await lamp.setClock(step.at);
      const today = new Date(step.at).toISOString().slice(0, 10);
      if (today !== day) { await lamp.signIn(undefined, { fresh: true }); day = today; }
      await step.run();
      await lamp.settle();
      print(`${new Date(step.at).toISOString()} ${step.name}`);
    }
    const result = { move_in: carried(company.review), operator: operator.log, ...await observe(lamp, history, { ...operator, component: company.component }) };
    if (after) result.after = await after(lamp, company);
    return result;
  } finally { await lamp.stop(); }
}
