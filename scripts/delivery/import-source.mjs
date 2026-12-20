// Run after the production build. The built-in adoption reader also needs
// the exported policy at its historical path. Neither copy is hand-authored.
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {producePackage} from './base/package.mjs';

const write = process.argv[2] === '--write';
if (process.argv.length !== (write ? 3 : 2)) throw Error('Expected only --write or no arguments');
const config = JSON.parse(await readFile('rer-packaging.json'));
const format = value => JSON.stringify(value, null, 2) + '\n';
const output = await mkdtemp('.lamp-package-');
try {
  const files = await producePackage({config, output: output + '/package'});
  const spec = JSON.parse(await readFile(files.artifact)).deploymentSpec;
  const setup = JSON.parse(await readFile(files.setup));
  // Generic import expands unlisted optional secrets into owner questions.
  // Configure also checks every candidate name against the filtered form.
  const secrets = new Map(setup.fields.filter(field => field.kind === 'secret').map(field => [field.name, field]));
  const declared = new Set([...spec.secretNames, ...spec.optionalSecretNames]);
  for (const name of secrets.keys()) {
    if (!name.startsWith('RER_') && !declared.has(name)) throw Error(`Missing deployment secret for ${name}`);
  }
  for (const name of declared) {
    if (name.startsWith('RER_') || !secrets.has(name)) throw Error(`Declare an explicit non-platform setup secret for ${name}`);
    if (spec.secretNames.includes(name) && !secrets.get(name).required) throw Error(`Deployment requires ${name}`);
  }
  if (await readFile(files.workflow, 'utf8') !== await readFile('.github/workflows/rer-managed.yml', 'utf8'))
    throw Error('Delivery policy differs from the approved Managed caller');
  for (const [path, bytes] of [
    ['scripts/delivery/base/packaging.json', format(config)],
    ['rer-project.json', await readFile(files.project, 'utf8')],
    ['management/integration/deployment-spec.json', format(spec)],
  ]) {
    if (write) await writeFile(path, bytes);
    else if (await readFile(path, 'utf8') !== bytes) throw Error(`Stale ${path}. Rebuild and run node scripts/delivery/import-source.mjs --write`);
  }
} finally {
  await rm(output, {recursive: true});
}
