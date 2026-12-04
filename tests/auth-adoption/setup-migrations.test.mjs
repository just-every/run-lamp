import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadTypescript } from '../reference-storage/runtime.mjs';
import { cloudflareEdge } from '../helpers/cloudflare-edge.mjs';
import { reachBuiltWorkerOptions } from '../e2e/helpers/reach-built-worker.mjs';
import { assertMigrationObservation, schemaProbeClock } from '../e2e/helpers/health-schema-proof.mjs';
import { platformLedgerRows } from '../../scripts/platform-ledger.mjs';
import { rememberSetupAnswers } from '@runeditrun/rer/internal/cli/setup-answers.mjs';
import { adapter, commandAdapter } from '../../scripts/installer/local.mjs';
import { adoptTrialOwnerName, adoptUnfinishedPage, parseFirstRun } from '../../scripts/installer/first-run.mjs';
import { setupPageSettingsStatement } from '../../scripts/ops-config.mjs';
import { unstable_readConfig } from 'wrangler';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler'))('miniflare');

// scripts/setup.mjs, run as `pnpm setup:cloudflare` runs it, against the fake Cloudflare edge and a stand-in
// wrangler (../helpers/fake-wrangler.mjs). Only Cloudflare and wrangler are substituted; the migration list is
// this checkout's own migrations/core.
const root = process.cwd();
const shipped = (await readdir(join(root, 'migrations/core'))).filter(name => name.endsWith('.sql')).sort();

async function setup(directory, edge, credentials, limit, interrupt = false) {
  const hex = () => randomBytes(32).toString('hex');
  const environment = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLOUDFLARE_|MAIL_|LAMP_|NODE_OPTIONS$)/.test(name))), ...credentials,
    LAMP_APP_HOST: 'app.example.test', LAMP_PAGE_HOST: 'page.example.test', LAMP_PAGE_NAME: 'Synthetic setup', LAMP_PAGE_TAGLINE: 'Setup migrations', LAMP_PAGE_TIMEZONE: 'UTC', LAMP_ACCENT_COLOR: '#16794C',
    SETUP_OPERATOR_EMAIL: 'owner@example.test', MAIL_PROVIDER: 'rer', MAIL_FROM: 'lamp@example.test', MAIL_API_KEY: `synthetic-${hex()}`, MAIL_RELAY_URL: 'https://relay.example.test/api/managed-mail/send',
    SESSION_SECRET: hex(), SUBSCRIBER_TOKEN_SECRET: hex(), WEBHOOK_SIGNING_SECRET: hex(), SETUP_TOKEN: hex(), INSTALLATION_KEY: hex(),
    NODE_OPTIONS: `--import=${new URL('../helpers/cloudflare-edge-preload.mjs', import.meta.url).href}`, LAMP_FAKE_EDGE: edge.origin, LAMP_FAKE_EDGE_HOSTS: 'api.cloudflare.com',
    LAMP_FAKE_WRANGLER_STATE: join(directory, 'ledger.json'), LAMP_FAKE_WRANGLER_ROOT: root,
    LAMP_FAKE_WRANGLER_INTERRUPT: String(interrupt),
  };
  if (limit !== undefined) environment.LAMP_FAKE_WRANGLER_LIMIT = String(limit);
  const child = spawn('pnpm', ['run', 'setup:cloudflare', '--', '--environment', 'setup-migrations'], { cwd: directory, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], env: environment });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  const code = await new Promise(resolve => child.once('close', resolve));
  const ledger = JSON.parse(await readFile(join(directory, 'ledger.json'), 'utf8'));
  return { code, output, ledger };
}

