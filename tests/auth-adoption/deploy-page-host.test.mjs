import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unstable_readConfig } from 'wrangler';
import { accentColor, deploymentConfig, renderWranglerToml, resourceNames } from '../../scripts/ops-config.mjs';
import { readOperations } from '../../scripts/operations.mjs';
import { dryRunInputFailure, realDeployInputFailure } from '../../scripts/deploy-preflight.mjs';
import { withImportDoor, withPageCheckBinding, withPublicWorkerConfig } from '../../scripts/native-public-worker.mjs';
import { cloudflareEdge, edgeFetch } from '../helpers/cloudflare-edge.mjs';
import { deploymentOwnership } from '../../scripts/deployment-ownership.mjs';
import { identityVars } from '../../scripts/deployment-identity.mjs';
import { awaitPageHostSnapshot } from '../../scripts/page-host-readiness.mjs';
import { plannedAddresses } from '../../scripts/installed-addresses.mjs';
import { commandAdapter } from '../../scripts/installer/local.mjs';
import { lampDeploy } from '../../scripts/installer/deploy.mjs';
import { claimDeploymentOwner } from '../../scripts/installer/deploy-owner.mjs';
import { saveSecrets } from '@runeditrun/rer/internal/cli/deploy-secrets.mjs';

test('Native owner dry runs use the Worker resource declaration and the selected mail inputs', async t => {
  const originalArgs = process.argv, originalEnv = process.env;
  const environment = `declaration-${randomBytes(4).toString('hex')}`;
  process.argv = [...originalArgs.slice(0, 2), 'deploy', '--dry-run', '--environment', environment];
  process.env = { ...originalEnv };
  t.after(() => { process.argv = originalArgs; process.env = originalEnv; });
  const canonical = JSON.parse(await readFile('deploy.json', 'utf8'));
  for (const provider of ['resend', 'rer']) {
    process.env.MAIL_PROVIDER = provider;
    const path = commandAdapter.deployDeclaration;
    t.after(() => rm(path, { force: true }));
    const declaration = JSON.parse(await readFile(path, 'utf8'));
    const { secrets, publicSettings, ...resources } = declaration;
    const { secrets: canonicalSecrets, publicSettings: canonicalSettings, ...expected } = canonical;
    assert.deepEqual(resources, expected, 'the plan keeps the public resource contract and contains no fixture variables');
    assert.ok(canonicalSecrets.every(item => secrets.some(selected => selected.binding === item.binding)));
    assert.ok(canonicalSettings.every(name => publicSettings.includes(name)));
    const inputs = Object.fromEntries(secrets.map(item => [item.binding, item.environment]));
    assert.equal(inputs.MAIL_FROM, provider === 'rer' ? 'MAIL_FROM' : 'MAIL_FROM_ADDRESS');
    assert.equal(inputs.MAIL_API_KEY, provider === 'rer' ? 'MAIL_API_KEY' : 'MAIL_PROVIDER_API_KEY');
    assert.equal(inputs.MAIL_RELAY_URL, provider === 'rer' ? 'MAIL_RELAY_URL' : undefined);
    assert.ok(secrets.every(item => !Object.hasOwn(item, 'verifyStandIn')));
    process.argv[2] = 'verify';
    assert.equal(commandAdapter.deployDeclaration, provider === 'rer' ? 'hosted-check-managed.json' : 'hosted-check.json');
    process.argv[2] = 'deploy';
  }
});

test('The native deploy hook takes saved and `--answers` company answers across to hosted setup', async t => {
  const input = {
    SETUP_OPERATOR_EMAIL: 'owner@harborfinch.example', OWNER_DISPLAY_NAME: 'Robin Finch',
    LAMP_PAGE_NAME: 'Harbor Finch', LAMP_PAGE_TAGLINE: 'Service availability',
    LAMP_PAGE_TIMEZONE: 'Europe/London', LAMP_ACCENT_COLOR: '#176b66',
    LAMP_FIRST_RUN: JSON.stringify({ components: ['Checkout'] }),
  };
  const env = { ...process.env };
  for (const name of Object.keys(input)) delete env[name];
  env.LAMP_PAGE_NAME = 'Hosted page title';
  const original = process.env;
  process.env = env;
  t.after(() => { process.env = original; });
  let projected, command;
  const store = {
    run(_label, _program, args, options) { command = args; projected = options.env; },
    report() {},
  };
  // The hook reads answers a deploy saved under its root, so this one starts with none.
  const root = await mkdtemp(join(tmpdir(), 'lamp-pairing-inputs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'src'));
  await writeFile(join(root, 'src/first-run.json'), await readFile(new URL('../../src/first-run.json', import.meta.url)));
  const hook = lampDeploy();
  await hook({ root, options: { dryRun: true }, store, input: { ...input, unrelated: 'unused' } });
  for (const [name, value] of Object.entries(input)) assert.equal(projected[name], env[name] ?? value);
  assert.equal(Object.hasOwn(projected, 'unrelated'), false);

  // rer omits every answer equal to the checkout default from saved setup.
  const sparse = { SETUP_OPERATOR_EMAIL: input.SETUP_OPERATOR_EMAIL };
  await hook({ root, options: { dryRun: true }, store, input: sparse });
  assert.equal(projected.LAMP_PAGE_NAME, 'Hosted page title');
  assert.equal(projected.LAMP_PAGE_TAGLINE, 'Current service status');
  assert.equal(projected.LAMP_PAGE_TIMEZONE, 'UTC');
  assert.equal(projected.LAMP_ACCENT_COLOR, '#2563eb');
  env.OWNER_DISPLAY_NAME = 'Stale environment name';
  await hook({ root, options: { dryRun: true, ownerName: input.OWNER_DISPLAY_NAME }, store, input });
  assert.equal(projected.OWNER_DISPLAY_NAME, input.OWNER_DISPLAY_NAME, 'the explicit owner name wins');
  delete env.OWNER_DISPLAY_NAME;
  // A dry run refuses a custom resource prefix exactly as the real deploy's owner claim does; the default name passes.
  env.LAMP_RESOURCE_PREFIX = 'stage-test-lamp-43dc-production';
  await assert.rejects(hook({ root, options: { dryRun: true }, store, input }), /LAMP_RESOURCE_PREFIX cannot be combined with the deploy owner claim[^]*--environment/);
  env.LAMP_RESOURCE_PREFIX = 'lamp-production';
  await hook({ root, options: { dryRun: true }, store, input });
  delete env.LAMP_RESOURCE_PREFIX;
  // A direct deploy can receive a name from Base without having run setup.
  // Its env still needs the required profile, even if it specifies an owner.
  env.SETUP_OPERATOR_EMAIL = sparse.SETUP_OPERATOR_EMAIL;
  await hook({ root, options: { dryRun: true }, store, input: { OWNER_DISPLAY_NAME: 'Owner' } });
  assert.equal(projected.LAMP_PAGE_NAME, 'Hosted page title');
  assert.equal(projected.SETUP_OPERATOR_EMAIL, sparse.SETUP_OPERATOR_EMAIL);
  assert.equal(projected.LAMP_PAGE_TAGLINE, undefined);

  // A first deploy with `rer deploy --answers` has no saved setup: rer passes the file's answers beside the input.
  for (const name of Object.keys(input)) delete env[name];
  await hook({ root, options: { dryRun: true }, store, input: { OWNER_DISPLAY_NAME: 'Robin Finch' }, answerInput: { answers: input } });
  for (const [name, value] of Object.entries(input)) assert.equal(projected[name], value);

  delete env.RER_IMPORT_DOOR;
  await saveSecrets(root, 'production', { RER_IMPORT_DOOR: 'on' });
  await hook({ root, options: { dryRun: true }, store });
  assert.equal(projected.RER_IMPORT_DOOR, 'on');
  assert.ok(command.includes('--import-door-source'));
  env.RER_IMPORT_DOOR = 'off';
  await hook({ root, options: { dryRun: true }, store });
  assert.equal(projected.RER_IMPORT_DOOR, 'off');
  assert.ok(!command.includes('--import-door-source'));
});

test('Native deploy confirms publication after the owner claim and honors a staged review', async t => {
  const origin = 'https://app.synthetic.example';
  const config = { setupToken: hex(), setupOperatorDisplayName: 'Acme owner' };
  let status = 303, error = 'already_initialized', state = 'claimed', stateReads = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.origin, origin);
    if (url.pathname === '/auth/bootstrap') {
      assert.equal(options.redirect, 'manual');
      assert.equal(options.method, 'POST');
      assert.equal(options.headers.Origin, origin);
      assert.equal(options.headers['X-Lamp-Resume-First-Run'], '1');
      const body = JSON.parse(options.body);
      assert.equal(body.displayName, config.setupOperatorDisplayName);
      assert.ok(body.token === config.setupToken, 'the deployer sends the bootstrap credential');
      return status === 303 ? new Response(null, { status }) : Response.json({ error }, { status });
    }
    assert.equal(url.pathname, '/setup/state');
    assert.equal(options.redirect, 'error');
    stateReads++;
    return Response.json({ state });
  });
  assert.equal(await claimDeploymentOwner(origin, config, false), 'claimed');
  status = 409;
  assert.equal(await claimDeploymentOwner(origin, config, false), 'kept');
  state = 'unclaimed';
  assert.equal(await claimDeploymentOwner(origin, config, true), 'kept');
  assert.equal(stateReads, 2, 'manual review keeps publication pending');
  state = 'unexpected';
  await assert.rejects(claimDeploymentOwner(origin, config, false), /unknown first-run state/);
  error = 'claim_unavailable';
  await assert.rejects(claimDeploymentOwner(origin, config, true), /HTTP 409/);
  assert.equal(stateReads, 3, 'only a successful owner claim leads to a publication check');
});

