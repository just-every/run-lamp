import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';
import { frozenRelayRetry } from './frozen-relay-retry.mjs';
import { eventually } from './status-journey.mjs';
import { setupToken } from '../../auth-adoption/runtime.mjs';
import { installManagedSender, senderAnswers } from './managed-sender-installation.mjs';
import { submitPublicSubscription } from './public-subscribe-request.mjs';

const app = 'https://' + senderAnswers.LAMP_APP_HOST;
const page = 'https://' + senderAnswers.LAMP_PAGE_HOST;

export async function managedSenderFlow({ modules, spec, directory, integrationPath }) {
  let relayReady = false, relayBusy = false;
  const calls = [];
  const confirmed = new Set();
  const receiver = await installManagedSender({ modules, spec, directory, integrationPath, async outbound(request) {
    const body = await request.json();
    const url = new URL(request.url);
    calls.push({ url: url.href, body });
    if (url.href === 'https://api.resend.com/emails') return Response.json({ id: 'local-direct-receipt' });
    assert.equal(url.origin, 'https://relay.example.test');
    if (url.pathname === '/api/managed-mail/subscribers/status') {
      return relayReady ? Response.json({ state: confirmed.has(body.email) ? 'confirmed' : 'none' }) : new Response(null, { status: 409 });
    }
    if (url.pathname === '/api/managed-mail/subscribers/send') {
      assert.ok(relayReady && confirmed.has(body.to), 'only confirmed readers receive updates');
      if (relayBusy) return new Response(null, { status: 429 });
      return Response.json({ messageId: '<synthetic-maintenance@relay.example.test>' }, { status: 202 });
    }
    assert.equal(url.pathname, '/api/managed-mail/subscribers/confirm');
    return Response.json({ accepted: true }, { status: 202 });
  } });
  const { runtime, original } = receiver;
  try {
    const request = (path, init = {}) => receiver.fetch(app + path, { redirect: 'manual', ...init,
      headers: { Host: senderAnswers.LAMP_APP_HOST, Origin: app, 'CF-Connecting-IP': '192.0.2.3', ...init.headers } });
    const post = (body, cookie) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
    const claim = await request('/auth/bootstrap', post({ token: setupToken, displayName: 'Managed owner' }));
    assert.equal(claim.status, 303, await claim.text());
    const cookie = claim.headers.get('set-cookie').split(';')[0];
    const api = async (path, body, expected = 200) => {
      const response = await request(path, post(body, cookie));
      assert.equal(response.status, expected, await response.clone().text());
      return response.json();
    };
    const { component } = await api('/api/app/components', { name: 'Managed API', description: '', groupId: null, internal: false, displayOrder: 0, note: '' }, 201);
    const { incident } = await api('/api/app/incidents', { title: 'Managed delays',
      components: [{ componentId: component.id, state: 'Partially unavailable', relationship: 'Primary' }] }, 201);
    const preview = async () => (await api(`/api/app/incidents/${incident.id}/draft/preview`, {
      lifecycle: 'Monitoring', affectedAudience: 'API users', customerImpact: 'Requests are slow.',
      whatStillWorks: 'Reads work.', details: 'Restoring service.', nextUpdateAt: new Date(Date.now() + 3600000).toISOString(),
    })).preview.email;
    const subscribe = (email, ip = '192.0.2.17') => submitPublicSubscription(receiver.fetch, page + '/subscribe', {
      method: 'POST', headers: { Origin: page, 'CF-Connecting-IP': ip },
      body: new URLSearchParams({ email, 'cf-turnstile-response': 'synthetic-turnstile-pass' }),
    });
    const health = async () => (await (await request('/health')).json()).subscriberMail;
    async function observe(expected, from) {
      const before = calls.length;
      await receiver.tick();
      let actual;
      for (let i = 0; i < 100 && (actual = await health()) !== expected; i++) await wait(100);
      assert.equal(actual, expected);
      assert.ok(calls.slice(before).some(call => call.url.endsWith('/status') && call.body.email === from));
    }
    let refusals = 0;
    const checkRefused = async email => {
      const before = calls.length;
      const response = await subscribe(email);
      assert.equal(response.status, 409, await response.text());
      assert.deepEqual(calls.slice(before), [], 'refused signup produced zero outbound requests');
      refusals++;
      assert.equal(await (await receiver.database()).prepare('SELECT COUNT(*) AS n FROM subscribers WHERE destination=?').bind(email).first('n'), 0);
    };

    await observe('relay-waiting', senderAnswers.MAIL_FROM);
    assert.equal((await preview()).deliverySuppressed, true);
    await checkRefused('unproved@example.test');
    relayReady = true;
    // Make the usual five-minute refresh due, preserving its refused observation.
    await (await receiver.database()).prepare("UPDATE setup_readiness SET checked_at=? WHERE step='relay-subscribers'")
      .bind(new Date(Date.now() - 6 * 60000).toISOString()).run();
    await observe('relay-ready', senderAnswers.MAIL_FROM);
    const allowed = await preview();
    assert.equal(allowed.deliverySuppressed, false);
    assert.ok(allowed.plainText.includes(senderAnswers.MAIL_PHYSICAL_ADDRESS));
    assert.ok(allowed.html.includes(senderAnswers.MAIL_PHYSICAL_ADDRESS));
    const maintenanceInput = {
      title: 'Managed upgrade', affectedAudience: 'API users', customerImpact: 'Writes will pause.',
      startsAt: new Date(Date.now() + 3600000).toISOString(), endsAt: new Date(Date.now() + 7200000).toISOString(), componentIds: [component.id],
    };
    const maintenance = await api('/api/app/maintenance/preview', maintenanceInput);
    assert.ok(maintenance.preview.email.html.includes(senderAnswers.MAIL_PHYSICAL_ADDRESS));
    const visitor = { Origin: page, 'CF-Connecting-IP': '192.0.2.17' };
    const oldChallenge = await receiver.fetch(page + '/subscribe/challenge', { headers: visitor });
    assert.equal(oldChallenge.status, 200);
    const { token, siteKey } = await oldChallenge.json();
    assert.equal(siteKey, senderAnswers.MAIL_SUBSCRIBE_SITE_KEY);
    const rotated = await receiver.generate({ MAIL_FROM: 'rotated@example.test' });

    // The receiver still has current proof for its own sender when a newer page hands it a signup.
    await receiver.use(original, rotated);
    await checkRefused('mixed-sender@example.test');
    const ownerOnly = await receiver.generate({ MAIL_RECIPIENTS: 'owner' });
    for (const [version, email] of [
      [ownerOnly, 'mixed-scope@example.test'],
      [await receiver.generate({ MAIL_SUBSCRIBE_SITE_KEY: 'synthetic-replacement-site' }), 'mixed-site-key@example.test'],
      [await receiver.generate({ MAIL_RELAY_URL: 'https://other-relay.example.test/api/managed-mail/send' }), 'mixed-endpoint@example.test'],
    ]) {
      await receiver.use(original, version);
      await checkRefused(email);
    }
    await receiver.use(ownerOnly, ownerOnly);
    await checkRefused('owner-scope@example.test');

    const credentialOnly = await receiver.generate({}, 'synthetic-rotated-credential');
    await receiver.use(original, credentialOnly);
    await checkRefused('mixed-credential@example.test');

    await receiver.use(rotated, rotated);
    assert.equal(await health(), 'relay-unknown');
    await checkRefused('before-reproof@example.test');
    await observe('relay-ready', rotated.bindings.MAIL_FROM);
    const stale = 'stale-challenge@example.test';
    const before = calls.length;
    const ignored = await receiver.fetch(page + '/subscribe', {
      method: 'POST', headers: visitor, body: new URLSearchParams({ email: stale, subscribeToken: token,
        subscribeWebsite: '', 'cf-turnstile-response': 'synthetic-turnstile-pass' }),
    });
    assert.equal(ignored.status, 202, 'invalid challenges retain the anonymous response');
    assert.deepEqual(calls.slice(before), [], 'the previous sender’s challenge sends nothing after rotation');
    assert.equal(await (await receiver.database()).prepare('SELECT COUNT(*) FROM subscribers WHERE destination=?').bind(stale).first('COUNT(*)'), 0);
    const reader = 'rotated-reader@example.test';
    const response = await subscribe(reader);
    assert.equal(response.status, 202, await response.text());
    const confirms = calls.filter(call => call.url.endsWith('/confirm'));
    assert.deepEqual(confirms.map(call => call.body), [{ email: reader, remoteIp: '192.0.2.17', turnstileToken: 'synthetic-turnstile-pass' }]);
    const state = async () => (await receiver.database()).prepare('SELECT state FROM subscribers WHERE destination=?').bind(reader).first('state');
    assert.equal(await state(), 'pending');
    confirmed.add(reader);
    await receiver.tick();
    await eventually(state, value => value === 'active', 'relay confirmation activates the reader');
    await api('/api/app/maintenance', maintenanceInput, 201);
    await receiver.tick();
    const [sent] = await eventually(() => calls.filter(call => call.url.endsWith('/subscribers/send')),
      sends => sends.length === 1, 'the installed queue delivers one maintenance notice');
    assert.equal(sent.body.to, reader);
    assert.equal(sent.body.subject, maintenance.preview.email.subject);
    assert.ok(sent.body.text.includes(senderAnswers.MAIL_PHYSICAL_ADDRESS));
    assert.ok(sent.body.html.includes(senderAnswers.MAIL_PHYSICAL_ADDRESS));
    const retry = await frozenRelayRetry({ receiver, install: rotated, api, maintenanceInput, calls, reader,
      setBusy: value => { relayBusy = value; } });
    const automatic = await receiver.generate({ MAIL_RECIPIENTS: undefined, MAIL_SUBSCRIBE_SITE_KEY: undefined });
    await receiver.use(automatic, automatic);
    await checkRefused('awaiting-sitekey@example.test');
    const patch = { MAIL_SUBSCRIBE_SITE_KEY: senderAnswers.MAIL_SUBSCRIBE_SITE_KEY };
    const revised = await receiver.revise(automatic, patch);
    const fresh = await receiver.generate({ MAIL_RECIPIENTS: undefined });
    assert.ok(isDeepStrictEqual(revised.bindings, fresh.bindings), 'fresh and revised installations bind identical configuration');
    for (const [install, address] of [[revised, 'revised@example.test'], [fresh, 'fresh@example.test']]) {
      await receiver.use(install, install);
      if (await health() !== 'relay-ready') await observe('relay-ready', senderAnswers.MAIL_FROM);
      const before = calls.length;
      assert.equal((await subscribe(address)).status, 202);
      assert.deepEqual(calls.slice(before).filter(call => call.url.endsWith('/confirm')).map(call => call.body.email), [address]);
    }
    const legacy = structuredClone(automatic.plan);
    delete legacy.publicVariables.MAIL_RECIPIENTS;
    for (const [saved, address] of [[ownerOnly, 'explicit-owner@example.test'], [{ ...automatic, plan: legacy }, 'legacy-owner@example.test']]) {
      const owner = await receiver.revise(saved, patch);
      assert.equal(owner.bindings.MAIL_RECIPIENTS, 'owner');
      assert.equal(owner.bindings.MAIL_SUBSCRIBE_SITE_KEY, undefined);
      await receiver.use(owner, owner);
      await checkRefused(address);
    }
    return { retry, sitekeyOnlyRevisionConfirmations: 1, freshAutomaticConfirmations: 1, refusedWith409: refusals, outwardCallsDuringRefusals: 0, oldChallengeOutwardCalls: 0,
      rotatedConfirmations: confirms.length, confirmedMaintenanceSends: 1 };
  } finally { await runtime.dispose(); }
}
