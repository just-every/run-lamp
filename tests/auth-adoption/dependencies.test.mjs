import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { database, load } from '../operator-readiness/runtime.mjs';
import { migrate, openRuntime } from '../reference-storage/runtime.mjs';
import { openSnapshotCacheRuntime } from '../e2e/snapshot-cache-runtime.mjs';
import { ownerSigninDigest, OWNER_SIGNIN_SECONDS } from '@runeditrun/rer/internal/modules/operator-auth/owner-signin-grant.mjs';
import { authFixture, installationKey, otherInstallationKey, secret, setupToken } from './runtime.mjs';
import { provider } from '../fixtures/base/oidc-idp.mjs';
import { linkEdge } from '../fixtures/base/provider-edge.mjs';
import { identityVars } from '../../scripts/deployment-identity.mjs';
import { cloudflareEdge, edgeFetch } from '../helpers/cloudflare-edge.mjs';
import { deploymentConfig, resourceNames } from '../../scripts/ops-config.mjs';
import { rememberHookState, forgetHookState } from '@runeditrun/rer/internal/cli/deploy-hook-record.mjs';
import { deploymentOwnership } from '../../scripts/deployment-ownership.mjs';
import { withDeploymentSecrets } from '../../scripts/deployment-secrets.mjs';

// Real Lamp Hono routes and D1 transactions; only the external provider's network
// is substituted. The copied Base edge validates signed client assertions.
test('ACCESS-001 ACCESS-002 TEAM-001 TEAM-002 TEAM-003 TEAM-006 TEAM-007 native identity setup, provider approval, invitations and erasure keep access recoverable', async () => {
  const dir = await mkdtemp(join(process.cwd(), '.lamp-dependency-'));
  const storage = await database(dir);
  const cache = await openSnapshotCacheRuntime(dir);
  const originalFetch = globalThis.fetch;
  try {
    const { createApp } = await load('src/core/app/server.ts');
    const origin = 'https://app.example.test', issuer = 'https://identity.example.test';
    const ownerEmail = ['owner', 'example.com'].join('@');
    const idp = await provider({ issuer, clientId: 'lamp-client', redirectUri: origin + '/auth/oidc/auth/callback', alg: 'ES256', method: 'private_key_jwt', rerInterfaces: ['oidc-provider@1.0.0'], claims: { email: ownerEmail } });
    await storage.db.prepare('CREATE TABLE fixture_state(key TEXT PRIMARY KEY,value TEXT NOT NULL)').run();
    const edge = linkEdge(storage.db, issuer, 'lamp-client', Date.now, async () => (await call('/.well-known/rer-link/jwks/oidc-provider@1')).json());
    const messages = [];
    const relay = 'https://relay.example.test/api/managed-mail/send';
    globalThis.fetch = async (uri, init) => {
      if (String(uri) === relay) {
        messages.push(JSON.parse(init.body));
        return Response.json({ messageId: `<identity-${messages.length}@relay.example.test>` }, { status: 202 });
      }
      return await edge.fetch(String(uri), init) ?? idp.fetch(uri, init);
    };
    const env = { DB: storage.db, SNAPSHOT_CACHE: cache.namespace, SNAPSHOTS: storage.bucket,
      LAMP_APP_HOST: 'app.example.test', LAMP_PAGE_HOST: 'page.example.test', AUTH_ORIGIN: origin,
      SETUP_OPERATOR_EMAIL: ownerEmail, SESSION_SECRET: secret, SETUP_TOKEN: setupToken, INSTALLATION_KEY: installationKey,
      MAIL_FROM_ADDRESS: 'lamp@example.test', IDENTITY_PROVIDER: issuer, MAIL_PROVIDER: 'rer', MAIL_FROM: 'lamp@example.test', MAIL_RELAY_URL: relay, MAIL_API_KEY: 'synthetic-identity-mail-key' };
    const native = authFixture(storage.db, { origin, owner: ownerEmail });
    const { app } = createApp(env);
    const call = (path, options = {}) => {
      const request = native.request(path, options);
      request.headers.set('CF-Connecting-IP', '192.0.2.31');
      return app.fetch(request, env);
    };
    const post = (path, body = {}, cookie) => call(path, { method: 'POST', body, cookie });
    const discovery = await call('/.well-known/rer-dependencies');
    assert.equal(discovery.status, 200);
    assert.ok((await discovery.json()).dependencies.some(d => d.interface === 'oidc-provider@1' && d.optional));
    const callback = async () => {
      await call('/.well-known/rer-dependencies');
      return post('/.well-known/rer-link/callback', { issuer, code: await edge.code() });
    };
    assert.equal((await callback()).status, 403, 'configuration alone grants no link authority');
    assert.equal((await post('/auth/dependencies/setup', { issuer, token: setupToken })).status, 200);
    const bootstrap = await post('/auth/bootstrap', { token: setupToken, displayName: 'Owner' });
    assert.equal(bootstrap.status, 303);
    const bootstrapCookie = bootstrap.headers.get('set-cookie').split(';')[0];
    const bootstrapSession = await (await call('/auth/session', { cookie: bootstrapCookie })).json();
    const setup = await storage.db.prepare('SELECT owner_id,session_id FROM oa_setup_links').first();
    assert.equal(setup.owner_id, bootstrapSession.operator.id);
    assert.equal(setup.session_id, bootstrapSession.id);
    assert.equal((await callback()).status, 200, 'only the originating setup can complete its approval');
    assert.equal((await (await call('/auth/settings/identity', { cookie: bootstrapCookie })).json()).idpSignIn, true);
    assert.equal((await callback()).status, 403, 'a consumed approval cannot authorize another link');
    const proof = await native.signIn();
    assert.equal((await post('/auth/dependencies/unlink', {}, proof)).status, 200);
    assert.equal((await callback()).status, 403, 'provider continuity cannot restore unlinked trust');
    assert.equal((await post('/auth/oidc/auth/start')).status, 403);
    assert.equal((await post('/auth/settings/identity', { idpSignIn: false }, proof)).status, 200);
    const approve = () => post('/auth/dependencies/relink', { issuer }, proof);
    assert.equal((await approve()).status, 200);
    await edge.pause();
    const pending = callback();
    try {
      await edge.ready();
      assert.equal((await approve()).status, 200, 'owner replaces the pending approval while redemption waits');
    } finally { await edge.release(); }
    assert.equal((await pending).status, 503, 'stale callback fails its atomic exact-attempt fence');
    assert.equal((await storage.db.prepare('SELECT COUNT(*) n FROM rer_dependency_link').first()).n, 0);
    assert.equal((await callback()).status, 200, 'the new owner approval remains usable');
    assert.equal((await (await call('/auth/settings/identity', { cookie: proof })).json()).idpSignIn, false, 'ordinary relinking preserves the owner choice to disable sign-in');
    const disabledPage = await call('/signin');
    assert.equal((await disabledPage.text()).includes('action="/auth/oidc/auth/start"'), false);
    assert.equal((await post('/auth/oidc/auth/start')).status, 403, 'a linked provider remains unusable while sign-in is disabled');
    assert.equal((await post('/auth/settings/identity', { idpSignIn: true }, proof)).status, 200);
    const signIn = await call('/signin?returnTo=%2Fapp%2Fsettings');
    assert.equal(signIn.status, 200);
    assert.equal(signIn.headers.get('referrer-policy'), 'strict-origin');
    const formSources = signIn.headers.get('content-security-policy').split(';')
      .map(directive => directive.trim().split(/\s+/))
      .find(([name]) => name === 'form-action').slice(1);
    assert.ok(formSources.some(source => source !== "'self'" && new URL(source).origin === new URL(issuer).origin),
      'the sign-in form permits the exact provider origin');
    const html = await signIn.text();
    const providerForm = /<form method="post" action="([^"]*\/auth\/oidc\/auth\/start)">([\s\S]*?)<\/form>/.exec(html);
    assert.ok(providerForm, 'hosted sign-in exposes the enabled provider start form');
    const returnTo = /name="returnTo" value="([^"]+)"/.exec(providerForm[2])[1];
    assert.equal(returnTo, '/app/settings');
    const start = await app.fetch(new Request(new URL(providerForm[1], origin), {
      method: 'POST', headers: { Host: new URL(origin).host, Origin: origin, 'CF-Connecting-IP': '192.0.2.31', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ returnTo }),
    }), env);
    assert.equal(start.status, 303, 'the form offered by hosted sign-in starts provider authorization');
    assert.equal(new URL(start.headers.get('location')).origin, issuer);
    // The stored signing key is sealed under INSTALLATION_KEY; the provider verifies the client
    // assertion with the public key the app registered through its own JWKS route.
    idp.options.clientKey = (await (await call('/.well-known/rer-link/jwks/oidc-provider@1')).json()).keys[0];
    const authorization = await idp.authorize(start.headers.get('location'), {
      sub: 'synthetic-lamp-auth-owner', email_verified_at: Math.floor(Date.now() / 1000),
    });
    const binding = start.headers.getSetCookie()[0].split(';')[0];
    const callbackPath = `/auth/oidc/auth/callback?${new URLSearchParams(authorization)}`;
    const completed = await call(callbackPath, { cookie: binding });
    assert.equal(completed.status, 303, await completed.clone().text());
    assert.equal(completed.headers.get('location'), '/app/settings');
    const providerCookie = completed.headers.getSetCookie().map(value => value.split(';')[0]).find(value => !value.includes('oa_oidc') && value.split('=')[1]);
    assert.ok(providerCookie, 'the callback issues a native session without an existing operator cookie');
    const providerSessionResponse = await call('/api/app/session', { cookie: providerCookie });
    assert.equal(providerSessionResponse.status, 200);
    const providerSession = await providerSessionResponse.json();
    assert.deepEqual([providerSession.operator.id, providerSession.operator.email], [bootstrapSession.operator.id, env.SETUP_OPERATOR_EMAIL]);
    assert.notEqual(providerCookie, bootstrapCookie);
    assert.ok(idp.requests.some(request => request.uri === issuer + '/token' && request.method === 'POST'), 'the provider accepted the signed client assertion and PKCE exchange');
    const replay = await call(callbackPath, { cookie: binding });
    assert.equal(replay.status, 400, 'the completed callback cannot issue another session');
    assert.equal(replay.headers.has('set-cookie'), false);

    assert.equal((await post('/auth/magic-link', { email: env.SETUP_OPERATOR_EMAIL })).status, 202);
    const emailToken = new URL(messages.at(-1).text.match(/https?:\/\/[^\s]+/)[0]).searchParams.get('token');
    const emailConfirmed = await post('/auth/confirm', { token: emailToken });
    assert.equal(emailConfirmed.status, 303);
    const emailCookie = emailConfirmed.headers.get('set-cookie').split(';')[0];
    const emailSession = await (await call('/api/app/session', { cookie: emailCookie })).json();
    assert.deepEqual([emailSession.operator.id, emailSession.operator.email], [bootstrapSession.operator.id, env.SETUP_OPERATOR_EMAIL]);
    assert.notEqual(emailCookie, providerCookie, 'native email establishes an independent session after Auth sign-in');
    assert.equal((await call('/api/app/session', { cookie: proof })).status, 200, 'the earlier native email session also remains usable');

    // The same owner manages actual invitations and native sessions. Cancellation
    // invalidates the delivered link; erasure revokes access and retains an audit.
    const invite = async (email, role = "owner") => {
      const result = await post('/api/app/operators/invite', { email, displayName: 'Invited teammate', role }, proof);
      assert.equal(result.status, 202, await result.clone().text());
      const token = new URL(messages.at(-1).text.match(/https?:\/\/[^\s]+/)[0]).searchParams.get('token');
      const invited = (await (await call('/api/app/operators/invited', { cookie: proof })).json()).operators.find(row => row.email === email);
      assert.ok(invited);
      return { id: invited.id, token };
    };
    const cancelled = await invite('cancelled@example.test');
    assert.equal((await call(`/api/app/operators/${cancelled.id}`, { method: 'DELETE', cookie: proof })).status, 204);
    assert.equal((await post('/auth/confirm', { token: cancelled.token })).status, 400, 'a cancelled invitation cannot sign in');
    const teammate = await invite('teammate@example.test');
    const accepted = await post('/auth/confirm', { token: teammate.token });
    assert.equal(accepted.status, 303, await accepted.clone().text());
    const teammateCookie = accepted.headers.get('set-cookie').split(';')[0];
    assert.equal((await post('/auth/confirm', { token: teammate.token })).status, 400, 'an invitation is consumed once');
    const teammateSession = await call('/api/app/session', { cookie: teammateCookie });
    assert.equal(teammateSession.status, 200);
    assert.equal((await teammateSession.json()).operator.email, 'teammate@example.test');
    // TEAM-006: an actual non-owner email login works until the Owner requires
    // the already tested Auth registration. The old unused proof is refused too.
    const responderEmail = ['responder', 'example.com'].join('@');
    const responder = await invite(responderEmail, 'responder');
    const responderCookie = (await post('/auth/confirm', { token: responder.token })).headers.get('set-cookie').split(';')[0];
    assert.equal((await call('/api/app/session', { cookie: responderCookie })).status, 200);
    assert.equal((await post('/auth/magic-link', { email: responderEmail })).status, 202);
    const oldLink = new URL(messages.at(-1).text.match(/https?:\/\/[^\s]+/)[0]);
    assert.equal((await call(oldLink.pathname + oldLink.search)).status, 200, 'the pending email link was usable before enforcement');
    const policy = (cookie, providerId) => call('/api/app/sign-in/policy', { method: 'PUT', body: { providerId }, cookie });
    const readPolicy = async () => (await (await call('/api/app/sign-in', { cookie: proof })).json()).requiredProvider;
    assert.deepEqual((await (await call('/api/app/sign-in', { cookie: proof })).json()).qualifiedProviders.map(entry => entry.id), ['auth']);
    assert.equal((await policy(teammateCookie, 'auth')).status, 403, 'another Owner cannot set the installation policy');
    assert.equal((await policy(responderCookie, 'auth')).status, 403, 'a non-owner cannot enforce sign-in');
    assert.equal((await policy(bootstrapCookie, 'auth')).status, 403, 'the setup session needs fresh proof');
    assert.equal((await policy(proof, 'google')).status, 409, 'unqualified providers cannot be required');
    assert.equal(await readPolicy(), null);
    const saved = await policy(proof, 'auth');
    assert.equal(saved.status, 200, await saved.clone().text());
    assert.equal((await saved.json()).requiredProvider, 'auth');
    assert.equal(await readPolicy(), 'auth', 'an independent read acknowledges the saved requirement');
    assert.equal((await post('/auth/settings/identity', { idpSignIn: false }, proof)).status, 409, 'the switch cannot disable the required provider');

    const sessionIds = async () => (await storage.db.prepare('SELECT id FROM oa_sessions ORDER BY id').all()).results.map(row => row.id);
    const beforeSessions = await sessionIds(), beforeMail = messages.length;
    const denied = await app.fetch(new Request(origin + '/auth/magic-link', {
      method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ email: responderEmail }),
    }), env);
    assert.equal(denied.status, 303);
    const requiredPage = await (await call(denied.headers.get('location'))).text();
    assert.match(requiredPage, /requires single sign-on/);
    assert.match(requiredPage, /action="[^"]*auth\/oidc\/auth\/start"/);
    assert.doesNotMatch(requiredPage, /action="[^"]*auth\/magic-link"/);
    assert.equal((await post('/auth/magic-link', { email: env.SETUP_OPERATOR_EMAIL })).status, 403, 'the Owner has no ordinary email bypass');
    assert.equal((await call(oldLink.pathname + oldLink.search)).status, 400);
    const oldConfirmation = await post('/auth/confirm', { token: oldLink.searchParams.get('token') });
    assert.equal(oldConfirmation.status, 403);
    assert.equal(oldConfirmation.headers.has('set-cookie'), false);
    assert.equal(messages.length, beforeMail, 'no refused request or confirmation sends mail');
    assert.deepEqual(await sessionIds(), beforeSessions, 'no refused request or confirmation creates a session');
    assert.equal((await call('/api/app/session')).status, 401);

    const enforcedStart = await post('/auth/oidc/auth/start');
    assert.equal(enforcedStart.status, 303);
    const enforcedGrant = await idp.authorize(enforcedStart.headers.get('location'), {
      sub: 'synthetic-lamp-responder', email: responderEmail, email_verified_at: Math.floor(Date.now() / 1000),
    });
    const enforcedLogin = await call('/auth/oidc/auth/callback?' + new URLSearchParams(enforcedGrant), {
      cookie: enforcedStart.headers.get('set-cookie').split(';')[0],
    });
    assert.equal(enforcedLogin.status, 303, await enforcedLogin.clone().text());
    const enforcedCookie = enforcedLogin.headers.getSetCookie().map(value => value.split(';')[0])
      .find(value => !value.includes('oa_oidc') && value.split('=')[1]);
    const enforcedSession = await call('/api/app/session', { cookie: enforcedCookie });
    assert.equal(enforcedSession.status, 200);
    assert.equal((await enforcedSession.json()).operator.id, responder.id);

    idp.options.transport = uri => uri === issuer + '/token' ? Response.json({}, { status: 503 }) : null;
    const outageStart = await post('/auth/oidc/auth/start');
    assert.equal(outageStart.status, 303);
    const outageGrant = await idp.authorize(outageStart.headers.get('location'));
    const unavailable = await call('/auth/oidc/auth/callback?' + new URLSearchParams(outageGrant), {
      cookie: outageStart.headers.get('set-cookie').split(';')[0],
    });
    assert.equal((await unavailable.json()).error, 'oidc_provider_unavailable');

    // Seed exactly the digest and recorded owner that the existing terminal
    // issuer writes. The deployment-custody test below runs the actual CLI.
    const recoveryToken = randomBytes(32).toString('base64url'), now = Date.now();
    await storage.db.prepare(`INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at)
      SELECT ?,?,id,version,?,? FROM oa_operators WHERE id=?`).bind('synthetic-lamp-recovery', await ownerSigninDigest(recoveryToken),
        now, now + OWNER_SIGNIN_SECONDS * 1000, bootstrapSession.operator.id).run();
    const recovery = await post('/auth/owner-signin', { token: recoveryToken });
    assert.equal(recovery.status, 303);
    const recoveryCookie = recovery.headers.get('set-cookie').split(';')[0];
    assert.equal((await (await call('/api/app/session', { cookie: recoveryCookie })).json()).operator.id, bootstrapSession.operator.id);
    const replayRecovery = await post('/auth/owner-signin', { token: recoveryToken });
    assert.equal(replayRecovery.headers.get('location'), '/signin?notice=invalid_or_expired');
    assert.equal(replayRecovery.headers.has('set-cookie'), false);
    assert.equal((await storage.db.prepare("SELECT COUNT(*) n FROM oa_auth_audit WHERE action='owner:signin-link'").first()).n, 1);
    assert.equal((await policy(recoveryCookie, null)).status, 200, 'the terminal Owner can restore email sign-in');
    assert.equal(await readPolicy(), null);
    assert.equal((await post('/auth/confirm', { token: oldLink.searchParams.get('token') })).status, 400,
      'clearing the policy does not revive an ordinary link issued before enforcement');

    const ownerSession = await (await call('/api/app/session', { cookie: proof })).json();
    assert.equal((await call(`/api/app/operators/${ownerSession.operator.id}`, { method: 'DELETE', cookie: teammateCookie })).status, 403, 'another operator cannot erase the setup owner');
    // Keep saved rule provenance with the publication while erasing its
    // approving owner's personal name in the same identity transaction.
    const at = new Date().toISOString();
    await storage.db.prepare("INSERT INTO page_settings(id,page_name,tagline,accent_color,timezone,hostname,feed_id,mail_from_address,created_at,updated_at) VALUES('default','Synthetic Lamp erasure','Identity erasure journey','#16794C','UTC','page.example.test','synthetic-lamp-erasure-feed','lamp@example.test',?,?)").bind(at,at).run();
    const ownerName = (await storage.db.prepare('SELECT display_name FROM oa_operators WHERE id=?').bind(ownerSession.operator.id).first()).display_name;
    await storage.db.prepare("INSERT INTO incidents(id,reference,title,lifecycle,opened_at,created_by_operator_id,created_at,updated_at) VALUES('erasure-rule-incident','INC-9901','Saved rule incident','Investigating',?,?,?,?)").bind(at,ownerSession.operator.id,at,at).run();
    await storage.db.prepare("INSERT INTO incident_updates(id,incident_id,lifecycle,affected_audience,customer_impact,what_still_works,details,next_update_at,published_at,author_operator_id,created_at,updated_at,automation_attribution,automation_receipt_id) VALUES('erasure-rule-update','erasure-rule-incident','Investigating','API customers','Requests are delayed.','','',?,?,?,?,?,?,?)").bind(at,at,ownerSession.operator.id,at,at,`rule API availability, approved by ${ownerName}`,'erasure-alert-receipt').run();
    assert.equal((await call(`/api/app/operators/${ownerSession.operator.id}`, { method: 'DELETE', cookie: proof })).status, 204);
    const provenance = await storage.db.prepare("SELECT automation_attribution,automation_receipt_id,customer_impact FROM incident_updates WHERE id='erasure-rule-update'").first();
    assert.equal(provenance.automation_attribution, 'rule API availability, approved by Erased operator');
    assert.equal(provenance.automation_receipt_id, 'erasure-alert-receipt');
    assert.equal(provenance.customer_impact, 'Requests are delayed.', 'erasure keeps the operator-written publication and causal alert');
    assert.equal((await call('/api/app/session', { cookie: proof })).status, 401, 'erasure revokes the old session');
    assert.equal((await call('/api/app/session', { cookie: providerCookie })).status, 401, 'erasure revokes the Auth session too');
    assert.equal((await call('/api/app/session', { cookie: emailCookie })).status, 401, 'erasure revokes the independent email session too');
    const listed = await (await call('/api/app/operators/former', { cookie: teammateCookie })).json();
    assert.ok(!listed.operators.some(row => row.id === ownerSession.operator.id), 'the erased identity leaves the former-operator directory');
    assert.equal((await call(`/api/app/operators/${teammate.id}`, { method: 'DELETE', cookie: teammateCookie })).status, 409, 'the last active owner stays recoverable');
    const audit = await call('/api/app/audit-log?format=csv', { cookie: teammateCookie });
    assert.equal(audit.status, 200);
    assert.ok((await audit.text()).includes(ownerSession.operator.id), 'history remains attributable after erasure');
    assert.equal((await post('/api/app/session/signout', {}, teammateCookie)).status, 204);
    assert.equal((await call('/api/app/session', { cookie: teammateCookie })).status, 401);

  } finally {
    globalThis.fetch = originalFetch;
    await cache.dispose();
    await storage.runtime.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

// A Lamp that linked its Auth provider on rer 0.2.76 or earlier holds that link's signing key
// in plaintext. 0076 keeps the row; the installation key seals it on first use under the same
// public key, so the provider's registered key still verifies Lamp. Without the key, or with
// another one, every dependency route refuses and nothing in D1 is rewritten.
test('ACCESS-002 an installation linked before sealing keeps its provider key, sealed under INSTALLATION_KEY, and refuses without it', async () => {
  const dir = await mkdtemp(join(process.cwd(), '.lamp-installation-key-'));
  const runtime = openRuntime(dir);
  const cache = await openSnapshotCacheRuntime(dir);
  try {
    const db = await runtime.getD1Database('DB');
    await migrate(db, name => name < '0076');
    // Exactly what rer 0.2.76's dependency store wrote: its keyPair() JSON, unsealed.
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const legacy = JSON.stringify({ ...await crypto.subtle.exportKey('jwk', pair.privateKey), kid: 'synthetic-legacy-signing-key', alg: 'ES256', use: 'sig' });
    await db.batch([
      db.prepare("INSERT INTO rer_dependency_installation(singleton,sector_id) VALUES(1,'synthetic-legacy-sector')"),
      db.prepare("INSERT INTO rer_dependency_keys(interface,private_key) VALUES('oidc-provider@1',?)").bind(legacy),
    ]);
    await migrate(db, name => name >= '0076');
    const installation = () => db.prepare('SELECT sector_id,keys_sealed,key_ids FROM rer_dependency_installation').first();
    const stored = async () => (await db.prepare("SELECT private_key FROM rer_dependency_keys WHERE interface='oidc-provider@1'").first()).private_key;
    assert.deepEqual(await installation(), { sector_id: 'synthetic-legacy-sector', keys_sealed: 0, key_ids: '[]' });
    const { createApp } = await load('src/core/app/server.ts');
    const origin = 'https://app.example.test';
    const get = (path, key) => {
      const env = { DB: db, SNAPSHOT_CACHE: cache.namespace, LAMP_APP_HOST: 'app.example.test', LAMP_PAGE_HOST: 'page.example.test', AUTH_ORIGIN: origin,
        SETUP_OPERATOR_EMAIL: 'owner@example.test', SESSION_SECRET: secret, SETUP_TOKEN: setupToken, MAIL_FROM_ADDRESS: 'lamp@example.test', ...(key ? { INSTALLATION_KEY: key } : {}) };
      return createApp(env).app.fetch(new Request(origin + path, { headers: { Host: 'app.example.test' } }), env);
    };
    const routes = ['/.well-known/rer-dependencies', '/.well-known/rer-link/jwks', '/.well-known/rer-link/jwks/oidc-provider@1'];
    for (const path of routes) {
      const refused = await get(path);
      assert.equal(refused.status, 503, path);
      assert.deepEqual(await refused.json(), { error: 'installation_key_missing' }, path);
    }
    assert.equal((await get('/signin')).status, 200, 'email sign-in stays available without the key');
    assert.equal(await stored(), legacy, 'a refused read rewrites nothing');
    const jwks = await get('/.well-known/rer-link/jwks', installationKey);
    assert.equal(jwks.status, 200);
    const { x, y, d } = JSON.parse(legacy);
    assert.deepEqual((await jwks.json()).keys.map(key => [key.kid, key.x, key.y]), [['synthetic-legacy-signing-key', x, y]], 'the provider keeps the public key it registered');
    const envelope = JSON.parse(await stored());
    assert.deepEqual(Object.keys(envelope).sort(), ['ciphertext', 'iv', 'kid', 'version']);
    assert.equal((await stored()).includes(d), false, 'the private key no longer sits in D1 in the clear');
    assert.deepEqual(await installation(), { sector_id: 'synthetic-legacy-sector', keys_sealed: 1, key_ids: JSON.stringify([envelope.kid]) });
    for (const path of routes) assert.equal((await get(path, installationKey)).status, 200, path);
    const wrong = await get('/.well-known/rer-link/jwks', otherInstallationKey);
    assert.equal(wrong.status, 503);
    assert.deepEqual(await wrong.json(), { error: 'installation_key_unavailable' }, 'another key never opens or replaces the sealed key');
    assert.deepEqual(JSON.parse(await stored()), envelope);
  } finally {
    await cache.dispose();
    await runtime.dispose();
    await rm(dir, { recursive: true, force: true });
  }
});

// The rotation RELEASE.json names, through rer's own command, on a Lamp that Lamp's deploy code provisioned and
// recorded (scripts/setup.mjs's D1, deployment-ownership's Worker upload). Only Cloudflare is substituted
// (../helpers/cloudflare-edge.mjs); the deployed Worker's D1 is this test's real Lamp D1.
test('ACCESS-002 mail-off rer signin follows native deployment custody and rer deploy --rotate-secret INSTALLATION_KEY preserves access while retiring the old key', async () => {
  const root = process.cwd(), environment = `key-rotation-${randomBytes(3).toString('hex')}`, names = resourceNames(environment);
  const dir = await mkdtemp(join(root, '.lamp-key-rotation-'));
  const storage = await database(dir);
  const cache = await openSnapshotCacheRuntime(dir);
  const state = join(root, '.rer'), records = join(state, 'deploy'), existing = [state, records].filter(path => existsSync(path)), custodyFile = join(records, `${environment}.secrets.env`), recordFile = join(records, `${environment}.json`);
  const deployment = join(root, '.seed', 'deployment'), madeDirectories = [deployment, join(root, '.seed')].filter(path => !existsSync(path));
  const hex = () => randomBytes(32).toString('hex'), oldKey = hex(), appHost = 'app.example.test';
  const credentials = { CLOUDFLARE_ACCOUNT_ID: randomBytes(16).toString('hex'), CLOUDFLARE_API_TOKEN: `synthetic-${hex()}` };
  const { createApp } = await load('src/core/app/server.ts');
  const jobs = { async send() {}, async sendBatch() {} };
  // The deployed Worker: its live version's vars and secrets over this test's D1, R2, cache and queue.
  const serve = async (version, request, keys = {}) => {
    const env = { DB: storage.db, SNAPSHOTS: storage.bucket, SNAPSHOT_CACHE: cache.namespace, JOBS: jobs, RER_VERSION: { id: version.id },
      ...Object.fromEntries(version.bindings.filter(binding => binding.text !== undefined).map(binding => [binding.name, binding.text])), ...keys };
    const work = [];
    const response = await createApp(env).app.fetch(request, env, { waitUntil: promise => work.push(promise), passThroughOnException() {} });
    await Promise.allSettled(work);
    return response;
  };
  const edge = await cloudflareEdge({ accountId: credentials.CLOUDFLARE_ACCOUNT_ID, token: credentials.CLOUDFLARE_API_TOKEN, subdomain: 'synthetic-owner', d1: storage.db, workerHost: { host: appHost, name: names.worker }, app: serve });
  const hosts = ['api.cloudflare.com', appHost], originalFetch = globalThis.fetch;
  globalThis.fetch = edgeFetch({ edge: edge.origin, hosts, fetch: originalFetch });
  try {
    const config = deploymentConfig({ LAMP_APP_HOST: appHost, LAMP_PAGE_HOST: 'page.example.test', LAMP_PAGE_NAME: 'Synthetic key rotation', LAMP_PAGE_TAGLINE: 'Installation key rotation', LAMP_PAGE_TIMEZONE: 'UTC', LAMP_ACCENT_COLOR: '#16794C',
      SETUP_OPERATOR_EMAIL: 'owner@example.test', MAIL_PROVIDER: 'none',
      SESSION_SECRET: hex(), SUBSCRIBER_TOKEN_SECRET: hex(), WEBHOOK_SIGNING_SECRET: hex(), SETUP_TOKEN: hex(), INSTALLATION_KEY: oldKey }, environment);
    const ownership = deploymentOwnership(config, credentials);
    const created = await ownership.resource('d1', names.database, async () => (await ownership.api.list('/d1/database')).find(row => row.name === names.database),
      () => ownership.api.request('/d1/database', { method: 'POST', body: { name: names.database } }));
    const identity = { source: 'synthetic-source-commit', fingerprint: hex() };
    const vars = { LAMP_APP_HOST: appHost, LAMP_PAGE_HOST: config.pageHost, AUTH_ORIGIN: `https://${appHost}`, SETUP_OPERATOR_EMAIL: config.setupOperatorEmail,
      MAIL_PROVIDER: config.mailProvider, RER_DEPLOY_SOURCE: identity.source, RER_DEPLOY_FINGERPRINT: identity.fingerprint };
    await withDeploymentSecrets(config, [], file => ownership.upload(false, identity, async () => edge.upload(names.worker, { vars, message: identityVars(identity).at(-1), secrets: JSON.parse(await readFile(file, 'utf8')), database: created.uuid })));
    // What rer keeps for a deployed environment: its generated secrets in .rer/deploy/<environment>.secrets.env.
    await mkdir(records, { recursive: true, mode: 0o700 });
    await writeFile(custodyFile, Object.entries({ INSTALLATION_KEY: oldKey, SESSION_SECRET: config.sessionSecret, SUBSCRIBER_TOKEN_SECRET: config.subscriberTokenSecret, WEBHOOK_SIGNING_SECRET: config.webhookSigningSecret })
      .map(([name, value]) => `${name}=${value}\n`).join(''), { mode: 0o600 });
    const cli = async (args, override = {}) => {
      const child = spawn(process.execPath, ['node_modules/@runeditrun/rer/bin/rer.mjs', ...args, '--environment', environment, '--json'], { cwd: root, timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLOUDFLARE_|MAIL_|NODE_OPTIONS$)/.test(name))), ...credentials, ...override,
          MAIL_PROVIDER: 'none', NODE_OPTIONS: `--import=${new URL('../helpers/cloudflare-edge-preload.mjs', import.meta.url).href}`, LAMP_FAKE_EDGE: edge.origin, LAMP_FAKE_EDGE_HOSTS: hosts.join(',') } });
      let stdout = '', stderr = '';
      child.stdout.on('data', chunk => { stdout += chunk; });
      child.stderr.on('data', chunk => { stderr += chunk; });
      return { code: await new Promise(resolve => child.once('close', resolve)), stdout, stderr };
    };
    const post = (path, body) => fetch(`https://${appHost}${path}`, { method: 'POST', redirect: 'manual', headers: { Origin: `https://${appHost}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.31' }, body: JSON.stringify(body) });
    const bootstrap = await post('/auth/bootstrap', { token: config.setupToken, displayName: 'Synthetic Lamp owner' });
    assert.equal(bootstrap.status, 303, await bootstrap.clone().text());
    assert.equal((await fetch(`https://${appHost}/api/app/session`)).status, 401, 'mail-off hosted access remains protected without a browser session');
    const grants = async () => (await storage.db.prepare('SELECT id,token_hash,consumed_at FROM oa_owner_signins ORDER BY id').all()).results;
    const refused = async (label, override = {}) => {
      const before = await grants(), result = await cli(['signin'], override);
      assert.notEqual(result.code, 0, `${label} refuses terminal sign-in`);
      assert.ok(!result.stdout.includes('"link":'), `${label} emits no grant`);
      assert.deepEqual(await grants(), before, `${label} writes no owner grant`);
    };
    await refused('missing deploying token', { CLOUDFLARE_API_TOKEN: '' });
    await refused('another account', { CLOUDFLARE_ACCOUNT_ID: randomBytes(16).toString('hex') });
    await refused('another deploying token', { CLOUDFLARE_API_TOKEN: `synthetic-${hex()}` });
    const record = await readFile(recordFile, 'utf8');
    await rm(recordFile);
    await refused('missing deployment record');
    await writeFile(recordFile, record, { mode: 0o600 });
    for (const [label, mutate] of [
      ['another project', state => { state.project = 'synthetic/other'; }],
      ['another environment', state => { state.environment = 'synthetic-other'; }],
      ['another Worker', state => { state.worker += '-other'; }],
      ['incomplete ownership receipt', state => { state.receipt = null; }],
    ]) {
      const altered = JSON.parse(record); mutate(altered);
      await writeFile(recordFile, JSON.stringify(altered), { mode: 0o600 });
      await refused(label);
      await writeFile(recordFile, record, { mode: 0o600 });
    }
    const identities = async () => ({
      operators: (await storage.db.prepare('SELECT COUNT(*) n FROM oa_operators').first()).n,
      sessions: (await storage.db.prepare('SELECT COUNT(*) n FROM oa_sessions').first()).n,
    });
    const beforeIssuance = await identities();
    const signedIn = await cli(['signin']);
    assert.equal(signedIn.code, 0, signedIn.stdout + signedIn.stderr);
    const terminal = JSON.parse(signedIn.stdout.trim().split('\n').at(-1));
    assert.equal(terminal.owner, config.setupOperatorEmail);
    assert.deepEqual(await identities(), beforeIssuance, 'grant issuance creates neither an operator nor a session');
    const link = new URL(terminal.link), token = link.searchParams.get('token');
    assert.equal(link.origin, `https://${appHost}`, 'the deployment record selects its own hosted origin');
    assert.equal(link.pathname, '/auth/owner-signin');
    assert.ok(token);
    assert.ok((await grants()).every(row => row.token_hash !== token), 'only a digest reaches the deployment D1');
    assert.ok(!(await readFile(recordFile, 'utf8')).includes(token), 'the deployment record never retains the terminal grant');
    const preview = await fetch(link, { redirect: 'manual' });
    assert.equal(preview.status, 200);
    assert.equal(preview.headers.has('set-cookie'), false, 'preview does not sign in or consume the one-use grant');
    const confirmed = await post('/auth/owner-signin', { token });
    assert.equal(confirmed.status, 303);
    const cookie = confirmed.headers.get('set-cookie').split(';')[0];
    assert.deepEqual(await identities(), { ...beforeIssuance, sessions: beforeIssuance.sessions + 1 }, 'consuming the grant creates the native Base session');
    const session = await fetch(`https://${appHost}/api/app/session`, { headers: { Cookie: cookie } });
    assert.equal(session.status, 200);
    assert.equal((await session.json()).operator.email, config.setupOperatorEmail);
    const reused = await post('/auth/owner-signin', { token });
    assert.equal(reused.status, 303);
    assert.equal(new URL(reused.headers.get('location'), link).pathname, '/signin', 'a spent grant returns to sign-in');
    assert.equal(reused.headers.has('set-cookie'), false, 'the terminal grant opens only one session');
    assert.equal((await storage.db.prepare("SELECT COUNT(*) n FROM oa_auth_audit WHERE action='owner:signin-link'").first()).n, 1);
    assert.equal(edge.live(names.worker).bindings.find(binding => binding.name === 'MAIL_PROVIDER').text, 'none', 'the native deployment applies mail off to the Worker');
    assert.equal(edge.live(names.worker).bindings.some(binding => ['MAIL_API_KEY', 'MAIL_PROVIDER_API_KEY'].includes(binding.name) && binding.text?.trim()), false, 'hosted owner access needs no sending credential; blank replacements clear old credentials');
    assert.equal(edge.live(names.worker).bindings.some(binding => ['RER_DEV_KEY', 'RER_DEMO'].includes(binding.name)), false, 'hosted owner access adds no local entry');

    const jwks = async () => {
      const response = await fetch(`https://${appHost}/.well-known/rer-link/jwks/oidc-provider@1`);
      assert.equal(response.status, 200, await response.clone().text());
      return (await response.json()).keys.map(({ kid, x, y }) => [kid, x, y]);
    };
    const signingKey = await jwks(); // the live Worker seals the provider signing key under the old key

    const child = spawn(process.execPath, ['node_modules/@runeditrun/rer/bin/rer.mjs', 'deploy', '--environment', environment, '--rotate-secret', 'INSTALLATION_KEY'], { cwd: root, timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLOUDFLARE_|MAIL_|NODE_OPTIONS$)/.test(name))), ...credentials,
        NODE_OPTIONS: `--import=${new URL('../helpers/cloudflare-edge-preload.mjs', import.meta.url).href}`, LAMP_FAKE_EDGE: edge.origin, LAMP_FAKE_EDGE_HOSTS: hosts.join(',') } });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    assert.equal(await new Promise(resolve => child.once('close', resolve)), 0, output);
    const custody = parseEnv(await readFile(custodyFile, 'utf8'));
    const held = Object.fromEntries(edge.live(names.worker).bindings.filter(binding => binding.type === 'secret_text').map(binding => [binding.name, binding.text]));
    assert.match(custody.INSTALLATION_KEY, /^[0-9a-f]{64}$/);
    assert.notEqual(custody.INSTALLATION_KEY, oldKey);
    assert.equal(held.INSTALLATION_KEY, custody.INSTALLATION_KEY, 'the Worker holds the key this checkout keeps');
    assert.equal('INSTALLATION_KEY_PREVIOUS' in held, false, 'the previous key is retired from the Worker');
    assert.equal('INSTALLATION_KEY_PREVIOUS' in custody, false, 'the rotation finished, so the next rer deploy is not refused');
    assert.deepEqual(await jwks(), signingKey, 'the new key alone opens the resealed key, and linked providers keep the public key they registered');
    const retired = await serve(edge.live(names.worker), new Request(`https://${appHost}/.well-known/rer-link/jwks/oidc-provider@1`), { INSTALLATION_KEY: oldKey });
    assert.equal(retired.status, 503);
    assert.deepEqual(await retired.json(), { error: 'installation_key_unavailable' }, 'the old key no longer opens any dependency key');
    const retained = await fetch(`https://${appHost}/api/app/session`, { headers: { Cookie: cookie } });
    assert.equal(retained.status, 200, 'key rotation preserves the terminal owner session with mail still off');
    assert.equal((await retained.json()).operator.email, config.setupOperatorEmail);
    // With a completed custom hook's kit-state pointer, native rer changes
    // this single secret on the deployed version without running Lamp's build.
    await rememberHookState(root, environment, recordFile);
    try {
      const changed = await cli(['deploy', '--rotate-secret', 'SESSION_SECRET']);
      assert.equal(changed.code, 0, 'recorded session rotation succeeds');
      const result = changed.stdout.trim().split('\n').map(line => JSON.parse(line)).find(row => row.event === 'result');
      assert.ok(result && result.ok && result.deployed === false && result.rotated.includes('SESSION_SECRET'), 'owner controller returned a secret-only result');
      const fresh = parseEnv(await readFile(custodyFile, 'utf8')).SESSION_SECRET;
      assert.ok(fresh && fresh !== config.sessionSecret);
      assert.ok(edge.live(names.worker).bindings.some(binding => binding.name === 'SESSION_SECRET' && binding.text === fresh));
    } finally { await forgetHookState(root, environment); }
    edge.upload(names.worker, { vars, secrets: held, database: created.uuid });
    await refused('a Worker replaced after the recorded deployment');
  } finally {
    globalThis.fetch = originalFetch;
    await edge.close();
    await cache.dispose();
    await storage.runtime.dispose();
    await rm(dir, { recursive: true, force: true });
    await rm(join(deployment, `${environment}.hosted-check.json`), { force: true });
    for (const path of madeDirectories) await rmdir(path).catch(() => {});
    // Remove only what this test made: the whole .rer or .rer/deploy it created, else its two environment files.
    const made = [state, records].find(path => !existing.includes(path));
    if (made) await rm(made, { recursive: true, force: true });
    else for (const name of [`${environment}.json`, `${environment}.secrets.env`]) await rm(join(records, name), { force: true });
  }
});