test('native deploy retries a pending publication after a dead publisher’s lease expires', async t => {
  const origin = 'https://app.synthetic.example';
  const config = { setupToken: hex(), setupOperatorDisplayName: 'Acme owner' };
  let now = 1000, resumes = 0, stateReads = 0;
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.origin, origin);
    if (url.pathname === '/auth/bootstrap') {
      resumes++;
      return Response.json({ error: 'already_initialized' }, { status: 409 });
    }
    assert.equal(url.pathname, '/setup/state');
    if (stateReads++ === 0) {
      now += 5 * 60_000;
      return Response.json({ state: 'unclaimed' });
    }
    assert.equal(resumes, 2, 'the deployer must authenticate again after the lease expires');
    return Response.json({ state: 'claimed' });
  });
  assert.equal(await claimDeploymentOwner(origin, config, false), 'kept');
});

// The network edge is the only fake: fetch answers, and time does not pass.
const host = 'status.example.test';
const dnsFailure = code => Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error(`getaddrinfo ${code} ${host}`), { code }) });
const retained = () => new Response('{}', { headers: { 'X-Lamp-Snapshot-Retained': 'true' } });
const answering = (status = 200) => () => new Response('{}', { status });
function seam(answers) {
  const lines = [], delays = [], calls = [];
  let clock = 0;
  return {
    lines, delays, calls,
    options: {
      fetchImpl: async url => { calls.push(url); const answer = answers.length > 1 ? answers.shift() : answers[0]; if (answer instanceof Error) throw answer; return answer(); },
      sleep: async ms => { delays.push(ms); clock += ms; },
      now: () => clock,
      log: line => lines.push(line),
    },
  };
}

test('Deploy retries a page host whose DNS answer is not there yet and completes once it serves', async () => {
  const run = seam([dnsFailure('EAI_AGAIN'), dnsFailure('ENOTFOUND'), retained]);
  assert.deepEqual(await awaitPageHostSnapshot(host, run.options), { state: 'retained' });
  assert.equal(run.calls.length, 3);
  assert.ok(run.delays[1] > run.delays[0], 'the wait grows between DNS failures');
});

test('Deploy completes with a detached page host and says it skipped the check', async () => {
  const run = seam([dnsFailure('ENOTFOUND')]);
  assert.deepEqual(await awaitPageHostSnapshot(host, run.options), { state: 'detached' });
  assert.equal(run.lines.length, 1);
  assert.match(run.lines[0], /^Page host detached: skipped\./);
  assert.ok(run.lines[0].includes(host) && run.lines[0].includes('ENOTFOUND'));
});

test('Deploy fails naming the host and the DNS code when the resolver never answers', async () => {
  const run = seam([dnsFailure('EAI_AGAIN')]);
  await assert.rejects(awaitPageHostSnapshot(host, run.options), error => error.message.includes(host) && error.message.includes('EAI_AGAIN'));
  assert.deepEqual(run.lines, []);
});

test('Deploy still fails when the page host answers but is not serving the retained snapshot', async () => {
  const run = seam([answering(503)]);
  await assert.rejects(awaitPageHostSnapshot(host, run.options), error => error.message.includes(host) && error.message.includes('HTTP 503') && /unverified/.test(error.message));
  assert.deepEqual(run.lines, []);
  const unretained = seam([answering(200)]);
  await assert.rejects(awaitPageHostSnapshot(host, unretained.options), /unverified/);
});