test('setup accepts an empty public page, an ordered layout, or an explicit request for review', async () => {
  for (const value of [undefined, '', '  ', '{}']) {
    assert.deepEqual(parseFirstRun(value), { components: [], groups: [] });
  }
  assert.equal(parseFirstRun('review'), null);
  assert.deepEqual(parseFirstRun('{"components":[" API "],"groups":[{"name":" Store ","components":["Billing"]}]}'),
    { components: ['API'], groups: [{ name: 'Store', components: ['Billing'] }] });
  assert.throws(() => parseFirstRun('{'), /LAMP_FIRST_RUN/);
  assert.throws(() => parseFirstRun('{"components":["API"," api "]}'), /Component 2 duplicates component 1/);
  assert.throws(() => parseFirstRun('{"groups":[{"name":"Store","components":[""]}]}'), /Group 1, component 1 is empty/);

  // The same answers must survive the separately shipped Management integration.
  const { createPlanGenerator } = await loadTypescript('management/integration/plan.ts');
  const sha256 = async bytes => createHash('sha256').update(bytes).digest('hex');
  const generatePlan = createPlanGenerator({ sha256, validatePlan: async () => {} });
  const variables = {
    LAMP_APP_HOST: 'app.harbor.test', LAMP_PAGE_HOST: 'status.harbor.test',
    LAMP_PAGE_NAME: 'Harbor Finch', LAMP_PAGE_TAGLINE: 'Service availability',
    LAMP_PAGE_TIMEZONE: 'UTC', LAMP_ACCENT_COLOR: '#163c60', SETUP_OPERATOR_EMAIL: 'owner@harbor.test', MAIL_PROVIDER: 'none',
  };
  const { revisePlan } = await loadTypescript('management/integration/revision.ts');
  const relay = { ...variables, MAIL_PROVIDER: 'rer', MAIL_FROM: 'status@harbor.test', MAIL_RELAY_URL: 'https://relay.harbor.test/send' };
  const siteKey = 'fixture-public-sitekey';
  const plan = await generatePlan('harbor', 'production', { ...relay, MAIL_RECIPIENTS: 'owner', MAIL_SUBSCRIBE_SITE_KEY: siteKey });
  assert.equal(plan.publicVariables.MAIL_RECIPIENTS, 'owner');
  assert.equal(plan.publicVariables.MAIL_SUBSCRIBE_SITE_KEY, undefined, 'an owner limit ignores a supplied sitekey');
  assert.ok(plan.optionalSecretNames.includes('MAIL_PHYSICAL_ADDRESS'));
  const revise = values => revisePlan(plan, { publicVariables: values, secretNames: [] });
  await assert.rejects(revise({ MAIL_RECIPIENTS: 'subscribers' }), /MAIL_SUBSCRIBE_SITE_KEY/);
  assert.equal(plan.publicVariables.MAIL_RECIPIENTS, 'owner', 'a refused change preserves owner-only mail');
  await revise({ MAIL_RECIPIENTS: 'subscribers', MAIL_SUBSCRIBE_SITE_KEY: siteKey });
  assert.equal(plan.publicVariables.MAIL_RECIPIENTS, 'subscribers');
  assert.equal(plan.publicVariables.MAIL_SUBSCRIBE_SITE_KEY, siteKey);
  plan.secretNames.push('MAIL_PHYSICAL_ADDRESS'); // Management has stored the optional address and bound it.
  await revise({ MAIL_RECIPIENTS: 'owner' });
  assert.ok(plan.secretNames.includes('MAIL_PHYSICAL_ADDRESS'));
  assert.ok(!plan.optionalSecretNames.includes('MAIL_PHYSICAL_ADDRESS'));
  assert.equal(plan.publicVariables.MAIL_SUBSCRIBE_SITE_KEY, undefined, 'revocation also removes the form sitekey');
  await assert.rejects(generatePlan('harbor', 'production', { ...variables, MAIL_RECIPIENTS: 'subscribers' }), /requires MAIL_PROVIDER=rer/);
  await assert.rejects(generatePlan('harbor', 'production', { ...relay, MAIL_RECIPIENTS: 'subscribers' }), /MAIL_SUBSCRIBE_SITE_KEY/);
  for (const answer of [undefined, 'review', JSON.stringify({ components: ["Harbor's API"], groups: [] })]) {
    const plan = await generatePlan('harbor', 'production', { ...variables, LAMP_FIRST_RUN: answer });
    // The exported recipe builds the database the signed claim actually uses.
    const core = plan.migrations.filter(migration => migration.name.startsWith('core-'));
    assert.deepEqual(core.map(migration => migration.name), shipped.map(name => 'core-' + name));
    for (const migration of core) {
      const sql = await readFile(join(root, 'migrations/core', migration.name.slice('core-'.length)), 'utf8');
      assert.equal(migration.sha256, await sha256(sql));
      assert.equal(migration.sql, sql);
    }
    const initializer = plan.migrations.at(-1);
    assert.equal(initializer.name, 'setup-initial-page.sql');
    assert.equal(initializer.sha256, await sha256(initializer.sql));
    const db = new DatabaseSync(':memory:');
    try {
      for (const migration of plan.migrations) db.exec(migration.sql);
      assert.equal(db.prepare('SELECT page_name FROM page_settings').get().page_name, 'Harbor Finch');
      const staged = db.prepare("SELECT evidence_key FROM setup_readiness WHERE step = 'first-run-answers'").get();
      assert.equal(staged.evidence_key, answer === 'review' ? 'review' : JSON.stringify(parseFirstRun(answer)));
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM oa_bootstrap').get().n, 0);
    } finally { db.close(); }
  }
});

