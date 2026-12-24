import { readdir, readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { agentClient, moveFiles, run, undoMove } from './move-in-agent.mjs';

const usage = 'node scripts/move-in-statuspage.mjs --responses DIRECTORY [--subscriber-export FILE] [--preview]\n'
  + 'node scripts/move-in-statuspage.mjs --undo PLAN_ID [--preview]\n'
  + 'Pipe rer signin --as operator --json into either command.';

async function moveStatuspage(client, directory, subscriberExport, preview) {
  const saved = (await readdir(directory, { withFileTypes: true }))
    .filter(entry => entry.isFile() && /\.(?:json|csv)$/iu.test(entry.name)).map(entry => resolve(directory, entry.name));
  if (subscriberExport && !saved.includes(resolve(subscriberExport))) saved.push(resolve(subscriberExport));
  if (!saved.length) throw new Error('The response directory contains no Statuspage files.');
  const files = await Promise.all(saved.sort().map(async path => ({ name: basename(path), text: await readFile(path, 'utf8') })));
  return moveFiles(client, { source: 'statuspage', files }, preview);
}

async function main() {
  const { values } = parseArgs({ options: {
    responses: { type: 'string' }, 'subscriber-export': { type: 'string' }, preview: { type: 'boolean' },
    undo: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(usage); return; }
  if (Boolean(values.responses) === Boolean(values.undo) || values.undo && values['subscriber-export']) throw new Error(usage);
  if (process.stdin.isTTY) throw new Error(usage);
  const client = await agentClient('statuspage', 'Statuspage');
  const result = values.undo ? await undoMove(client, values.undo, values.preview)
    : await moveStatuspage(client, values.responses, values['subscriber-export'], values.preview);
  console.log(JSON.stringify(result, null, 2));
}

run(main);