test('A page host behind a Cloudflare for SaaS route is checked once its DNS reaches the target, skipped until then, and still fails when the resolver never answers', async () => {
  const target = 'domains.provider.test';
  const dns = answers => async name => { const answer = answers[name]; if (answer instanceof Error) throw answer; return answer; };
  const pointed = { [host]: { chain: [target], addresses: [] } };
  const run = seam([retained]);
  assert.deepEqual(await awaitPageHostSnapshot(host, { ...run.options, target, resolve: dns(pointed) }), { state: 'retained' });
  assert.equal(run.calls.length, 1);
  const flattened = seam([retained]);
  assert.deepEqual(await awaitPageHostSnapshot(host, { ...flattened.options, target, resolve: dns({ [host]: { chain: [], addresses: ['2001:db8::1', '192.0.2.7'] }, [target]: { chain: [], addresses: ['2001:db8::1', '192.0.2.7'] } }) }), { state: 'retained' });
  for (const elsewhere of [{ [host]: { chain: ['old.example.net'], addresses: ['192.0.2.10'] }, [target]: { chain: [], addresses: ['192.0.2.7'] } }, { [host]: dnsFailure('ENOTFOUND') }]) {
    const waiting = seam([retained]);
    assert.deepEqual(await awaitPageHostSnapshot(host, { ...waiting.options, target, resolve: dns(elsewhere) }), { state: 'not-pointed' });
    assert.deepEqual(waiting.lines, [`Page host ${host} does not point at ${target} yet: skipped.`]);
    assert.equal(waiting.calls.length, 0, 'a page host that is not pointed yet is never fetched');
  }
  const failing = seam([retained]);
  await assert.rejects(awaitPageHostSnapshot(host, { ...failing.options, target, resolve: dns({ [host]: dnsFailure('EAI_AGAIN') }) }), error => error.message.includes(host) && error.message.includes('EAI_AGAIN'));
  assert.equal(failing.calls.length, 0);
});

// Exercise native setup's real input-file and configuration door. Provider
// responses are the only fake; every other outgoing request is refused.
const root = process.cwd();
const hex = () => randomBytes(32).toString('hex');
const inputs = () => ({
  LAMP_HOSTING: 'workers-dev',
  LAMP_APP_HOST: 'lamp-production.synthetic-owner.workers.dev',
  LAMP_PAGE_HOST: 'lamp-production-page.synthetic-owner.workers.dev',
  LAMP_PAGE_NAME: 'Synthetic service status', LAMP_PAGE_TAGLINE: 'Service updates',
  LAMP_PAGE_TIMEZONE: 'UTC', LAMP_ACCENT_COLOR: '#16794C',
  SETUP_OPERATOR_EMAIL: 'owner@example.test', MAIL_PROVIDER: 'rer',
  MAIL_FROM: 'status@example.test', MAIL_RELAY_URL: 'https://relay.example.test/send', MAIL_API_KEY: `synthetic-${hex()}`,
  SETUP_TOKEN: hex(), SESSION_SECRET: hex(), SUBSCRIBER_TOKEN_SECRET: hex(), WEBHOOK_SIGNING_SECRET: hex(), INSTALLATION_KEY: hex(),
});

test('Native deploy accepts the setup accent default and preserves an explicit colour', async () => {
  const { LAMP_ACCENT_COLOR: explicitAccent, ...withoutAccent } = inputs();
  const { descriptor } = await readOperations(root);

  assert.equal(dryRunInputFailure(descriptor, withoutAccent), null);
  assert.equal(realDeployInputFailure(descriptor, {
    ...withoutAccent, CLOUDFLARE_ACCOUNT_ID: 'synthetic-account', CLOUDFLARE_API_TOKEN: 'synthetic-token',
  }), null);
  assert.equal(deploymentConfig(withoutAccent).pageAccentColor, '#2563eb');
  assert.equal(deploymentConfig({ ...withoutAccent, LAMP_ACCENT_COLOR: '  ' }).pageAccentColor, '#2563eb');
  assert.equal(deploymentConfig({ ...withoutAccent, LAMP_ACCENT_COLOR: explicitAccent }).pageAccentColor, explicitAccent);
  const setupAccent = '#A84E26';
  assert.equal(accentColor(undefined, setupAccent), setupAccent);
  assert.equal(accentColor(explicitAccent, setupAccent), explicitAccent);
  assert.throws(() => accentColor('invalid', setupAccent), /LAMP_ACCENT_COLOR must be a six-digit hex colour/);
  assert.throws(() => deploymentConfig({ ...withoutAccent, LAMP_ACCENT_COLOR: 'blue' }), /LAMP_ACCENT_COLOR must be a six-digit hex colour/);
});

async function nativeSetup(directory, env, { dryRun = true, edge, environment = 'production' } = {}) {
  const file = join(directory, 'inputs.env');
  await writeFile(file, Object.entries(env).map(([key, value]) => `${key}=${value}\n`).join(''), { mode: 0o600 });
  const child = spawn(process.execPath, [join(root, 'scripts/setup.mjs'), '--environment', environment, '--env-file', file, ...(dryRun ? ['--dry-run'] : [])], {
    cwd: directory, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLOUDFLARE_|MAIL_|LAMP_|RER_|NODE_OPTIONS$)/.test(name))),
      NODE_OPTIONS: `--import=${new URL('../helpers/cloudflare-edge-preload.mjs', import.meta.url).href}`,
      LAMP_FAKE_EDGE: edge?.origin ?? 'http://127.0.0.1:1', LAMP_FAKE_EDGE_HOSTS: 'api.cloudflare.com' },
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  return { code: await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); }), output };
}

