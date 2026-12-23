// Writes every history file from the story. Run `node switch-key/make/index.mjs` after changing the story.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { componentId, components, from, page, subscribers, to } from './company.mjs';
import { story } from './story.mjs';
import { told, withAutomaticNotices } from './old-service.mjs';
import { statuspageResponses } from './statuspage.mjs';
import { brokenFiles } from './broken.mjs';

const root = new URL('../history/', import.meta.url);
const recordId = key => (key[0] === 'i' ? 'qmi' : 'qmm') + key.slice(1).padStart(9, '0');

function neutral({ page, components, subscribers, story, from, to }) {
  const people = subscribers.map(row => ({ ...row, components: row.components.map(componentId) }));
  const events = story.map(event => ({
    ...event,
    ...(event.incident ? { incident: recordId(event.incident) } : {}),
    ...(event.maintenance ? { maintenance: recordId(event.maintenance) } : {}),
    ...(event.monitor ? { monitor: componentId(event.monitor) } : {}),
    ...(event.component ? { component: componentId(event.component) } : {}),
    ...(event.components ? { components: Array.isArray(event.components) ? event.components.map(componentId) : Object.fromEntries(Object.entries(event.components).map(([key, state]) => [componentId(key), state])) } : {}),
  }));
  const complete = told(withAutomaticNotices(events), people).map((event, index) => ({ id: 'e' + String(index + 1).padStart(3, '0'), ...event }));
  return { page, from, to, components: Object.entries(components).map(([key, name]) => ({ id: componentId(key), name })), subscribers: people, events: complete };
}

/** One line per event keeps the file readable and its size down. */
function pretty(history) {
  const list = rows => `[\n${rows.map(row => '    ' + JSON.stringify(row)).join(',\n')}\n  ]`;
  return `{\n  "page": ${JSON.stringify(history.page)},\n  "from": "${history.from}",\n  "to": "${history.to}",\n  "components": ${list(history.components)},\n  "subscribers": ${list(history.subscribers)},\n  "events": ${list(history.events)}\n}\n`;
}

/** An API answer with one record per line. */
const answer = value => Array.isArray(value) && value.length ? `[\n${value.map(row => JSON.stringify(row)).join(',\n')}\n]\n` : JSON.stringify(value) + '\n';

async function save(folder, files) {
  await rm(new URL(folder, root), { recursive: true, force: true });
  await mkdir(new URL(folder, root), { recursive: true });
  for (const [name, value] of Object.entries(files)) await writeFile(new URL(folder + name, root), typeof value === 'string' ? value : answer(value));
}

const month = neutral({ page, components, subscribers, story, from, to });
await save('month/', { 'neutral.json': pretty(month) });
await save('month/statuspage/', statuspageResponses(month));

// The old service as it was on the first day: what the company moves in from.
const first = { ...month, events: [], subscribers: month.subscribers.filter(row => !row.joined).map(({ left, ...row }) => row) };
await save('../setup/statuspage-first-day/', statuspageResponses(first));

const small = neutral({
  page: { ...page, id: 'qmrpage00002', name: 'Quillmere Labs' }, components: { web: components.web }, subscribers: [{ ...subscribers[0], components: [] }], from, to,
  story: story.filter(event => event.incident === 'i01'),
});
await save('two-events/', { 'neutral.json': pretty(small) });
await save('two-events/statuspage/', statuspageResponses(small));
await save('../setup/two-events-first-day/', statuspageResponses({ ...small, events: [] }));

await save('broken/', brokenFiles(statuspageResponses(month)));
console.log(`${month.events.length} events, ${month.events.filter(event => event.told?.length).length} of them told somebody; ${month.subscribers.length} subscribers`);
