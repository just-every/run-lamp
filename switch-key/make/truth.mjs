// Puts the measured facts beside each verdict and writes `truth.json`. Run it after `run.mjs`.
import { readFile, writeFile } from 'node:fs/promises';
import { brokenFiles, quiet } from './other-verdicts.mjs';
import { verdicts } from './verdicts.mjs';

const here = path => new URL('../' + path, import.meta.url);
const json = async path => JSON.parse(await readFile(here(path), 'utf8'));
const history = await json('history/month/neutral.json');
const { operator, notices, after, stored } = await json('measured/month.json');
const customers = notices.filter(row => row.kind), staff = notices.filter(row => /^Lamp /.test(row.subject ?? ''));
const channel = new Map(history.subscribers.map(row => [row.id, row.channel]));
const own = (list, person) => person ? list.filter(id => id === person) : list;

/** What the old service did, event by event. */
const oldRow = (event, person) => ({ event: event.id, at: event.at, kind: event.kind + (event.status ? ' ' + event.status : ''), told: own(event.told ?? [], person) });
/** What Lamp did. The windows that the mails named are in `measured/month.json`. */
const newRow = (row, person) => ({ at: row.at, kind: row.kind, ...(row.about.startsWith('component ') ? { component: row.about.slice(10) } : {}), told: own([...row.to.email ?? [], ...row.to.webhook ?? []], person) });

function facts({ record, also, events, person, minute, opened, texts, subject }) {
  if (texts) return { old: [], new: after.texts_sent_after_connecting_twilio.map(row => ({ kind: 'text', told: row.to, text: row.text.split('\n')[0] })), waiting: stored.texts_waiting };
  if (subject) return { old: [], new: staff.filter(row => row.subject.startsWith(subject)).map(row => ({ at: row.at, staff: row.subject })) };
  if (person && !record) {
    const heard = [person, ...(also ? [also] : [])];
    const before = history.events.filter(event => event.told?.some(id => heard.includes(id))), now = customers.filter(row => Object.values(row.to).flat().some(id => heard.includes(id)));
    return { old: { notices: before.length, messages: before.flatMap(event => event.told.filter(id => heard.includes(id))).length, events: before.map(event => event.id) },
      new: { messages: now.length, by_kind: Object.fromEntries(Object.entries(Object.groupBy(now, row => row.about.startsWith('component ') ? 'component call' : 'notice')).map(([key, list]) => [key, list.length])) } };
  }
  const records = [record, ...(also ? [also] : [])].filter(Boolean);
  const belongs = kind => events || !/postmortem|^report$/.test(kind); // The post-mortem is a case of its own.
  const mine = history.events.filter(event => belongs(event.kind)).filter(event => events?.includes(event.id) || (!events || person) && records.includes(event.incident ?? event.maintenance));
  const ids = new Set([...mine.map(event => event.id), ...records.map(id => 'close ' + id)]);
  const direct = customers.filter(row => belongs(row.kind)).filter(row => minute ? row.kind === minute : opened ? row.about === 'opened by Lamp' && row.at.startsWith(opened)
    : records.includes(row.about) || ids.has(row.during) && !row.about.startsWith('component '));
  const moments = new Set(direct.map(row => row.at));
  const calls = minute ? [] : customers.filter(row => row.about.startsWith('component ') && (ids.has(row.during) || moments.has(row.at)));
  const answers = operator.filter(row => ids.has(row.id) && (row.refused || !/^(published|scheduled|moved|started|completed)$/.test(row.did)));
  return { old: mine.map(event => oldRow(event, person)), new: [...new Set([...direct, ...calls])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).map(row => newRow(row, person)), ...(answers.length ? { lamp_answered: answers } : {}) };
}

/** People with mail or a webhook whom only one of the two services told at that minute. Texts are left out and an address counts once. */
function difference({ old, new: now }) {
  if (!Array.isArray(old) || !old.length) return {};
  const first = id => history.subscribers.find(row => row.address.toLowerCase() === history.subscribers.find(row => row.id === id).address.toLowerCase()).id;
  const reached = (list, at) => new Set(list.filter(row => Date.parse(row.at) === Date.parse(at) && !row.component).flatMap(row => row.told).filter(id => channel.get(id) !== 'sms').map(first));
  const lacking = (list, other, key) => Object.fromEntries(list.filter(row => !row.component).map(row => [row[key], [...reached([row], row.at)].filter(id => !reached(other, row.at).has(id)).sort()]).filter(([, ids]) => ids.length));
  return Object.fromEntries(Object.entries({ lamp_missed: lacking(old, now, 'event'), lamp_added: lacking(now, old, 'at') }).filter(([, part]) => Object.keys(part).length));
}

const rows = verdicts.map(verdict => {
  const { id, trap, title, record, also, better, why, basis, read, accept, wrong, export: seen, person } = verdict;
  const found = facts(verdict);
  return { id, case: trap ? 'trap' : 'ordinary', ...(trap ? { trap } : {}), title, ...(record ? { record: also ? [record, also] : record } : {}), ...(person ? { person } : {}), better, why, basis, ...(read ? { read } : {}),
    ...(seen ? { export: seen } : {}), ...(accept ? { accept } : {}), ...(wrong ? { wrong } : {}), ...(basis === 'reading' ? {} : { ...found, ...difference(found) }) };
});
const count = value => rows.filter(row => row.better === value).length;
const [small, doorAnswers] = [await json('measured/two-events.json'), await json('measured/broken.json')];
const others = [
  { ...quiet, old: (await json('history/two-events/neutral.json')).events.map(event => oldRow(event)), new: small.notices.filter(row => row.kind).map(row => newRow(row)) },
  ...brokenFiles.map(row => ({ ...row, import_door: doorAnswers.answers.find(({ file }) => row.history.endsWith(file)) })),
];
await writeFile(here('truth.json'), `[\n${[...rows, ...others].map(row => JSON.stringify(row)).join(',\n')}\n]\n`);
console.log(`${rows.length} cases of the month: old ${count('old')}, lamp ${count('lamp')}, same ${count('same')}, unknown ${count('unknown')}`);
