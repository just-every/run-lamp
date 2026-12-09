import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setupPageSettingsStatement, stageFirstRunStatement } from '../../scripts/ops-config.mjs';
import { database, load } from '../operator-readiness/runtime.mjs';
import { openSnapshotCacheRuntime } from '../e2e/snapshot-cache-runtime.mjs';
import { claimKeys, signClaim } from '@runeditrun/rer/internal/modules/demo-host/claim.mjs';

test('host-configured signed owner claim creates a native Lamp session and refuses replay; a Business install opens its import door at the first bootstrap claim', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-demo-claim-'));
  const storage = await database(directory);
  const cache = await openSnapshotCacheRuntime(directory);
  try {
    const { createApp } = await load('src/core/app/server.ts');
    const origin = 'https://demo.example.test', email = 'owner@demo.invalid', installationId = crypto.randomUUID();
    const keys = await claimKeys();
    const env = { DB: storage.db, SNAPSHOT_CACHE: cache.namespace, SNAPSHOTS: storage.bucket, LAMP_LOCAL_ORIGIN: origin,
      LAMP_APP_HOST: 'demo.example.test', LAMP_PAGE_HOST: 'page.demo.example.test', MAIL_FROM_ADDRESS: 'status@demo.invalid',
      OWNER_EMAIL: email, SESSION_SECRET: crypto.randomUUID() + crypto.randomUUID(), SETUP_TOKEN: crypto.randomUUID(),
      RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys.publicKeys), RER_OWNER_CLAIM_ISSUER: origin, RER_OWNER_CLAIM_INSTALLATION_ID: installationId };
    const { app, services } = createApp(env);
    await storage.db.batch([
      storage.db.prepare(setupPageSettingsStatement({ pageName: 'Company status', pageTagline: 'Service availability',
        pageAccentColor: '#123456', pageTimezone: 'UTC', pageHost: env.LAMP_PAGE_HOST, mailFromAddress: env.MAIL_FROM_ADDRESS })),
      storage.db.prepare(stageFirstRunStatement({ components: ['Customer portal'] })),
    ]);
    const token = await signClaim(keys, { origin, installationId, email, now: Date.now() });
    const post = (claim, requestOrigin = origin) => app.fetch(new Request(origin + '/auth/owner-claim', {
      method: 'POST', headers: { Host: new URL(origin).host, Origin: requestOrigin, 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '192.0.2.1' }, body: new URLSearchParams({ token: claim }),
    }), env);
    assert.equal((await post(token, 'https://foreign.example.test')).status, 403, 'origin must match configured authority');
    const unrelated = await claimKeys();
    assert.equal((await post(await signClaim(unrelated, { origin, installationId, email, now: Date.now() }))).status, 403, 'a visitor cannot choose its own claim key');
    assert.equal(await services.overview.live.firstRunComplete(), false);
    assert.deepEqual(await services.components.list(), []);
    const admitted = await post(token);
    assert.equal(admitted.status, 303);
    assert.equal(await services.overview.live.firstRunComplete(), true, "a valid Business claim publishes the installation's answers");
    const published = await services.publicSnapshots.readArtifact('page.html');
    assert.match(new TextDecoder().decode(published.bytes), /Customer portal/);
    assert.equal((await storage.db.prepare("SELECT evidence_key FROM setup_readiness WHERE step='first-run'").first()).evidence_key, 'installer');
    assert.equal((await storage.db.prepare('SELECT operator_id FROM component_state_history').first()).operator_id, null, 'the native owner did not create this component');
    const cookie = admitted.headers.get('set-cookie').split(';')[0];
    const session = await app.fetch(new Request(origin + '/api/app/session', { headers: { Host: new URL(origin).host, Cookie: cookie, 'CF-Connecting-IP': '192.0.2.1' } }), env);
    assert.equal(session.status, 200);
    assert.equal((await session.json()).operator.email, email);
    assert.notEqual((await post(token)).status, 303, 'consumed native claim cannot be replayed');
    const providerBindings = { ...env, AI_PROVIDER_URL: 'https://ai.example.invalid/v1', AI_PROVIDER_MODEL: 'test', AI_PROVIDER_API_KEY: 'synthetic-test-credential' };
    const authorized = path => new Request(origin + path, { headers: { Host: new URL(origin).host, Cookie: cookie } });
    const ordinary = createApp(providerBindings).app;
    assert.equal((await (await ordinary.fetch(authorized('/api/app/ai/status'), providerBindings)).json()).configured, true);
    const demoBindings = { ...providerBindings, RER_DEMO: '1' }, demo = createApp(demoBindings).app;
    assert.equal((await (await demo.fetch(authorized('/api/app/ai/status'), demoBindings)).json()).configured, true, 'demo offers suggestions through its demo effect');

    await businessDoorAtFirstClaim(createApp, t);

  } finally { await cache.dispose(); await storage.runtime.dispose(); await rm(directory, { recursive: true, force: true }); }
});