// The pinned rer re-keys only the Worker its deploy kit names lamp-<environment>. On an installation deployed under a
// custom LAMP_RESOURCE_PREFIX it must refuse the rotation before it saves a new key pair: a saved pair it cannot
// finish would refuse every later rer deploy of the environment.
test('ACCESS-002 rer deploy --rotate-secret INSTALLATION_KEY on a custom LAMP_RESOURCE_PREFIX is refused before the key, its custody or the Worker change', async () => {
  const root = process.cwd(), environment = `key-prefix-${randomBytes(3).toString('hex')}`, names = resourceNames(environment, `synthetic-${randomBytes(3).toString('hex')}`);
  const state = join(root, '.rer'), records = join(state, 'deploy'), existing = [state, records].filter(path => existsSync(path)), custodyFile = join(records, `${environment}.secrets.env`), recordFile = join(records, `${environment}.json`);
  const seed = join(root, '.seed'), deployment = join(seed, 'deployment'), madeDirectories = [deployment, seed].filter(path => !existsSync(path));
  const hex = () => randomBytes(32).toString('hex'), oldKey = hex(), appHost = 'app.example.test';
  const credentials = { CLOUDFLARE_ACCOUNT_ID: randomBytes(16).toString('hex'), CLOUDFLARE_API_TOKEN: `synthetic-${hex()}` };
  const edge = await cloudflareEdge({ accountId: credentials.CLOUDFLARE_ACCOUNT_ID, token: credentials.CLOUDFLARE_API_TOKEN, subdomain: 'synthetic-owner', workerHost: { host: appHost, name: names.worker }, app: () => new Response('Lamp') });
  const hosts = ['api.cloudflare.com', appHost], originalFetch = globalThis.fetch;
  globalThis.fetch = edgeFetch({ edge: edge.origin, hosts, fetch: originalFetch });
  try {
    const config = deploymentConfig({ LAMP_APP_HOST: appHost, LAMP_PAGE_HOST: 'page.example.test', LAMP_RESOURCE_PREFIX: names.worker, LAMP_PAGE_NAME: 'Synthetic prefixed key rotation', LAMP_PAGE_TAGLINE: 'Installation key rotation', LAMP_PAGE_TIMEZONE: 'UTC', LAMP_ACCENT_COLOR: '#16794C',
      SETUP_OPERATOR_EMAIL: 'owner@example.test', MAIL_PROVIDER: 'resend', MAIL_FROM_ADDRESS: 'lamp@example.test', MAIL_DKIM_SELECTOR: 'resend', MAIL_PROVIDER_API_KEY: `synthetic-${hex()}`,
      SESSION_SECRET: hex(), SUBSCRIBER_TOKEN_SECRET: hex(), WEBHOOK_SIGNING_SECRET: hex(), SETUP_TOKEN: hex(), INSTALLATION_KEY: oldKey }, environment);
    const ownership = deploymentOwnership(config, credentials);
    const created = await ownership.resource('d1', names.database, async () => (await ownership.api.list('/d1/database')).find(row => row.name === names.database),
      () => ownership.api.request('/d1/database', { method: 'POST', body: { name: names.database } }));
    const identity = { source: 'synthetic-source-commit', fingerprint: hex() };
    const vars = { LAMP_APP_HOST: appHost, LAMP_PAGE_HOST: config.pageHost, AUTH_ORIGIN: `https://${appHost}`, SETUP_OPERATOR_EMAIL: config.setupOperatorEmail, MAIL_FROM_ADDRESS: config.mailFromAddress,
      MAIL_PROVIDER: config.mailProvider, RER_DEPLOY_SOURCE: identity.source, RER_DEPLOY_FINGERPRINT: identity.fingerprint };
    await withDeploymentSecrets(config, [], file => ownership.upload(false, identity, async () => edge.upload(names.worker, { vars, message: identityVars(identity).at(-1), secrets: JSON.parse(await readFile(file, 'utf8')), database: created.uuid })));
    await writeFile(custodyFile, Object.entries({ INSTALLATION_KEY: oldKey, SESSION_SECRET: config.sessionSecret, SUBSCRIBER_TOKEN_SECRET: config.subscriberTokenSecret, WEBHOOK_SIGNING_SECRET: config.webhookSigningSecret })
      .map(([name, value]) => `${name}=${value}\n`).join(''), { mode: 0o600 });
    const custody = await readFile(custodyFile, 'utf8'), record = await readFile(recordFile, 'utf8'), live = edge.live(names.worker);

    const child = spawn(process.execPath, ['node_modules/@runeditrun/rer/bin/rer.mjs', 'deploy', '--environment', environment, '--rotate-secret', 'INSTALLATION_KEY'], { cwd: root, timeout: 180000, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLOUDFLARE_|MAIL_|NODE_OPTIONS$)/.test(name))), ...credentials,
        NODE_OPTIONS: `--import=${new URL('../helpers/cloudflare-edge-preload.mjs', import.meta.url).href}`, LAMP_FAKE_EDGE: edge.origin, LAMP_FAKE_EDGE_HOSTS: hosts.join(',') } });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    assert.equal(await new Promise(resolve => child.once('close', resolve)), 4, `a safety refusal: ${output}`);
    assert.equal(await readFile(custodyFile, 'utf8'), custody, 'custody keeps the current key and holds no INSTALLATION_KEY_PREVIOUS, so later deploys are not refused as an unfinished rotation');
    assert.equal(await readFile(recordFile, 'utf8'), record, 'the deployment record is unchanged');
    assert.equal(edge.live(names.worker).id, live.id, 'the Worker keeps its live version, holding the current key');
  } finally {
    globalThis.fetch = originalFetch;
    await edge.close();
    // The declaration Lamp derived for this environment, then each directory this test made, only once it is empty.
    await rm(join(deployment, `${environment}.hosted-check.json`), { force: true });
    for (const path of madeDirectories) await rmdir(path).catch(() => {});
    const made = [state, records].find(path => !existing.includes(path));
    if (made) await rm(made, { recursive: true, force: true });
    else for (const name of [`${environment}.json`, `${environment}.secrets.env`]) await rm(join(records, name), { force: true });
  }
});