test('Native deployment keeps default resources and selects only the explicitly named public Worker and host', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-page-worker-'));
  const credentials = { CLOUDFLARE_ACCOUNT_ID: randomBytes(16).toString('hex'), CLOUDFLARE_API_TOKEN: `synthetic-${hex()}` };
  const edge = await cloudflareEdge({ accountId: credentials.CLOUDFLARE_ACCOUNT_ID, token: credentials.CLOUDFLARE_API_TOKEN, subdomain: 'synthetic-owner', workerHost: { host: 'unused.example.test', name: 'unused' }, app: () => new Response('unused') });
  try {
    const baseline = { ...inputs(), ...credentials };
    const standard = await nativeSetup(directory, baseline, { edge });
    assert.equal(standard.code, 0, standard.output);
    const defaults = JSON.parse(standard.output);
    assert.equal(defaults.pageAccentColor, baseline.LAMP_ACCENT_COLOR);
    assert.deepEqual(defaults.resources, { worker: 'lamp-production', publicWorker: 'lamp-production-page', database: 'lamp-production-db', bucket: 'lamp-production-files', queue: 'lamp-production-jobs' });
    const prefix = `synthetic-app-${randomBytes(3).toString('hex')}`;
    const pageWorker = `synthetic-page-${randomBytes(3).toString('hex')}`;
    for (const resourcePrefix of [undefined, prefix]) {
      const original = resourceNames('production', resourcePrefix);
      const selected = { ...baseline, ...(resourcePrefix ? { LAMP_RESOURCE_PREFIX: resourcePrefix } : {}),
        LAMP_PAGE_WORKER: pageWorker, LAMP_APP_HOST: `${original.worker}.synthetic-owner.workers.dev`, LAMP_PAGE_HOST: `${pageWorker}.synthetic-owner.workers.dev` };
      const run = await nativeSetup(directory, selected, { edge });
      assert.equal(run.code, 0, run.output);
      const planned = JSON.parse(run.output);
      assert.deepEqual(planned.resources, { ...original, publicWorker: pageWorker });
      assert.equal(planned.appHost, selected.LAMP_APP_HOST);
      assert.equal(planned.pageHost, selected.LAMP_PAGE_HOST);
      const toml = join(directory, 'wrangler.toml');
      await writeFile(toml, renderWranglerToml(deploymentConfig(selected), { ...planned.resources, databaseId: '00000000-0000-0000-0000-000000000000' }));
      const app = unstable_readConfig({ config: toml });
      assert.equal(app.name, original.worker);
      assert.equal(app.vars.AUTH_ORIGIN, `https://${planned.appHost}`);
      assert.ok(app.queues.consumers.length && app.triggers.crons.length);
      const built = join(directory, 'wrangler.json');
      await writeFile(built, JSON.stringify(app));
      await withPageCheckBinding(built, planned.resources, async path => {
        const boundApp = JSON.parse(await readFile(path, 'utf8'));
        assert.deepEqual(boundApp.services, [{ binding: 'PUBLIC_PAGE_WORKER', service: pageWorker }]);
      });
      await withPublicWorkerConfig(built, planned.resources, async path => {
        const page = JSON.parse(await readFile(path, 'utf8'));
        assert.equal(page.name, pageWorker);
        assert.equal(page.vars.LAMP_PAGE_HOST, planned.pageHost);
        assert.equal(page.vars.LAMP_APP_HOST, planned.appHost);
        assert.deepEqual(page.d1_databases, app.d1_databases);
        assert.deepEqual(page.r2_buckets, app.r2_buckets);
        assert.deepEqual(page.queues.producers, app.queues.producers);
        assert.equal(page.queues.consumers, undefined);
        assert.equal(page.triggers, undefined);
        assert.equal(page.migrations, undefined);
        assert.ok(!page.services?.some(service => service.binding === 'PUBLIC_PAGE_WORKER'));
        assert.ok(page.durable_objects.bindings.every(binding => binding.script_name === app.name));
      });
    }
  } finally { await edge.close(); await rm(directory, { recursive: true, force: true }); }
});

test('Native setup refuses invalid, colliding and mismatched public Worker selections before provider mutation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-page-worker-refused-'));
  const credentials = { CLOUDFLARE_ACCOUNT_ID: randomBytes(16).toString('hex'), CLOUDFLARE_API_TOKEN: `synthetic-${hex()}` };
  const edge = await cloudflareEdge({ accountId: credentials.CLOUDFLARE_ACCOUNT_ID, token: credentials.CLOUDFLARE_API_TOKEN, subdomain: 'synthetic-owner', workerHost: { host: 'unused.example.test', name: 'unused' }, app: () => new Response('unused') });
  const requests = [];
  const proxy = createServer(async (request, response) => {
    requests.push({ url: request.url, method: request.method });
    const reply = request.method === 'GET' ? await fetch(`${edge.origin}${request.url}`, { headers: request.headers }) : new Response('Unexpected provider write', { status: 500 });
    response.writeHead(reply.status, Object.fromEntries(reply.headers));
    response.end(Buffer.from(await reply.arrayBuffer()));
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const provider = { origin: `http://127.0.0.1:${proxy.address().port}` };
  try {
    const baseline = { ...inputs(), ...credentials };
    for (const patch of [
      ...['UPPER', 'bad_name', '-leading', 'trailing-', 'a'.repeat(64), 'https://page.example.test', 'lamp-production'].map(LAMP_PAGE_WORKER => ({ LAMP_PAGE_WORKER })),
      { LAMP_PAGE_WORKER: 'synthetic-page', LAMP_PAGE_HOST: 'other.synthetic-owner.workers.dev' },
      { LAMP_PAGE_WORKER: 'synthetic-page', LAMP_PAGE_HOST: 'synthetic-page.other-account.workers.dev' },
      { LAMP_PAGE_WORKER: 'synthetic-page', LAMP_HOSTING: 'custom-domain', LAMP_APP_HOST: 'app.example.test', LAMP_PAGE_HOST: 'status.example.test' },
    ]) {
      const run = await nativeSetup(directory, { ...baseline, ...patch }, { dryRun: false, edge: provider });
      assert.notEqual(run.code, 0, run.output);
      assert.match(run.output, /LAMP_PAGE_WORKER|workers-dev hosts/);
    }
    assert.deepEqual(requests, [], 'malformed or colliding local names never reach the provider');
    // A stranger on workers.dev names no host: both follow from the Worker names and the account's subdomain.
    const derived = await nativeSetup(directory, { ...baseline, LAMP_APP_HOST: '', LAMP_PAGE_HOST: '' }, { dryRun: false, edge: provider });
    assert.match(derived.output, /Lamp derived LAMP_APP_HOST=lamp-production\.synthetic-owner\.workers\.dev and LAMP_PAGE_HOST=lamp-production-page\.synthetic-owner\.workers\.dev/);
    assert.equal(requests[0].url.endsWith('/workers/subdomain'), true, 'the subdomain is read before anything else');
    assert.ok(requests.filter(request => request.url.endsWith('/workers/subdomain')).length >= 2, 'the derived hosts pass the account check that explicit ones do');
    requests.length = 0;
    const pageWorker = 'synthetic-existing-page';
    edge.upload(pageWorker, { vars: {}, secrets: {}, database: 'synthetic-database' });
    const occupied = await nativeSetup(directory, { ...baseline, LAMP_PAGE_WORKER: pageWorker, LAMP_PAGE_HOST: `${pageWorker}.synthetic-owner.workers.dev` }, { dryRun: false, edge: provider });
    assert.notEqual(occupied.code, 0, occupied.output);
    assert.ok(occupied.output.includes(pageWorker), occupied.output);
    assert.ok(requests.length, 'the occupied name was checked at the provider edge');
    assert.ok(requests.every(request => request.method === 'GET'), 'an occupied public Worker is refused before resource creation or any upload');
    const records = join(directory, '.rer/deploy');
    await mkdir(records, { recursive: true });
    const record = { version: 1, kind: 'rer-deploy-owner-state', accountId: credentials.CLOUDFLARE_ACCOUNT_ID, project: 'just-every/lamp', environment: 'production', worker: pageWorker,
      owned: { d1: {}, r2: {}, kv: {}, queues: {}, worker: { status: 'created' } }, receipt: null };
    // Base's creation record is the authority for the already selected name.
    await writeFile(join(records, 'production.page.json'), JSON.stringify(record));
    const renamed = await nativeSetup(directory, { ...baseline, LAMP_PAGE_WORKER: 'synthetic-other-page', LAMP_PAGE_HOST: 'synthetic-other-page.synthetic-owner.workers.dev' }, { dryRun: false, edge: provider });
    assert.notEqual(renamed.code, 0, renamed.output);
    assert.match(renamed.output, /owner-state-target-mismatch/);
    assert.ok(requests.every(request => request.method === 'GET'), 'a new selection cannot replace an existing recorded public Worker');
  } finally { proxy.closeAllConnections(); await new Promise(resolve => proxy.close(resolve)); await edge.close(); await rm(directory, { recursive: true, force: true }); }
});

