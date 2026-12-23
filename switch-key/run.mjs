// Runs every history through the built Lamp and writes what it did to `measured/`. Start it from the repository root, after `pnpm run build:app`.
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { brokenFiles } from './live/broken.mjs';
import { play } from './live/run.mjs';
import { savedAnswers } from './live/setup.mjs';
import { laterTexts } from './live/texts.mjs';

const here = path => new URL(path, import.meta.url);
const json = async path => JSON.parse(await readFile(here(path), 'utf8'));

const runs = {
  async month() {
    const history = await json('history/month/neutral.json');
    return play(history, await json('setup/lamp.json'), await savedAnswers(here('setup/statuspage-first-day/')), { after: lamp => laterTexts(lamp, history), print: console.log });
  },
  'two-events': async () => play(await json('history/two-events/neutral.json'), await json('setup/lamp.json'), await savedAnswers(here('setup/two-events-first-day/'))),
  broken: () => brokenFiles(here('history/broken/')),
};

/** One record per line, so that two commits can be compared with `git diff`. */
const rows = part => Array.isArray(part) && part.length ? `[\n${part.map(row => '  ' + JSON.stringify(row)).join(',\n')}\n]`
  : part && typeof part === 'object' && !Array.isArray(part) ? '{\n' + Object.entries(part).map(([key, each]) => JSON.stringify(key) + ': ' + rows(each)).join(',\n') + '\n}' : JSON.stringify(part);
const lines = value => rows(value) + '\n';

const name = process.argv[2];
if (name) {
  await mkdir(here('measured/'), { recursive: true });
  await writeFile(here(`measured/${name}.json`), lines(await runs[name]()));
} else {
  // Each run moves the clock of its own process, so each gets one.
  const codes = await Promise.all(Object.keys(runs).map(each => new Promise(resolve => {
    spawn(process.execPath, [fileURLToPath(import.meta.url), each], { stdio: ['ignore', 'ignore', 'inherit'] }).on('exit', code => { console.log(`${each}: ${code === 0 ? 'measured' : 'failed'}`); resolve(code); });
  })));
  process.exitCode = codes.every(code => code === 0) ? 0 : 1;
}
