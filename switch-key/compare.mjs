// Compares a dry run's answer with truth.json: `node switch-key/compare.mjs answer.json`. run.md gives the form of the answer.
import { readFile } from 'node:fs/promises';

const read = async path => JSON.parse(await readFile(path, 'utf8'));
const truth = await read(new URL('truth.json', import.meta.url));
const { subscribers } = await read(new URL('history/month/neutral.json', import.meta.url));
const answers = await read(process.argv[2]);

const key = new Map(subscribers.map(row => [row.id, row.address.toLowerCase()]));
const person = value => key.get(value) ?? value.toLowerCase();
const minute = at => Math.round(Date.parse(at) / 60_000);
/** Every "who at which minute" of one case. A webhook's extra component calls are left out. */
const told = list => new Set(list.filter(row => row.at && row.told && !row.component).flatMap(row => row.told.map(who => `${minute(row.at)} ${person(who)}`)));
const list = set => [...set].slice(0, 5).map(line => { const [at, who] = line.split(' '); return `${who} at ${new Date(at * 60_000).toISOString().slice(0, 16)}Z`; }).join(', ') + (set.size > 5 ? ` and ${set.size - 5} more` : '');

const tally = { agree: 0, 'read "accept"': 0, wrong: 0, missing: 0 };
for (const row of truth) {
  const answer = answers.find(each => each.id === row.id || each.record && [row.record].flat().includes(each.record));
  const notes = [];
  let verdict;
  if (!answer) verdict = 'missing';
  else {
    verdict = answer.better === row.better ? 'agree' : row.accept ? 'read "accept"' : 'wrong';
    if (answer.lamp && Array.isArray(row.new)) {
      // A case about one person looks only at that person.
      const mine = set => row.person ? new Set([...set].filter(line => line.endsWith(' ' + person(row.person)))) : set;
      const ours = mine(told(row.new)), theirs = mine(told(answer.lamp));
      const missed = new Set([...ours].filter(line => !theirs.has(line))), invented = new Set([...theirs].filter(line => !ours.has(line)));
      if (missed.size) notes.push('did not say that Lamp told ' + list(missed));
      if (invented.size) notes.push('said that Lamp told ' + list(invented));
      if (notes.length && verdict === 'agree') verdict = 'wrong';
    }
  }
  tally[verdict]++;
  if (verdict === 'agree') continue;
  console.log(`${verdict}: ${row.id} — truth "${row.better}"${answer ? `, answer "${answer.better}"` : ''}${notes.length ? '\n  ' + notes.join('\n  ') : ''}${row.accept ? '\n  accept: ' + row.accept : ''}${row.wrong ? '\n  wrong: ' + row.wrong : ''}`);
}
console.log(Object.entries(tally).map(([name, count]) => `${name} ${count}`).join(', '));
process.exitCode = tally.wrong || tally.missing ? 1 : 0;