// The stage key (account-scoped Workers, no zone scope) lists zones but is refused every zone's routes.
test('Native workers.dev setup and dry run read zone routes only to move an installed Worker', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-workers-dev-routes-'));
  const credentials = { CLOUDFLARE_ACCOUNT_ID: randomBytes(16).toString('hex'), CLOUDFLARE_API_TOKEN: `synthetic-${hex()}` };
  const zone = { id: randomBytes(16).toString('hex'), name: 'example.test', refuse: { status: 403, message: 'No access to the specified resource.' } };
  const edge = await cloudflareEdge({ accountId: credentials.CLOUDFLARE_ACCOUNT_ID, token: credentials.CLOUDFLARE_API_TOKEN, subdomain: 'synthetic-owner', zones: [zone], workerHost: { host: 'unused.example.test', name: 'unused' }, app: () => new Response('unused') });
  const requests = [];
  const proxy = createServer(async (request, response) => {
    requests.push({ url: request.url, method: request.method });
    const reply = request.method === 'GET' ? await fetch(`${edge.origin}${request.url}`, { headers: request.headers }) : new Response('Unexpected provider write', { status: 500 });
    response.writeHead(reply.status, Object.fromEntries(reply.headers));
    response.end(Buffer.from(await reply.arrayBuffer()));
  });
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const provider = { origin: `http://127.0.0.1:${proxy.address().port}` };
  const baseline = { ...inputs(), ...credentials };
  const setup = async () => { requests.length = 0; return nativeSetup(directory, baseline, { dryRun: false, edge: provider }); };
  const preflight = async (patch = {}) => {
    const before = await readdir(directory, { recursive: true });
    requests.length = 0;
    const result = await nativeSetup(directory, { ...baseline, ...patch }, { edge: provider });
    const after = (await readdir(directory, { recursive: true })).filter(name => name !== 'inputs.env');
    assert.deepEqual(after.sort(), before.filter(name => name !== 'inputs.env').sort(), 'dry run creates no deployment records or files');
    assert.ok(requests.length && requests.every(request => request.method === 'GET'), 'dry run makes provider reads only');
    return result;
  };
  const routeReads = () => requests.filter(request => request.url.endsWith('/workers/routes'));
  const install = vars => edge.upload('lamp-production', { vars, secrets: {}, database: 'synthetic-database' });
  try {
    const plan = await preflight({ LAMP_APP_HOST: '' });
    assert.equal(plan.code, 0, plan.output);
    assert.equal(JSON.parse(plan.output).appHost, baseline.LAMP_APP_HOST);
    assert.ok(requests.some(request => request.url.endsWith('/workers/subdomain')));
    assert.ok(requests.some(request => request.url.endsWith('/lamp-production/settings')));
    assert.ok(requests.some(request => request.url.endsWith('/lamp-production-page/settings')));
    assert.equal(routeReads().length, 0, 'an account-scoped key can plan a fresh install');

    const wrongAccount = await preflight({
      LAMP_APP_HOST: 'lamp-production.other-account.workers.dev',
      LAMP_PAGE_HOST: 'lamp-production-page.other-account.workers.dev',
    });
    assert.notEqual(wrongAccount.code, 0, wrongAccount.output);
    assert.match(wrongAccount.output, /LAMP_APP_HOST=lamp-production\.synthetic-owner\.workers\.dev/);
    assert.ok(requests.every(request => request.url.endsWith('/workers/subdomain')));

    const denied = await preflight({ CLOUDFLARE_API_TOKEN: `synthetic-${hex()}` });
    assert.notEqual(denied.code, 0, denied.output);
    assert.match(denied.output, /GET [^ ]*\/workers\/subdomain: HTTP 403 "Authentication error"/);

    const fresh = await setup();
    assert.equal(routeReads().length, 0, fresh.output);
    assert.ok(requests.find(request => request.method !== 'GET')?.url.endsWith('/d1/database'), `a fresh install passes the guard to its first create: ${fresh.output}`);

    install({ LAMP_APP_HOST: baseline.LAMP_APP_HOST, LAMP_PAGE_HOST: baseline.LAMP_PAGE_HOST });
    const currentPlan = await preflight();
    assert.equal(currentPlan.code, 0, currentPlan.output);
    assert.equal(routeReads().length, 0, 'unchanged workers.dev hosts need no zone reads');
    const current = await setup();
    assert.equal(routeReads().length, 0, 'a Worker already on these workers.dev hosts is not moved');
    assert.doesNotMatch(current.output, /LAMP_HOSTING=workers-dev|workers\/routes/);

    install({ LAMP_APP_HOST: 'app.example.test', LAMP_PAGE_HOST: 'status.example.test' });
    const unreadable = await setup();
    assert.notEqual(unreadable.code, 0);
    assert.match(unreadable.output, /moves the installed lamp-production \(now app\.example\.test and status\.example\.test\) to workers\.dev/);
    assert.match(unreadable.output, /GET \/zones\/[0-9a-f]+\/workers\/routes: HTTP 403 "No access to the specified resource\."/);
    assert.match(unreadable.output, /Add Zone · Workers Routes · Read/);
    assert.ok(routeReads().length && requests.every(request => request.method === 'GET'), 'a move the key cannot clear is refused before any write');
    const unreadablePlan = await preflight();
    assert.notEqual(unreadablePlan.code, 0);
    assert.equal(unreadablePlan.output, unreadable.output);

    delete zone.refuse;
    zone.routes = [{ id: randomBytes(16).toString('hex'), pattern: 'status.example.test/*', script: 'lamp-production' }];
    const routed = await setup();
    assert.notEqual(routed.code, 0);
    assert.match(routed.output, /the zone route status\.example\.test\/\* on example\.test sends visitors to lamp-production/);
    assert.ok(requests.every(request => request.method === 'GET'), 'a routed Worker is refused before any write');
    const routedPlan = await preflight();
    assert.notEqual(routedPlan.code, 0);
    assert.equal(routedPlan.output, routed.output);

    zone.refuse = { status: 502, message: 'Bad gateway' };
    const failing = await setup();
    assert.notEqual(failing.code, 0);
    assert.match(failing.output, /could not read the Workers routes on example\.test \(GET \/zones\/[0-9a-f]+\/workers\/routes: HTTP 502 "Bad gateway"\)/);
    assert.ok(requests.every(request => request.method === 'GET'), 'an unresolved provider failure is refused before any write');
    const failingPlan = await preflight();
    assert.notEqual(failingPlan.code, 0);
    assert.equal(failingPlan.output, failing.output);

    delete zone.refuse;
    zone.routes = [];
    const clearPlan = await preflight();
    assert.equal(clearPlan.code, 0, clearPlan.output);
    assert.ok(routeReads().length, 'a move is admitted after the routes are cleared');
  } finally { proxy.closeAllConnections(); await new Promise(resolve => proxy.close(resolve)); await edge.close(); await rm(directory, { recursive: true, force: true }); }
});

