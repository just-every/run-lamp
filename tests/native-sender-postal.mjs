// Release qualification: real setup and native deployment up to Wrangler upload,
// then exercise the generated Worker locally with the recorded postal binding.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { parseEnv, promisify } from 'node:util';
import { join } from 'node:path';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createRequire } from 'node:module';
import { cloudflareEdge } from './helpers/cloudflare-edge.mjs';
import { preparePostalRotation } from './helpers/native-postal-rotation.mjs';
import { nativePostalContent } from './helpers/native-postal-content.mjs';
const exec = promisify(execFile);
const root = process.cwd();
const directory = await mkdtemp(join(homedir(), 'lamp-postal-proof-'));
const checkout = join(directory, 'source'), receipt = join(directory, 'postal.json');
const address = '47 Synthetic Wharf, Brisbane';
const scenario = process.argv[2] ?? 'setup';
assert.ok(['setup', 'company', 'upgrade', 'replace', 'explicit', 'rotate', 'rotate-kept'].includes(scenario));
const rotating = scenario === 'rotate' || scenario === 'rotate-kept';
const upgrade = scenario === 'upgrade' || rotating;
const previous = '93bda1531af2c6fdbd838dafb087da6576008488';
const original = '16 Synthetic Walk, Brisbane';
const hex = () => randomBytes(32).toString('hex');
const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler'))('miniflare');
const databaseDirectory = join(directory, 'native-d1');
const storage = new Miniflare(convertV4MiniflareOptions({ resourcePersistencePath: databaseDirectory, modules: true, script: 'export default {}', d1Databases: ['DB'], port: 0, inspectorPort: 0, compatibilityDate: '2026-09-08' }));
let edge, storageClosed = false, phase = 'checkout';
try {
  const sha = (await exec('git', ['rev-parse', 'HEAD'])).stdout.trim();
  await exec('git', ['clone', '-q', '--local', '--shared', '--no-checkout', root, checkout]);
  await exec('git', ['checkout', '-q', '--detach', upgrade ? previous : sha], { cwd: checkout });
  // A separate installation keeps Vite caches and local state in this checkout.
  await exec('pnpm', ['install', '--offline', '--frozen-lockfile'], { cwd: checkout });
  const answers = join(directory, 'setup.json');
  const owner = ['owner', 'lamp-recorder-qualification.net'].join('@');
  const setupAnswers = { SETUP_OPERATOR_EMAIL: owner, OWNER_DISPLAY_NAME: 'Recorder Owner',
    LAMP_PAGE_NAME: 'Recorder status', LAMP_PAGE_TIMEZONE: 'Australia/Brisbane', LAMP_FIRST_RUN: 'review', ...(scenario === 'company' ? {} : { MAIL_PHYSICAL_ADDRESS: scenario === 'replace' ? original : address }) };
  await writeFile(answers, JSON.stringify(setupAnswers), { mode: 0o600 });
  const run = (args, env) => exec('pnpm', ['exec', 'rer', ...args], { cwd: checkout, env, maxBuffer: 3_000_000 });
  const local = { PATH: process.env.PATH, HOME: homedir(), CI: 'true', LANG: 'C.UTF-8', USER: process.env.USER,
    CLOUDFLARE_VITE_FORCE_LOCAL: 'true', WRANGLER_SEND_METRICS: 'false' };
  phase = 'rer setup';
  const setup = async () => {
    const { stdout, stderr } = await run(['setup', '--answers', answers, '--non-interactive'], local);
    assert.ok(![address, original].some(value => (stdout + stderr).includes(value)), 'setup output withheld private values');
  };
  await setup();
  if (scenario === 'replace') {
    await writeFile(answers, JSON.stringify({ ...setupAnswers, MAIL_PHYSICAL_ADDRESS: address }));
    await setup();
  }
  if (upgrade) {
    const runtime = parseEnv(await readFile(join(checkout, '.dev.vars'), 'utf8'));
    assert.ok(runtime.MAIL_PHYSICAL_ADDRESS === address, 'previous setup saved the private value');
    await exec('git', ['checkout', '-q', '--detach', sha], { cwd: checkout });
    await exec('pnpm', ['install', '--offline', '--frozen-lockfile'], { cwd: checkout });
  }
  await rm(answers);
  if (scenario === 'setup') assert.equal((await stat(join(checkout, '.seed/installer/deployment-postal-address'))).mode & 0o777, 0o600);
  const accountId = randomBytes(16).toString('hex'), token = hex();
  const d1 = await storage.getD1Database('DB');
  edge = await cloudflareEdge({ accountId, token, subdomain: 'synthetic-owner', d1,
    workerHost: { host: 'app.example.test', name: 'lamp-production' }, app: () => new Response(null, { status: 404 }) });
  const bindings = { MAIL_PROVIDER: 'rer', MAIL_FROM: ['status', 'lamp-recorder-qualification.net'].join('@'),
    MAIL_RELAY_URL: 'https://relay.example.test/api/managed-mail/send', MAIL_RECIPIENTS: 'subscribers',
    MAIL_SUBSCRIBE_SITE_KEY: 'synthetic-public-site', MAIL_API_KEY: hex(), SESSION_SECRET: hex(),
    SETUP_TOKEN: hex(), SUBSCRIBER_TOKEN_SECRET: hex(), WEBHOOK_SIGNING_SECRET: hex(), INSTALLATION_KEY: hex() };
  const env = { ...local, ...bindings, CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token,
    LAMP_APP_HOST: 'app.example.test', LAMP_PAGE_HOST: 'status.example.test', SETUP_OPERATOR_EMAIL: owner,
    NODE_OPTIONS: '--import=' + new URL('./helpers/native-postal-edge.mjs', import.meta.url).href,
    LAMP_FAKE_WRANGLER_ROOT: root, LAMP_FAKE_WRANGLER_STATE: join(directory, 'ledger.json'),
    LAMP_FAKE_EDGE: edge.origin, LAMP_FAKE_EDGE_HOSTS: 'api.cloudflare.com', LAMP_POSTAL_RECEIPT: receipt };
  phase = 'rer deploy to local Wrangler recorder';
  const args = ['deploy', '--environment', 'production', '--non-interactive'];
  if (scenario === 'company') {
    await writeFile(answers, JSON.stringify({ company: { address } }), { mode: 0o600 });
    args.push('--answers', answers);
  }
  if (scenario === 'explicit') env.MAIL_PHYSICAL_ADDRESS = original;
  let verifyRotation;
  if (rotating) {
    verifyRotation = await preparePostalRotation({ checkout, env, args, run, receipt, address, warm: scenario === 'rotate-kept' });
    args.push('--rotate-secret', 'SESSION_SECRET');
  }
  const expected = scenario === 'explicit' ? original : address;
  let failure;
  try { await run(args, env); } catch (error) { failure = error; }
  assert.ok(failure, 'the recorder refuses the upload');
  const output = failure.stdout + failure.stderr;
  const raw = await readFile(receipt, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; });
  const result = raw && JSON.parse(raw);
  const rotation = verifyRotation && await verifyRotation(result);
  console.log(JSON.stringify({ sha, scenario, rotation, uploads: Number(Boolean(result)), stashed: result?.stashed, privateUploadFile: result?.privateFile, publicPostal: result?.publicPostal, conflictWithSaved: output.includes('conflicts with the saved setup address'),
    present: Boolean(result?.postal), expectedPostal: result?.postal === expected, stale: scenario === 'replace' && result?.postal === original }));
  assert.ok(result && result.stashed && result.privateFile && !result.visibleValue && !result.publicPostal && result.postal === expected, 'private upload must contain the effective postal value');
  assert.ok(![address, original].some(value => output.includes(value)), 'deploy output withheld private values');
  const logDir = join(checkout, '.seed/installer');
  const publicAnswers = JSON.parse(await readFile(join(logDir, 'setup-answers.json'), 'utf8'));
  assert.ok(!Object.hasOwn(publicAnswers, 'MAIL_PHYSICAL_ADDRESS'), 'postal binding excluded from safe setup answers');
  const logs = (await readdir(logDir, { recursive: true })).filter(name => /\.log$|diagnostic.*\.json$/.test(name));
  assert.ok(logs.some(name => name.endsWith('install.log')) && logs.some(name => name.includes('setup') && name.endsWith('.log')), 'mandatory deploy and setup logs exist');
  for (const name of logs) {
    const contents = await readFile(join(logDir, name), 'utf8');
    assert.ok(![address, original].some(value => contents.includes(value)), 'private value in installer diagnostic: ' + name);
  }
  assert.ok((await stat(join(checkout, '.dev.vars'))).isFile());
  await storage.dispose();
  storageClosed = true;
  process.chdir(checkout);
  phase = 'native Worker previews and delivery';
  await nativePostalContent({ databaseDirectory, bindings: { ...bindings, MAIL_PHYSICAL_ADDRESS: result.postal }, address: expected, stale: scenario === 'replace' ? original : undefined });
  console.log(JSON.stringify({ sha, scenario, diagnosticFiles: logs.length, privateUploadFile: true, publicConfigContainsValue: false, stashed: true, privateBinding: true, incidentPreview: true,
    maintenancePreview: true, confirmedDeliveries: 1, liveUploads: 0 }));
} catch (error) {
  // Child output may contain a one-use local owner URL.
  if (error.stdout || error.stderr) throw Error(`${phase} failed before its expected receipt (exit ${error.code}).`);
  throw error;
} finally {
  process.chdir(root);
  await edge?.close();
  if (!storageClosed) await storage.dispose();
  await rm(directory, { recursive: true, force: true });
}