test("an isolated deploy's bound page and first run are stored at rer's bootstrap claim, and not before", async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-bound-setup-'));
  const storage = await database(directory);
  const cache = await openSnapshotCacheRuntime(directory);
  try {
    const { createApp } = await load('src/core/app/server.ts');
    const { scheduledWork } = await load('src/core/app/scheduled-work.repository.ts');
    // As rer's isolated controller deploys it: two workers.dev hosts, the setup answers bound, no setup run.
    const origin = 'https://lamp-iso.example.workers.dev', setupToken = randomUUID();
    const env = { DB: storage.db, SNAPSHOT_CACHE: cache.namespace, SNAPSHOTS: storage.bucket, LAMP_LOCAL_ORIGIN: origin,
      LAMP_APP_HOST: 'lamp-iso.example.workers.dev', LAMP_PAGE_HOST: 'lamp-page-iso.example.workers.dev', MAIL_PROVIDER: 'none',
      SETUP_OPERATOR_EMAIL: 'owner@isolated.invalid', SESSION_SECRET: randomUUID() + randomUUID(), SETUP_TOKEN: setupToken,
      LAMP_PAGE_NAME: 'Harbor Finch', LAMP_PAGE_TAGLINE: 'Service availability', LAMP_PAGE_TIMEZONE: 'Europe/London',
      LAMP_ACCENT_COLOR: '#176b66', LAMP_FIRST_RUN: JSON.stringify({ components: ['Checkout'] }) };
    const { app, services } = createApp(env);
    const request = (path, init = {}) => app.fetch(new Request(origin + path, { ...init,
      headers: { Host: new URL(origin).host, Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1', ...init.headers } }), env);
    const claim = token => request('/auth/bootstrap', { method: 'POST', body: JSON.stringify({ token, displayName: 'Robin Finch', returnTo: '/app' }) });
    const page = () => storage.db.prepare("SELECT page_name, tagline, accent_color, timezone, hostname FROM page_settings WHERE id='default'").first();
    assert.equal((await request('/setup/status')).status, 409);
    assert.notEqual((await claim(randomUUID())).status, 303);
    assert.equal(await page(), null, 'a refused claim stores nothing');
    assert.equal((await claim(setupToken)).status, 303);
    assert.deepEqual({ ...await page() }, { page_name: 'Harbor Finch', tagline: 'Service availability', accent_color: '#176b66',
      timezone: 'Europe/London', hostname: 'lamp-page-iso.example.workers.dev' });
    assert.equal(await services.overview.live.firstRunComplete(), true, 'the bound first run is published at the claim');
    assert.match(new TextDecoder().decode((await services.publicSnapshots.readArtifact('page.html')).bytes), /Checkout/);
    assert.equal((await (await request('/setup/status')).json()).state, 'ready');
    assert.equal((await scheduledWork(storage.db, Date.now(), Date.now())).pageUnset, 0);
  } finally { await cache.dispose(); await storage.runtime.dispose(); await rm(directory, { recursive: true, force: true }); }
});

const doorOrigin = 'https://status-admin.example.test', doorEmail = 'owner@lamp.invalid', issuer = 'https://business.example.test', kid = 'business-1';
const json64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const keyPair = () => generateKeyPairSync('ec', { namedCurve: 'P-256' });

/** A Business-provisioned install opens its import door at the first bootstrap claim, and only there.
 * Once the platform retires SETUP_TOKEN, with the trust still bound, sign-in and the door keep answering. */
async function businessDoorAtFirstClaim(createApp, t) {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-door-claim-'));
  const rer = keyPair(), stranger = keyPair();
  const installs = [];
  // One fresh installation as RER provisions it: bootstrap claim mode (a setup
  // token) with RER's owner-claim trust, and `RER_IMPORT_DOOR` as given.
  async function install(door) {
    const state = join(directory, String(installs.length));
    const storage = await database(state), cache = await openSnapshotCacheRuntime(state);
    installs.push(storage, cache);
    const installationId = randomUUID(), setupToken = randomUUID();
    let env = { DB: storage.db, SNAPSHOT_CACHE: cache.namespace, SNAPSHOTS: storage.bucket, AUTH_ORIGIN: doorOrigin,
      LAMP_APP_HOST: new URL(doorOrigin).host, LAMP_PAGE_HOST: 'status.example.test', MAIL_FROM_ADDRESS: 'status@lamp.invalid',
      OWNER_EMAIL: doorEmail, SESSION_SECRET: randomUUID() + randomUUID(), SETUP_TOKEN: setupToken,
      RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: rer.publicKey.export({ format: 'jwk' }) }),
      RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId, RER_OWNER_CLAIM_APP_ORIGIN: doorOrigin,
      ...(door ? { RER_IMPORT_DOOR: door } : {}) };
    let { app } = createApp(env);
    const call = (path, init = {}) => app.fetch(new Request(doorOrigin + path, { ...init,
      headers: { Host: new URL(doorOrigin).host, Origin: doorOrigin, 'CF-Connecting-IP': '192.0.2.1', ...init.headers } }), env);
    const claim = token => call('/auth/bootstrap', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token, displayName: 'Owner' }) });
    let cookie;
    const settings = async () => (await (await call('/api/app/import-door/settings', { headers: { Cookie: cookie } })).json()).enabled;
    const choose = async enabled => assert.equal((await call('/api/app/import-door/settings', { method: 'PUT',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) })).status, 200);
    // RER's upload grant through the public grant door, with one real chunk.
    const upload = async ({ key = rer.privateKey, installation = installationId } = {}) => {
      const bytes = Buffer.from(JSON.stringify({ source: 'statuspage', files: [] }));
      const iat = Math.floor(Date.now() / 1000), sha = createHash('sha256').update(bytes).digest('hex');
      const input = `${json64({ alg: 'ES256', typ: 'rer-import-grant+jwt', kid })}.${json64({ v: 1, iss: issuer, aud: doorOrigin,
        installationId: installation, email: doorEmail, jti: randomUUID(), iat, exp: iat + 300, action: 'uploads', namespace: 'statuspage',
        maxBytes: 1 << 20, maxChunks: 4, maxRecords: 100 })}`;
      const grant = `${input}.${sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
      const response = await call('/api/rer/import/uploads', { method: 'POST', headers: { Authorization: `Bearer ${grant}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'statuspage.json', bundleSha256: sha, totalBytes: bytes.length, totalChunks: 1, index: 0, chunkSha256: sha, base64: bytes.toString('base64') }) });
      return { status: response.status, body: await response.json() };
    };
    // RER's own signed owner claim for this installation, and the answer of the claim route.
    const signedClaim = () => {
      const iat = Math.floor(Date.now() / 1000);
      const input = `${json64({ alg: 'ES256', typ: 'rer-owner-claim+jwt', kid })}.${json64({ v: 1, iss: issuer, aud: doorOrigin, installationId, email: doorEmail, jti: randomUUID(), iat, exp: iat + 300 })}`;
      return `${input}.${sign('sha256', Buffer.from(input), { key: rer.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
    };
    const ownerClaim = async (init = {}) => { const response = await call('/auth/owner-claim', init); return { status: response.status, body: await response.json() }; };
    // The platform retires the token after the claim: the same installation, redeployed without SETUP_TOKEN.
    const retire = () => { const { SETUP_TOKEN, ...retired } = env; env = retired; ({ app } = createApp(env)); };
    return { storage, env, setupToken, call, claim, settings, choose, upload, signedClaim, ownerClaim, retire, signIn(response) { cookie = response.headers.get('set-cookie').split(';')[0]; } };
  }
  try {
    const business = await install('on');
    assert.equal((await business.upload()).status, 404, 'no door before the owner claims');
    assert.equal((await business.claim(randomUUID())).status, 403, 'a claim without the setup token is refused');
    assert.equal((await business.upload()).status, 404, 'a refused claim opens nothing');
    const claimed = await business.claim(business.setupToken);
    assert.equal(claimed.status, 303, 'Lamp keeps its bootstrap claim alongside RER trust');
    business.signIn(claimed);
    assert.equal(await business.settings(), true, 'the first owner claim opened the door');
    const accepted = await business.upload();
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.match(accepted.body.uploadId, /\S/);
    assert.deepEqual(await business.upload({ installation: randomUUID() }), { status: 403, body: { error: 'invalid_grant' } }, 'a grant for another installation is refused');
    assert.deepEqual(await business.upload({ key: stranger.privateKey }), { status: 403, body: { error: 'invalid_grant' } }, 'a grant signed by another key is refused');
    await business.choose(false);
    assert.equal((await business.upload()).status, 404, 'the owner turned the door off');
    assert.equal((await business.claim(business.setupToken)).status, 409, 'a second claim is refused');
    assert.equal(await business.settings(), false, 'and does not reopen the door');
    assert.equal((await business.upload()).status, 404);
    await business.choose(true);
    assert.equal((await business.upload()).status, 200, 'the owner can turn the door back on');
    business.retire();
    assert.equal((await business.call('/signin')).status, 200, 'sign-in answers after the platform retires SETUP_TOKEN with the trust bound');
    assert.equal(await business.settings(), true, "the claimed owner's session and the door still answer");
    assert.equal((await business.upload()).status, 200, 'the trust stays bound for RER grants');
    for (const init of [{}, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: business.signedClaim() }) }]) {
      assert.deepEqual(await business.ownerClaim(init), { status: 409, body: { error: 'claim_unavailable' } }, 'without SETUP_TOKEN even a signed claim is unavailable');
    }

    const selfHost = await install(undefined);
    const owner = await selfHost.claim(selfHost.setupToken);
    assert.equal(owner.status, 303);
    selfHost.signIn(owner);
    assert.equal(await selfHost.settings(), false, 'without RER_IMPORT_DOOR=on the first claim leaves the door off');
    assert.equal((await selfHost.upload()).status, 404);
    await selfHost.choose(true);
    assert.equal((await selfHost.upload()).status, 200, 'its trust is read for door grants once the owner opts in');

    await t.test('a Business owner keeps their session while verified setup retries publication', async () => {
      const installation = await install('on');
      const { storage: { db } } = installation;
      await stageCompanyFirstRun(installation, { components: ['Ticketing'] });
      await db.prepare("CREATE TRIGGER hold_ticketing BEFORE INSERT ON components BEGIN SELECT RAISE(ABORT,'test interruption'); END").run();
      const post = token => installation.call('/auth/owner-claim', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lamp-Resume-First-Run': '1' },
        body: JSON.stringify({ token }),
      });
      const first = await installation.call('/auth/owner-claim', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: installation.signedClaim() }),
      });
      assert.equal(first.status, 303);
      const cookie = first.headers.get('Set-Cookie').split(';', 1)[0];
      const session = () => installation.call('/api/app/session', { headers: { Cookie: cookie } });
      assert.equal((await (await session()).json()).operator.email, doorEmail);
      assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM setup_readiness WHERE step='first-run'").first()).n, 0);
      await db.prepare('DROP TRIGGER hold_ticketing').run();
      assert.equal((await post('invalid-claim')).status, 403);
      assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM components').first()).n, 0);
      const retried = await post(installation.signedClaim());
      assert.equal(retried.status, 409);
      assert.equal(retried.headers.has('Set-Cookie'), false);
      assert.equal((await db.prepare("SELECT evidence_key FROM setup_readiness WHERE step='first-run'").first())?.evidence_key, 'installer');
      assert.deepEqual((await db.prepare('SELECT name FROM components').all()).results, [{ name: 'Ticketing' }]);
      assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM oa_sessions').first()).n, 1);
      assert.equal((await (await session()).json()).operator.email, doorEmail);
    });

    await t.test('the installer publishes supplied components even when a private component has the same name', async () => {
      const installation = await install('on');
      await stageCompanyFirstRun(installation, { components: ['Ticketing'] });
      const runtime = createApp(installation.env);
      const hidden = await runtime.services.components.create({
        groupId: null, name: 'Ticketing', description: 'Private reference', internal: true, displayOrder: 0, note: '',
      }, null);
      assert.equal((await installation.claim(installation.setupToken)).status, 303);
      assert.deepEqual((await runtime.services.components.list()).map(({ name, internal }) => [name, internal]), [
        ['Ticketing', true], ['Ticketing', false],
      ]);
      assert.equal((await runtime.services.components.get(hidden.id)).description, 'Private reference');
      const page = new TextDecoder().decode((await runtime.services.publicSnapshots.readArtifact('page.html')).bytes);
      assert.match(page, /Ticketing/);
      assert.doesNotMatch(page, /Private reference/);
    });

    // An older unfinished installation can have transferred ownership since its original claim.
    // Base's remaining active owner can still receive the page and sign in.
    const successor = randomUUID();
    const selfHostDb = selfHost.storage.db;
    await selfHostDb.batch([
      selfHostDb.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES (?,'successor@example.test','Current owner','owner','active',?)").bind(successor, Date.now()),
      selfHostDb.prepare("UPDATE oa_operators SET status='inactive' WHERE id=(SELECT claim_id FROM oa_bootstrap WHERE singleton=1)"),
    ]);
    await recoverFirstRun(selfHost);
    assert.equal((await selfHostDb.prepare('SELECT id FROM lamp_sign_in_owner').first()).id, successor);

    const interrupted = await install('on');
    const db = interrupted.storage.db;
    await db.prepare('CREATE TRIGGER hold_import_setting BEFORE INSERT ON ik_door_settings BEGIN SELECT RAISE(IGNORE); END').run();
    const signedIn = await interrupted.claim(interrupted.setupToken);
    assert.equal(signedIn.status, 303);
    interrupted.signIn(signedIn);
    assert.equal((await interrupted.upload()).status, 404);
    await db.prepare('DROP TRIGGER hold_import_setting').run();
    const { scheduledWork } = await load('src/core/app/scheduled-work.repository.ts');
    const { runScheduledTasks } = await load('src/core/app/scheduled-tasks.ts');
    const tick = async () => {
      const now = Date.now(), work = await scheduledWork(db, now, now);
      await runScheduledTasks({ ...interrupted.env, MAIL_PROVIDER: 'none' }, now, work);
    };
    await tick();
    assert.equal((await interrupted.upload()).status, 200, 'Business can start moving in after a missed first-claim write');
    await interrupted.choose(false);
    await tick();
    assert.equal((await interrupted.upload()).status, 404, 'the schedule honors a company that turned imports off');
  } finally {
    for (const runtime of installs.reverse()) await (runtime.dispose ?? (() => runtime.runtime.dispose()))();
    await rm(directory, { recursive: true, force: true });
  }
}

async function stageCompanyFirstRun(installation, layout) {
  const { storage: { db }, env } = installation;
  await db.batch([
    db.prepare(setupPageSettingsStatement({ pageName: 'Kept company', pageTagline: 'Public services',
      pageAccentColor: '#223344', pageTimezone: 'UTC', pageHost: env.LAMP_PAGE_HOST, mailFromAddress: env.MAIL_FROM_ADDRESS })),
    db.prepare(stageFirstRunStatement(layout, true)),
  ]);
}

// A previous agent claimed this owner before it could finish publishing. The
// retained company answers resume on Lamp's schedule without a person signing in.
async function recoverFirstRun(installation) {
  const { storage: { db }, env, setupToken, claim } = installation;
  const { scheduledWork } = await load('src/core/app/scheduled-work.repository.ts');
  const { runScheduledTasks } = await load('src/core/app/scheduled-tasks.ts');
  const { createApp } = await load('src/core/app/server.ts');
  const runtime = createApp({ ...env, MAIL_PROVIDER: 'none' });
  const stage = (answers, explicit = false) => db.prepare(stageFirstRunStatement(answers, explicit)).run();
  const due = () => scheduledWork(db, Date.now(), Date.now());
  const owner = () => db.prepare('SELECT claim_id, email, role FROM oa_bootstrap b JOIN oa_operators o ON b.claim_id=o.id').first();
  const before = await owner();
  await db.prepare(setupPageSettingsStatement({ pageName: 'Kept company', pageTagline: 'Public services',
    pageAccentColor: '#223344', pageTimezone: 'UTC', pageHost: env.LAMP_PAGE_HOST, mailFromAddress: env.MAIL_FROM_ADDRESS })).run();
  await stage(null, true);
  await stage({ components: [] });
  assert.equal((await due()).firstRun, 0, 'the company kept its review choice');
  const layout = { groups: [{ name: "Buyer's tools", components: ['Store', 'Checkout'] }] };
  await stage(layout, true);
  assert.equal((await claim(setupToken)).status, 409);
  assert.deepEqual(await runtime.services.components.list(), [], 'a rejected bootstrap cannot publish the answers');

  const runDue = async () => {
    const work = await due();
    assert.equal(work.firstRun, 1);
    await runScheduledTasks(env, Date.now(), work, runtime);
  };
  // Fail the second component after the first has committed, using the real
  // repository and publisher. The next scheduled run must resume that layout.
  await db.prepare("CREATE TRIGGER hold_checkout BEFORE INSERT ON components WHEN NEW.name='Checkout' BEGIN SELECT RAISE(ABORT,'test interruption'); END").run();
  await assert.rejects(runDue, /Checkout/);
  assert.equal(await runtime.services.overview.live.firstRunComplete(), false);
  assert.deepEqual((await runtime.services.components.list()).map(c => c.name), ['Store']);
  await db.prepare('DROP TRIGGER hold_checkout').run();
  await stage({ components: ['Unrequested replacement'] }, true);
  await stage(null, true);
  const accepted = await db.prepare("SELECT evidence_key FROM setup_readiness WHERE step='first-run-answers'").first();
  assert.deepEqual(JSON.parse(accepted.evidence_key), layout, 'a retry must preserve the layout that already committed rows');
  await runDue();
  assert.equal(await runtime.services.overview.live.firstRunComplete(), true);
  assert.deepEqual((await runtime.services.components.list()).map(c => c.name), ['Store', 'Checkout']);
  assert.equal((await runtime.services.components.listGroups()).length, 1);
  assert.match(new TextDecoder().decode((await runtime.services.publicSnapshots.readArtifact('page.html')).bytes), /Checkout/);
  assert.deepEqual(await owner(), before);
  await stage({ components: ['Unrequested replacement'] }, true);
  assert.equal((await due()).firstRun, 0);
}