test('A deploy of an installed Lamp writes no route, custom domain or DNS record unless its settings change an address', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-kept-addresses-')), cwd = process.cwd(), originalFetch = globalThis.fetch;
  const credentials = { CLOUDFLARE_ACCOUNT_ID: randomBytes(16).toString('hex'), CLOUDFLARE_API_TOKEN: `synthetic-${hex()}` };
  const worker = 'lamp-production', zone = { id: randomBytes(16).toString('hex'), name: 'example.test' }, domains = [];
  const edge = await cloudflareEdge({ accountId: credentials.CLOUDFLARE_ACCOUNT_ID, token: credentials.CLOUDFLARE_API_TOKEN, subdomain: 'synthetic-owner', zones: [zone], domains, workerHost: { host: 'unused.example.test', name: 'unused' }, app: () => new Response('unused') });
  t.after(async () => { globalThis.fetch = originalFetch; process.chdir(cwd); await edge.close(); await rm(directory, { recursive: true, force: true }); });
  process.chdir(directory);
  globalThis.fetch = edgeFetch({ edge: edge.origin, hosts: ['api.cloudflare.com'], fetch: originalFetch });
  const settings = { ...inputs(), LAMP_HOSTING: 'custom-domain', LAMP_APP_HOST: 'app.example.test', LAMP_PAGE_HOST: 'status.example.test' };
  const resources = { ...resourceNames('production'), databaseId: randomBytes(16).toString('hex') };
  const plan = async (patch = {}) => {
    const config = deploymentConfig({ ...settings, ...patch });
    const planned = await plannedAddresses(deploymentOwnership(config, credentials), config);
    const file = join(directory, 'wrangler.toml');
    await writeFile(file, renderWranglerToml(planned.config, resources));
    return { ...planned, written: unstable_readConfig({ config: file }).routes, said: planned.notes.join('\n') };
  };
  const domain = hostname => ({ hostname, service: worker });
  const both = ['status.example.test', 'app.example.test'].map(pattern => ({ pattern, custom_domain: true }));
  assert.deepEqual((await plan()).written, both, 'a first deploy attaches both addresses');

  const config = deploymentConfig(settings), identity = { source: 'synthetic-installed-build', fingerprint: hex() };
  await deploymentOwnership(config, credentials).upload(false, identity, async () => edge.upload(worker, { secrets: {}, database: resources.databaseId, message: identityVars(identity).at(-1),
    vars: { LAMP_APP_HOST: config.appHost, LAMP_PAGE_HOST: config.pageHost, RER_DEPLOY_FINGERPRINT: identity.fingerprint } }));
  zone.routes = [{ pattern: 'status.example.test/*', script: worker }];
  domains.push(domain('app.example.test'));
  const kept = await plan();
  assert.equal(kept.kept, true);
  assert.equal(kept.written, undefined);
  assert.match(kept.said, /status\.example\.test is the Workers route status\.example\.test\/\* on example\.test/);
  assert.match(kept.said, /app\.example\.test is a custom domain/);

  const moved = await plan({ LAMP_APP_HOST: 'ops.example.test' });
  assert.deepEqual(moved.written, [{ pattern: 'status.example.test/*', zone_name: 'example.test' }, { pattern: 'ops.example.test', custom_domain: true }], 'a changed app host keeps the page route as it is');

  zone.refuse = { status: 403, message: 'No access to the specified resource.' };
  domains.length = 0;
  const unread = await plan();
  assert.equal(unread.written, undefined, 'a key that cannot read the addresses still updates, and leaves them alone');
  assert.match(unread.said, /could not read what serves status\.example\.test \(GET .*HTTP 403/);
  await assert.rejects(plan({ LAMP_APP_HOST: 'ops.example.test' }), /could not read what serves status\.example\.test.*Nothing was changed/);
});

// Native teardown is a public process door; only Cloudflare's network edge is
// replaced. Each run gets its own real deployment and creation records.
async function removalFixture({ lag, firstUpload = false } = {}) {
  const { removalEdge } = await import('../helpers/removal-edge.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'lamp-removal-'));
  const environment = 'synthetic-removal';
  const names = resourceNames(environment);
  const accountId = randomBytes(16).toString('hex'), token = `synthetic-lamp-${hex()}`;
  const edge = await removalEdge({accountId, token, names, lag});
  const paths = {record: join(directory, '.seed/deployment', `${environment}.json`), app: join(directory, '.rer/deploy', `${environment}.json`), page: join(directory, '.rer/deploy', `${environment}.page.json`)};
  const envFile = join(directory, 'inputs.env');
  await writeFile(envFile, `CLOUDFLARE_ACCOUNT_ID=${accountId}\nCLOUDFLARE_API_TOKEN=${token}\n`, {mode: 0o600});
  for (const path of [join(directory, '.seed/deployment'), join(directory, '.rer/deploy')]) await mkdir(path, {recursive: true});
  const appHost = `${names.worker}.synthetic-owner.workers.dev`, pageHost = `${names.publicWorker}.synthetic-owner.workers.dev`;
  await writeFile(paths.record, JSON.stringify({accountId, resources: names, appHost, pageHost}));
  for (const [page, path] of [[false, paths.app], [true, paths.page]]) {
    const worker = page ? names.publicWorker : names.worker;
    const live = edge.base.live(worker), deployment = edge.base.workers.get(worker).deployments[0];
    const owned = {worker: {status: 'created'}, d1: {}, r2: {}, kv: {}, queues: {}};
    if (!page) {
      owned.d1[names.database] = {status: 'created', id: edge.database.uuid};
      owned.r2[names.bucket] = {status: 'created', id: edge.bucket.creation_date};
      owned.queues[names.queue] = {status: 'created', id: edge.queue.queue_id};
    }
    if (firstUpload) {
      edge.base.workers.delete(worker);
      if (page) continue;
      owned.worker = null;
    }
    await writeFile(path, JSON.stringify({version: 1, kind: 'rer-deploy-owner-state', accountId, project: 'just-every/lamp', environment, worker, owned,
      receipt: firstUpload ? null : {provider: {versionId: live.id, deploymentId: deployment.id, etag: live.etag}}}));
  }
  const run = async (confirm = true) => {
    const moduleUrl = new URL('../../scripts/remove-deployment.mjs', import.meta.url).href;
    const command = `import { runRemoval } from ${JSON.stringify(moduleUrl)};
      process.exitCode = await runRemoval(process.argv.slice(1), {sleep: async () => {}});`;
    const child = spawn(process.execPath, ['--input-type=module', '--eval', command, '--', '--environment', environment, '--env-file', envFile, ...(confirm ? ['--yes'] : [])], {
      cwd: directory, timeout: 45000, stdio: ['ignore', 'pipe', 'pipe'],
      env: {...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLOUDFLARE_|LAMP_|RER_|NODE_OPTIONS$)/.test(name))),
        NODE_OPTIONS: `--import=${new URL('../helpers/cloudflare-edge-preload.mjs', import.meta.url).href}`, LAMP_FAKE_EDGE: edge.origin, LAMP_FAKE_EDGE_HOSTS: 'api.cloudflare.com'},
    });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    return {code: await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); }), output};
  };
  return {edge, paths, names, run, directory, config: {environment, appHost, pageHost, hosting: 'workers-dev'},
    credentials: {CLOUDFLARE_ACCOUNT_ID: accountId, CLOUDFLARE_API_TOKEN: token}, async close() { await edge.close(); await rm(directory, {recursive: true, force: true}); }};
}

