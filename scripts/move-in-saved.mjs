import { parseArgs } from 'node:util';
import { savedFiles } from './sorry-saved.mjs';
import { agentClient, moveFiles, run, undoMove } from './move-in-agent.mjs';

const labels = { instatus: 'Instatus', betterstack: 'Better Stack' };
const usage = 'node --experimental-strip-types scripts/move-in-saved.mjs --source instatus --page-id PAGE --responses DIRECTORY --history-is-public [--preview]\n'
  + 'node --experimental-strip-types scripts/move-in-saved.mjs --source betterstack --responses DIRECTORY --history-is-public [--preview]\n'
  + 'node --experimental-strip-types scripts/move-in-saved.mjs --source instatus|betterstack --undo PLAN_ID [--preview]\n'
  + 'Pipe rer signin --as operator --json into each command.\n'
  + '--responses: a directory only you can open, holding the saved API responses or the one file from Download these saved responses in Move in.\n'
  + 'The command takes no API key: the owner enters it in Move in, and Lamp makes the reads.\n'
  + '--history-is-public: the owner confirmed that the page and its history are published and unrestricted.';

/** The saved responses, one file each, or all of them in the one file Move in offers after the owner's dry run. */
async function savedCopy(source, directory) {
  const saved = [...await savedFiles(directory)].map(([name, bytes]) => ({ name, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }));
  return saved.flatMap(file => file.name === `${source}-saved-responses.json` ? JSON.parse(file.text) : [file]);
}

async function main() {
  const { values } = parseArgs({ options: {
    source: { type: 'string' }, responses: { type: 'string' }, 'page-id': { type: 'string' }, 'history-is-public': { type: 'boolean' },
    preview: { type: 'boolean' }, undo: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(usage); return; }
  const { source } = values, pageId = values['page-id'];
  const complete = values.responses && values['history-is-public'] && Boolean(pageId) === (source === 'instatus');
  if (!Object.hasOwn(labels, source ?? '') || (values.undo ? Object.keys(values).some(key => !['source', 'undo', 'preview'].includes(key)) : !complete)) throw new Error(usage);
  const files = values.undo ? [] : await savedCopy(source, values.responses);
  const client = await agentClient(source, labels[source]);
  console.log(JSON.stringify(values.undo ? await undoMove(client, values.undo, values.preview) : await moveFiles(client, {
    source, files, publicAccessAcknowledged: true, ...(pageId ? { pageId } : {}),
  }, values.preview), null, 2));
}

run(main);
