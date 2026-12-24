import { parseArgs } from 'node:util';
import { savedFiles } from './sorry-saved.mjs';
import { agentClient, moveFiles, run, undoMove } from './move-in-agent.mjs';

const usage = 'node --experimental-strip-types scripts/move-in-sorry.mjs --responses DIRECTORY --page-id PAGE --subscribers active|inactive --history-is-public [--preview]\n'
  + 'node --experimental-strip-types scripts/move-in-sorry.mjs --undo PLAN_ID [--preview]\n'
  + 'Pipe rer signin --as operator --json into either command.\n'
  + 'active: people with email keep their choices and hear of the next incident from Lamp.\n'
  + 'inactive: they are kept without delivery. Lamp has no switch that activates them later.\n'
  + '--history-is-public: the owner confirmed that the page and its history are published and unrestricted.';

async function main() {
  const { values } = parseArgs({ options: {
    responses: { type: 'string' }, 'page-id': { type: 'string' }, subscribers: { type: 'string' }, 'history-is-public': { type: 'boolean' },
    preview: { type: 'boolean' }, undo: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(usage); return; }
  const complete = values.responses && values['page-id'] && ['active', 'inactive'].includes(values.subscribers) && values['history-is-public'];
  if (values.undo ? Object.keys(values).some(key => !['undo', 'preview'].includes(key)) : !complete) throw new Error(usage);
  const files = values.undo ? [] : [...await savedFiles(values.responses)].map(([name, bytes]) => ({ name, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }));
  const client = await agentClient('sorry', 'Sorry');
  console.log(JSON.stringify(values.undo ? await undoMove(client, values.undo, values.preview) : await moveFiles(client, {
    source: 'sorry', files, pageId: values['page-id'], publicAccessAcknowledged: true, ...(values.subscribers === 'inactive' ? { subscriberMode: 'inactive' } : {}),
  }, values.preview), null, 2));
}

run(main);
