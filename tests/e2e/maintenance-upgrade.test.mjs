import assert from 'node:assert/strict';
import { createHash, randomUUID, webcrypto } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { canonical, signJws } from '../../modules/agent-door/conformance/crypto.mjs';
import { migrate, migrateOwner } from '../reference-storage/runtime.mjs';
import { submitPublicSubscriptionAt } from './helpers/public-subscribe-request.mjs';
import { eventually, openStatusJourney } from './helpers/status-journey.mjs';

const hour = 3_600_000;

async function adoptPolicy(j, now) {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const issuer = 'https://business.example.test', installation = randomUUID(), business = randomUUID();
  const keys = { fixture: await webcrypto.subtle.exportKey('jwk', pair.publicKey) };
  const origin = j.appOrigin, owner = randomUUID(), iat = Math.floor(now / 1000);
  await j.restart({ bindings: {
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installation,
    RER_OWNER_CLAIM_APP_ORIGIN: origin, RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
    RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: origin, subject: installation, keys }),
  } });
  await j.json('/test/clock', 'PUT', { now }, 204);
  const sign = (type, claims) => signJws(pair.privateKey, 'fixture', type, claims);
  const common = { v: 1, iss: issuer, aud: origin, sub: installation, business, iat, exp: iat + 300 };
  const settings = await sign('rer-business-settings+jwt', {
    ...common, email: 'synthetic-lamp-owner@example.test', owner_id: owner,
    jti: randomUUID(), rev: 1, values: {}, logo: null, team: null,
  });
  await j.json('/api/rer/business-settings', 'POST', { settings });
  const catalogue = 'rer-agent-classes/2';
  const document = { schema: 'rer-agent-policy/1', catalogue, rules: [{ id: 'hold', class: '*', do: 'blocked' }], spend: { none: true } };
  const revision = 2;
  const revisionSignature = await sign('rer-agent-policy-revision+jwt', {
    v: 1, iss: issuer, business, revision, catalogue, iat, confirmed_by: owner,
    confirmed_at: new Date(iat * 1000).toISOString(), document_sha256: createHash('sha256').update(canonical(document)).digest('hex'),
  });
  const policy = await sign('rer-agent-policy+jwt', {
    ...common, catalogue, document, seq: 2, revision, paused: false, revision_signature: revisionSignature,
  });
  const receipt = await j.json('/api/rer/agent-policy', 'POST', { policy });
  assert.deepEqual(receipt.adopted, { seq: 2, revision });
  assert.equal(receipt.door.effects.catalogue, catalogue);
}

test('legacy operator schedules and reschedules send reminders and start after /2 adoption while a sponsored schedule stays held', async () => {
  const root = await mkdtemp(join(tmpdir(), 'lamp-maintenance-upgrade-'));
  const j = await openStatusJourney({ builtWorker: true, signInInitially: false,
    installation: { root, databaseId: randomUUID(), bucketName: 'maintenance-upgrade' } });
  try {
    await migrate(j.db, name => name < '0104');
    await migrateOwner(j.db);
    // The Worker clock advances through the captured schedule, but D1 checks
    // confirmation expiry against real UTC. Move the entire schedule together
    // so the reader subscribes today, still 48 hours before all three starts.
    const fixture = await readFile(new URL('../fixtures/legacy-maintenance.sql', import.meta.url), 'utf8');
    const shift = Date.now() + 48 * hour - Date.parse('2026-12-10T23:58:18.036Z');
    await j.execute(fixture.replace(/2026-12-\d\dT[\d:.]+Z/g, timestamp => new Date(Date.parse(timestamp) + shift).toISOString()));
    await migrate(j.db, name => name >= '0104');

    const startsAt = Date.parse(await j.db.prepare('SELECT min(starts_at) FROM maintenance').first('min(starts_at)'));
    const now = startsAt - 48 * hour;
    await adoptPolicy(j, now);
    await j.signIn();
    const windows = async () => (await j.json('/api/app/maintenance')).maintenance;
    const before = await windows();
    const reader = 'maintenance-reader@example.test';
    const subscription = await submitPublicSubscriptionAt(j.raw, j.publicOrigin + '/subscribe', {
      method: 'POST', body: new URLSearchParams({ email: reader, componentId: before[0].components[0].componentId }),
    }, now);
    assert.equal(subscription.status, 202);
    const mail = await eventually(() => j.messages.find(item => item.to.includes(reader)), Boolean, 'subscriber confirmation');
    const confirmed = await j.raw(mail.text.match(/https?:\/\/\S+\/confirm-subscription\/\S+/)[0]);
    assert.equal(confirmed.status, 200);
    await confirmed.body?.cancel();

    const customerMail = () => j.messages.filter(item => item.to.includes(reader) && !item.text.includes('/confirm-subscription/'));
    const permitted = ['Owner rescheduled', 'Owner schedule'];
    for (const [time, kind, state, subject] of [
      [startsAt - 24 * hour, 'reminder', 'Scheduled', 'Reminder'],
      [startsAt, 'started', 'In progress', 'Started'],
    ]) {
      await j.json('/test/clock', 'PUT', { now: time }, 204);
      await j.tick(time);
      const current = await windows();
      const authorized = current.filter(window => window.notices.some(notice => notice.kind === kind));
      assert.deepEqual(authorized.map(window => window.title).sort(), permitted);
      assert.ok(authorized.every(window => window.state === state));
      const held = current.find(window => window.title === 'Agent schedule');
      assert.equal(held.state, 'Scheduled');
      assert.deepEqual(held.notices, before.find(window => window.id === held.id).notices);
      await eventually(customerMail, messages => permitted.every(title =>
        messages.some(message => message.subject.endsWith(`: ${subject}: ${title}`))), `confirmed subscriber receives both ${kind} notices`);
    }
    assert.equal(customerMail().length, 4, 'only the two operator-authorized reminders and two starts crossed the local mail edge');
  } finally {
    try { await j.close(); } finally { await rm(root, { recursive: true, force: true }); }
  }
});