test('setup rejects layouts that cannot fit in a deployment SQL statement', () => {
  const components = Array.from({ length: 200 }, (_, index) => `${index} ${"O'Brien ".repeat(14)}`);
  const groups = Array.from({ length: 6 }, (_, index) => ({ name: `Group ${index}`, components }));
  assert.throws(() => parseFirstRun(JSON.stringify({ groups })), /LAMP_FIRST_RUN.*too large/);
});

test('setup recovers the previous trial profile when rer saves only the nondefault answers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-trial-profile-'));
  try {
    await mkdir(join(directory, 'src'));
    await writeFile(join(directory, 'src/first-run.json'), '{}');
    const { target, ...defaults } = await commandAdapter.input.defaults(directory);
    const previous = { ...defaults, SETUP_OPERATOR_EMAIL: 'owner@trial.test', LAMP_PAGE_TAGLINE: 'Original draft' };
    const project = { root: directory, adapter: commandAdapter, setupSeed: { model: { safeKeys: Object.keys(previous) } } };
    await rememberSetupAnswers(project, previous);
    const sparse = JSON.parse(await readFile(join(directory, '.seed/installer/setup-answers.json'), 'utf8'));
    assert.deepEqual(sparse, { SETUP_OPERATOR_EMAIL: previous.SETUP_OPERATOR_EMAIL, LAMP_PAGE_TAGLINE: 'Original draft' });
    // Base has already moved the trial email to the new owner's address in .dev.vars.
    const companyEmail = 'pat@example.test';
    const bindings = { ...previous, SETUP_OPERATOR_EMAIL: companyEmail };
    const dotenv = Object.entries(bindings).map(([key, value]) => key + '=' + JSON.stringify(value)).join('\n');
    await writeFile(join(directory, '.dev.vars'), dotenv, { mode: 0o600 });
    const context = { root: directory, input: { ...bindings, target, LAMP_PAGE_NAME: 'Company status', OWNER_DISPLAY_NAME: 'Pat' } };
    await adapter.hooks.prepare(context);
    assert.deepEqual(context.previousProfile, previous);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('company answers adopt an unfinished trial profile and preserve edited, completed and restored pages', async () => {
  const db = new DatabaseSync(':memory:');
  const before = { LAMP_PAGE_NAME: 'Status', LAMP_PAGE_TAGLINE: 'Current status', LAMP_ACCENT_COLOR: '#2563eb', LAMP_PAGE_TIMEZONE: 'UTC' };
  const after = { ...before, LAMP_PAGE_NAME: "Rook's status", LAMP_PAGE_TIMEZONE: 'Europe/Dublin' };
  try {
    for (const name of shipped) db.exec(await readFile(join(root, 'migrations/core', name), 'utf8'));
    db.exec(setupPageSettingsStatement({
      pageName: before.LAMP_PAGE_NAME, pageTagline: before.LAMP_PAGE_TAGLINE, pageTimezone: before.LAMP_PAGE_TIMEZONE,
      pageAccentColor: before.LAMP_ACCENT_COLOR, pageHost: 'status.localhost', mailFromAddress: '',
    }));
    assert.equal(adoptUnfinishedPage(undefined, after), '', 'no prior setup profile to adopt after restore');
    const trial = { SETUP_OPERATOR_EMAIL: 'owner@local-lamp.test', OWNER_DISPLAY_NAME: 'Owner' };
    const owner = { SETUP_OPERATOR_EMAIL: 'river@example.test', OWNER_DISPLAY_NAME: 'River Hall' };
    const name = adoptTrialOwnerName('/local-lamp', trial, owner);
    db.exec("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('original','river@example.test','Owner','owner','active',0)");
    db.exec("INSERT INTO oa_bootstrap(singleton,claim_id,claimed_at) VALUES(1,'original',0)");
    db.exec(name);
    assert.equal(db.prepare("SELECT display_name FROM oa_operators WHERE id='original'").get().display_name, owner.OWNER_DISPLAY_NAME);
    assert.equal(adoptTrialOwnerName('/local-lamp', owner, owner), '', 'a retained owner is outside trial adoption');
    db.exec("UPDATE oa_operators SET display_name='Edited' WHERE id='original'");
    db.exec(name);
    assert.equal(db.prepare("SELECT display_name FROM oa_operators WHERE id='original'").get().display_name, 'Edited');
    const readName = () => db.prepare('SELECT page_name FROM page_settings').get().page_name;
    db.exec(adoptUnfinishedPage(before, after));
    assert.equal(readName(), after.LAMP_PAGE_NAME);
    db.exec(adoptUnfinishedPage(before, { ...after, LAMP_PAGE_NAME: 'Earlier answers' }));
    assert.equal(readName(), after.LAMP_PAGE_NAME, 'different stored profile is preserved');
    db.exec("INSERT INTO setup_readiness VALUES ('first-run','complete','now')");
    db.exec(adoptUnfinishedPage(after, before));
    assert.equal(readName(), after.LAMP_PAGE_NAME, 'completion is permanent');
    db.exec("DELETE FROM setup_readiness WHERE step='first-run'");
    db.exec("INSERT INTO audit_entries(id,entity_type,entity_id,action,payload_json,created_at,updated_at) VALUES('edit','page-settings','default','updated','{}','now','now')");
    db.exec(adoptUnfinishedPage(after, before));
    assert.equal(readName(), after.LAMP_PAGE_NAME, 'the company edited this draft');
  } finally { db.close(); }
});

test('Setup resumes migration apply, backfills the installed-health ledger and stops safely on interruption or without progress', { timeout: 240000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-setup-migrations-'));
  const credentials = { CLOUDFLARE_ACCOUNT_ID: randomBytes(16).toString('hex'), CLOUDFLARE_API_TOKEN: `synthetic-${randomBytes(16).toString('hex')}` };
  const { externalWorkers, ...worker } = await reachBuiltWorkerOptions();
  let installation = 0;
  const runtimeOptions = () => convertV4MiniflareOptions({ port: 0, inspectorPort: 0,
    resourcePersistencePath: join(directory, 'storage', String(installation++)), workers: [{ ...worker,
      bindings: { LAMP_APP_HOST: 'app.example.test', LAMP_PAGE_HOST: 'page.example.test', AUTH_ORIGIN: 'https://app.example.test',
        MAIL_PROVIDER: 'none', SESSION_SECRET: 'synthetic-lamp-session-1'.repeat(3),
        SUBSCRIBER_TOKEN_SECRET: 'synthetic-lamp-subscriber-1'.repeat(3), WEBHOOK_SIGNING_SECRET: 'synthetic-lamp-webhook-1'.repeat(3) },
      d1Databases: { DB: 'synthetic-lamp-ledger-1' }, r2Buckets: { SNAPSHOTS: 'synthetic-lamp-ledger-1' },
      queueProducers: { JOBS: 'synthetic-lamp-ledger-1' }, queueConsumers: {},
    }, ...externalWorkers] });
  let runtime = new Miniflare(runtimeOptions());
  let db = await runtime.getD1Database('DB');
  const expected = await Promise.all(shipped.map(async name => [name, createHash('sha256').update(await readFile(join(root, 'migrations/core', name))).digest('hex')]));
  const rows = async () => (await db.prepare('SELECT name,sha256 FROM rer_migrations ORDER BY name').all()).results;
  const advance = schemaProbeClock((path, init) => runtime.dispatchFetch('https://app.example.test' + path, init));
  const observe = async () => {
    await advance();
    const response = await runtime.dispatchFetch('https://app.example.test/health');
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const observation = (await response.json()).schemaObservation;
    assertMigrationObservation(observation, expected);
    return observation;
  };
  const workersSettings = { free_tier: true };
  const edge = await cloudflareEdge({ accountId: credentials.CLOUDFLARE_ACCOUNT_ID, token: credentials.CLOUDFLARE_API_TOKEN, subdomain: 'synthetic-owner', workersSettings, d1: { prepare: (...args) => db.prepare(...args), batch: (...args) => db.batch(...args) }, workerHost: { host: 'app.example.test', name: 'lamp-setup-migrations' }, app: () => new Response('Lamp') });
  try {
    await writeFile(join(directory, 'package.json'), JSON.stringify({ private: true, scripts: { 'setup:cloudflare': `${JSON.stringify(process.execPath)} ${JSON.stringify(join(root, 'scripts/setup.mjs'))}` } }));
    await mkdir(join(directory, 'node_modules/wrangler/bin'), { recursive: true });
    const wrangler = join(directory, 'node_modules/wrangler/bin/wrangler.js');
    await cp(new URL('../helpers/fake-wrangler.mjs', import.meta.url), wrangler);
    await chmod(wrangler, 0o755);
    await mkdir(join(directory, 'node_modules/.bin'), { recursive: true });
    await symlink('../wrangler/bin/wrangler.js', join(directory, 'node_modules/.bin/wrangler'));
    await symlink(join(root, 'migrations'), join(directory, 'migrations'));
    const before = await runtime.dispatchFetch('https://app.example.test/health');
    assert.equal((await before.json()).schemaObservation.reason, 'ledger_missing');
    const cut = Math.ceil(shipped.length * 0.7);
    const complete = await setup(directory, edge, credentials, cut);
    assert.equal(complete.code, 0, complete.output);
    const generatedConfig = { config: join(directory, 'wrangler.toml') };
    assert.equal(unstable_readConfig(generatedConfig).limits?.cpu_ms, undefined);
    assert.match(complete.output, /setup is continuing with pass/);
    assert.match(complete.output, /Provisioned lamp-setup-migrations; migrations and page settings are initialized\./);
    assert.deepEqual(complete.ledger.applied, shipped);
    const ownerFiles = (await readdir(join(root, 'migrations/ext'))).filter(name => name.endsWith('.sql')).sort();
    const ownerLedger = await db.prepare('SELECT name FROM lamp_ext_migrations ORDER BY name').all();
    assert.deepEqual(ownerLedger.results.map(row => row.name), ownerFiles, 'the owner migrations committed in their own ledger');
    const incidentColumns = await db.prepare('PRAGMA table_info(incidents)').all();
    assert.ok(incidentColumns.results.some(row => row.name === 'statuspage_page_wide'));
    const componentColumns = await db.prepare('PRAGMA table_info(components)').all();
    assert.ok(componentColumns.results.some(row => row.name === 'statuspage_uptime_json'));
    assert.equal(complete.ledger.executed.length, 1, 'page settings are written only once the list is complete');
    const first = await observe();
    const completeRows = expected.map(([name, sha256]) => ({ name, sha256 }));
    assert.deepEqual(await rows(), completeRows, 'fresh setup records exact bytes, one complete row per applied file');
    assert.deepEqual(complete.ledger.observations[0], completeRows.slice(0, cut), 'the first short pass records only its committed subset');
    assert.equal(await platformLedgerRows(db), null, 'native health inventory does not masquerade as a managed archive ledger');
    const columns = (await db.prepare('PRAGMA table_info(rer_migrations)').all()).results;
    assert.deepEqual(columns.map(({ name, type, pk, notnull }) => ({ name, type, pk, notnull })), [
      { name: 'name', type: 'TEXT', pk: 1, notnull: 0 }, { name: 'sha256', type: 'TEXT', pk: 0, notnull: 1 },
    ], 'the native ledger has exactly the columns the observer reads');
    workersSettings.free_tier = false;
    const repeated = await setup(directory, edge, credentials);
    assert.equal(repeated.code, 0, repeated.output);
    const paid = unstable_readConfig(generatedConfig);
    const source = unstable_readConfig({ config: join(root, 'wrangler.jsonc') });
    assert.ok(paid.limits?.cpu_ms > 0);
    assert.equal(paid.limits.cpu_ms, source.limits?.cpu_ms);
    assert.deepEqual(await rows(), completeRows, 're-deploy/setup is idempotent');
    assert.equal((await observe()).inventorySha256, first.inventorySha256);
    for (const sql of ['DROP TABLE rer_migrations', 'DELETE FROM rer_migrations', 'DELETE FROM rer_migrations WHERE name IN (SELECT name FROM rer_migrations LIMIT 3)']) {
      await db.prepare(sql).run();
      const backfill = await setup(directory, edge, credentials);
      assert.equal(backfill.code, 0, backfill.output);
      assert.deepEqual(await rows(), completeRows, 'backfill restores every missing applied file and no other row');
      assert.equal((await observe()).inventorySha256, first.inventorySha256);
    }
    t.diagnostic(`PROBE: fresh apply, re-deploy, missing/empty/subset backfill -> /health ${first.state}, ${first.completeCount}, ${first.inventorySha256}`);
    t.diagnostic(`PROBE: clean early return after ${cut} -> same setup command finishes ${shipped.length} migrations`);

    for (const [limit, reason, interrupt] of [[0, /made no progress/, false], [Math.max(1, Math.floor(shipped.length / 6)), /five-pass migration budget/, false], [cut, /Synthetic interruption/, true]]) {
      // Fresh D1 per interrupted deployment, including migration effects rather
      // than merely resetting the fake's list of filenames.
      await runtime.dispose();
      runtime = new Miniflare(runtimeOptions());
      db = await runtime.getD1Database('DB');
      await writeFile(join(directory, 'ledger.json'), JSON.stringify({ applied: [], executed: [], observations: [] }));
      const short = await setup(directory, edge, credentials, limit, interrupt);
      assert.notEqual(short.code, 0, short.output);
      assert.match(short.output, reason);
      assert.doesNotMatch(short.output, /migrations and page settings are initialized/);
      assert.deepEqual(short.ledger.executed, [], 'never writes page settings on a partial schema');
      assert.deepEqual(await rows(), completeRows.filter(row => short.ledger.applied.includes(row.name)), 'only confirmed files are recorded after an interrupted apply');
      assertMigrationObservation((await (await runtime.dispatchFetch('https://app.example.test/health')).json()).schemaObservation, expected.filter(([name]) => short.ledger.applied.includes(name)));
      const missing = shipped.filter(name => !short.ledger.applied.includes(name));
      if (!interrupt) for (const name of missing) assert.ok(short.output.includes(name), `names ${name}`);
      const resumed = await setup(directory, edge, credentials);
      assert.equal(resumed.code, 0, resumed.output);
      await observe();
      t.diagnostic(`PROBE: ${reason.source} -> stops with ${short.ledger.applied.length}/${shipped.length}, no page settings`);
    }

  } finally {
    await edge.close();
    await runtime.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});