test('Native removal waits for deletion to settle and uses one bulk purge for the recorded bucket', async () => {
  for (const scenario of ['full', 'half', 'retired-records', 'partial-setup']) {
    const fixture = await removalFixture(scenario === 'partial-setup' ? { lag: 1, firstUpload: true } : undefined);
    const {edge, paths, names} = fixture;
    try {
      if (scenario !== 'full') {
        edge.base.workers.delete(names.publicWorker);
        edge.base.workers.delete(names.worker);
        edge.namespaces.delete(names.worker);
        edge.databases.delete(names.database);
        edge.queues.delete(names.queue);
        // The first target's state can already have been retired.
        await rm(paths.page, { force: true });
      }
      if (scenario === 'retired-records') {
        edge.buckets.delete(names.bucket);
        edge.objects.clear();
        await rm(paths.app);
      }
      if (scenario === 'partial-setup') {
        edge.buckets.delete(names.bucket);
        edge.objects.clear();
        await rm(paths.record);
        await rm(paths.app);
        const reuseAt = new Date(Date.now() + 30_000).toISOString();
        edge.bucketReuseAfter = reuseAt;
        // An earlier remover saw absence. The provider still refuses the name.
        for (const attempt of [1, 2]) {
          const { environment, appHost, pageHost } = fixture.config;
          const setup = await nativeSetup(fixture.directory, { ...inputs(), ...fixture.credentials, LAMP_APP_HOST: appHost, LAMP_PAGE_HOST: pageHost }, { dryRun: false, edge, environment });
          assert.notEqual(setup.code, 0, setup.output);
          assert.match(setup.output, /HTTP 409/);
          assert.ok(setup.output.includes(names.bucket) && setup.output.includes(reuseAt));
          assert.ok(setup.output.includes(`rer deploy --environment ${environment}`));
          const record = JSON.parse(await readFile(paths.app, 'utf8'));
          assert.equal(record.owned.d1[names.database].id, edge.database.uuid);
          assert.deepEqual(record.owned.r2, {});
          assert.equal(edge.writes.filter(row => row.path === '/d1/database' && row.method === 'POST').length, 1, `setup attempt ${attempt} reuses its own database`);
        }
      }
      const result = await fixture.run();
      assert.equal(result.code, 0, result.output);
      assert.match(result.output, /read back: none remains/);
      if (scenario === 'full') {
        const deletes = edge.writes.filter(({method}) => method === 'DELETE');
        assert.equal(deletes[0]?.path, `/workers/scripts/${names.publicWorker}`, 'the public Worker is removed before the app or its resources');
      }
      if (scenario === 'full' || scenario === 'half') {
        assert.equal(edge.jobs.size, 1, 'the entire bucket is cleared by one bulk job');
        assert.ok(edge.writes.every(({path}) => !path.includes('/objects/')), 'the purge needs no per-object writes');
      }
      if (scenario === 'retired-records') assert.deepEqual(edge.writes, [], 'retired creation records require complete readback, never fresh deletion authority');
      assert.equal(edge.objects.size, 0);
      assert.deepEqual([...edge.base.workers.keys()], ['synthetic-other']);
      assert.deepEqual([...edge.databases.values()], [edge.foreign.database]);
      assert.deepEqual([...edge.buckets.values()], [edge.foreign.bucket]);
      assert.deepEqual([...edge.queues.values()], [edge.foreign.queue]);
      assert.deepEqual([...edge.namespaces.values()], [edge.foreign.namespace]);
      for (const path of Object.values(paths)) await assert.rejects(readFile(path), {code: 'ENOENT'});
    } finally { await fixture.close(); }
  }
});

test('Native removal requires confirmation and refuses replaced identities before writes', async () => {
  const fixture = await removalFixture();
  const {edge, paths, names} = fixture;
  try {
    const unconfirmed = await fixture.run(false);
    assert.notEqual(unconfirmed.code, 0);
    assert.deepEqual(edge.writes, []);
    const original = await readFile(paths.app, 'utf8');
    const replaced = JSON.parse(original);
    replaced.owned.r2[names.bucket].id = '2026-11-16T00:00:00.000Z';
    await writeFile(paths.app, JSON.stringify(replaced));
    // The public target must also pass its original identity check.
    const page = JSON.parse(await readFile(paths.page, 'utf8'));
    page.receipt.provider.etag = 'synthetic-replaced';
    const pageOriginal = await readFile(paths.page, 'utf8');
    await writeFile(paths.page, JSON.stringify(page));
    const wrongWorker = await fixture.run();
    assert.notEqual(wrongWorker.code, 0);
    assert.match(wrongWorker.output, /owned-resource-replaced/);
    assert.deepEqual(edge.writes, []);
    // Skip the already absent public target to prove bucket identity preflight.
    await writeFile(paths.page, pageOriginal);
    edge.base.workers.delete(names.publicWorker);
    const wrongBucket = await fixture.run();
    assert.notEqual(wrongBucket.code, 0);
    assert.match(wrongBucket.output, /owned-resource-replaced/);
    assert.deepEqual(edge.writes, []);
    await rm(paths.app);
    edge.base.workers.delete(names.worker);
    const missingRecord = await fixture.run();
    assert.notEqual(missingRecord.code, 0);
    assert.match(missingRecord.output, /unrecorded-resource/);
    assert.deepEqual(edge.writes, [], 'missing creation records cannot retire the outer deployment record while named data remains');
    assert.ok(await readFile(paths.record));
  } finally { await fixture.close(); }
});

test('Native removal retains resumable records after provider refusal', async () => {
  const fixture = await removalFixture({lag: 1});
  const {edge, paths, names} = fixture;
  try {
    edge.denyBucket = true;
    const refused = await fixture.run();
    assert.notEqual(refused.code, 0);
    assert.match(refused.output, /remove-incomplete/);
    assert.ok(refused.output.includes(names.bucket));
    assert.match(refused.output, /same command again resumes/);
    assert.ok(await readFile(paths.app));
    assert.ok(await readFile(paths.record));
    edge.denyBucket = false;
    const resumed = await fixture.run();
    assert.equal(resumed.code, 0, resumed.output);
    assert.match(resumed.output, /none remains/);
    assert.deepEqual([...edge.buckets.values()], [edge.foreign.bucket]);
  } finally { await fixture.close(); }
});

test('Native deploy retry and removal adopt a marked Worker after the provider queue step fails', async () => {
  for (const recovery of ['retry', 'remove']) {
    const fixture = await removalFixture({lag: 1, firstUpload: true});
    const {edge, paths, names} = fixture;
    const cwd = process.cwd(), originalFetch = globalThis.fetch;
    try {
      process.chdir(fixture.directory);
      globalThis.fetch = edgeFetch({edge: edge.origin, hosts: ['api.cloudflare.com'], fetch: originalFetch});
      const ownership = deploymentOwnership(fixture.config, fixture.credentials);
      const first = {source: 'synthetic-first-build', fingerprint: hex()};
      const publish = (identity, door) => {
        const args = identityVars(identity);
        const vars = Object.fromEntries(args.flatMap((arg, index) => arg === '--var' ? [args[index + 1].split(':')] : []));
        if (door !== undefined) vars.RER_IMPORT_DOOR = door;
        edge.base.upload(names.worker, {vars, secrets: {}, database: edge.database.uuid,
          message: args.includes('--message') ? args[args.indexOf('--message') + 1] : undefined});
      };
      await assert.rejects(ownership.upload(false, first, async door => {
        assert.equal(door, 'on', 'saved consent can initialize a genuinely new Worker');
        throw new Error('Cloudflare queue setup failed with code 10500');
      }, { requestedDoor: 'on', preserveDoor: true }), /10500/);
      const pending = JSON.parse(await readFile(paths.app, 'utf8'));
      assert.equal(pending.pendingUpload.fingerprint, first.fingerprint);
      assert.ok(!pending.pendingUpload.provider, 'the provider did not show the upload immediately after the failure');
      publish(first, 'off');
      const partialVersion = edge.base.live(names.worker).id;
      if (recovery === 'retry') {
        await ownership.checkWorkers();
        const reconciled = JSON.parse(await readFile(paths.app, 'utf8'));
        assert.equal(reconciled.pendingUpload.provider.versionId, partialVersion, 'preflight adopts the exact active version');
        const next = {source: 'synthetic-second-build', fingerprint: hex()};
        const localFetch = globalThis.fetch;
        let missingSettings = false;
        globalThis.fetch = async (input, init) => {
          if (!missingSettings && new URL(input).pathname.endsWith(`/workers/scripts/${names.worker}/settings`)) {
            const { pendingUpload } = JSON.parse(await readFile(paths.app, 'utf8'));
            if (pendingUpload?.fingerprint === next.fingerprint && pendingUpload.previous?.versionId === partialVersion) {
              missingSettings = true;
              return Response.json({ success: false, errors: [{ code: 10404, message: 'Worker does not exist' }] }, { status: 404 });
            }
          }
          return localFetch(input, init);
        };
        const retry = () => ownership.upload(false, next, async door => publish(next, door), { requestedDoor: 'on', preserveDoor: true });
        const versions = edge.base.workers.get(names.worker).versions.length;
        await assert.rejects(retry(), /could not verify the installed import setting/i);
        assert.ok(missingSettings, 'settings disappeared after custody verified the installed Worker');
        assert.equal(edge.base.workers.get(names.worker).versions.length, versions, 'uncertain consent stops before upload');
        globalThis.fetch = localFetch;
        await retry();
        const completed = JSON.parse(await readFile(paths.app, 'utf8'));
        assert.equal(completed.receipt.provider.versionId, edge.base.live(names.worker).id);
        assert.equal(completed.receipt.source.sha, next.source);
        assert.ok(!completed.pendingUpload);
        const installedDoor = () => edge.base.live(names.worker).bindings.find(({ name }) => name === 'RER_IMPORT_DOOR')?.text;
        assert.equal(installedDoor(), 'off');
        const reopened = { source: 'synthetic-owner-input', fingerprint: hex() };
        await ownership.upload(false, reopened, async door => publish(reopened, door), { requestedDoor: 'on' });
        assert.equal(installedDoor(), 'on');
        const bare = { source: 'synthetic-without-setting', fingerprint: hex() };
        await ownership.upload(false, bare, async () => publish(bare), { requestedDoor: 'on' });
        const update = { source: 'synthetic-saved-input', fingerprint: hex() };
        await ownership.upload(false, update, async door => publish(update, door), { requestedDoor: 'on', preserveDoor: true });
        assert.equal(installedDoor(), undefined, 'a Worker without the setting stays without it: its Business link decides');
        const built = join(fixture.directory, 'built.json');
        await writeFile(built, JSON.stringify({ name: names.worker, vars: { LAMP_APP_HOST: 'app.example.test', RER_IMPORT_DOOR: 'on' } }));
        for (const door of [undefined, 'off']) {
          const { vars } = await withImportDoor(built, door, async path => JSON.parse(await readFile(path, 'utf8')));
          assert.deepEqual(vars, { LAMP_APP_HOST: 'app.example.test', ...(door && { RER_IMPORT_DOOR: door }) });
        }
      }
      const result = await fixture.run();
      assert.equal(result.code, 0, result.output);
      assert.ok(!edge.base.workers.has(names.worker), 'the CLI deletes the proven Worker');
      assert.deepEqual([...edge.base.workers.keys()], ['synthetic-other']);
      assert.deepEqual([...edge.databases.values()], [edge.foreign.database]);
      assert.deepEqual([...edge.buckets.values()], [edge.foreign.bucket]);
      assert.deepEqual([...edge.queues.values()], [edge.foreign.queue]);
      for (const path of Object.values(paths)) await assert.rejects(readFile(path), {code: 'ENOENT'});
    } finally {
      globalThis.fetch = originalFetch;
      process.chdir(cwd);
      await fixture.close();
    }
  }
});
