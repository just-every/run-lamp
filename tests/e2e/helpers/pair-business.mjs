import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID, webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { autonomousPolicy, policyEnvelope, seconds, signJws } from '../../../modules/agent-door/conformance/crypto.mjs';
import { createProtocol } from '../../../modules/agent-door/conformance/protocol.mjs';

const ownerEmail = 'synthetic-lamp-owner@example.test';

export async function pairBusiness(j, team = null) {
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const origin = j.appOrigin;
  const issuer = 'https://business.example.test', kid = 'lamp-door-test';
  const installationId = randomUUID(), business = randomUUID(), sub = randomUUID();
  const keys = { [kid]: await webcrypto.subtle.exportKey('jwk', pair.publicKey) };
  const reopen = (overrides = {}) => j.restart({ bindings: {
    ...overrides,
    RER_OWNER_CLAIM_ISSUER: issuer,
    RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_APP_ORIGIN: origin,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(keys),
    RER_BUSINESS_TRUST: JSON.stringify({ v: 1, issuer, audience: origin, subject: installationId, keys }),
  } });
  await reopen();
  assert.equal(j.appOrigin, origin, 'the test Worker retains its canonical origin on restart');
  const post = (path, body) => j.raw(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const settings = async (rev, changes) => {
    const iat = seconds();
    const signed = await signJws(pair.privateKey, kid, 'rer-business-settings+jwt', {
      v: 1, iss: issuer, aud: origin, sub: installationId, business, email: ownerEmail, owner_id: sub,
      jti: randomUUID(), iat, exp: iat + 300, rev, values: {}, logo: null, team: null, ...changes,
    });
    const paired = await post('/api/rer/business-settings', { settings: signed });
    assert.equal(paired.status, 200, 'Lamp accepts settings signed by its installation Business');
    assert.equal((await paired.json()).rev, rev);
  };
  await settings(1, { team });

  // The owner opens a Lamp on its own address from the Business. That signs them in without a mail and lets them answer their agents.
  const openFromBusiness = async () => {
    const id = `business_open:${randomUUID()}`, token = randomBytes(32).toString('base64url'), now = Date.now();
    await j.db.prepare(`INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin)
      SELECT ?,?,o.id,o.version,?,?,?,? FROM oa_operators o JOIN oa_bootstrap b ON b.claim_id=o.id`)
      .bind(id, createHash('sha256').update(`owner-signin\0${token}`).digest('hex'), now, now + 60_000, issuer, origin).run();
    const iat = seconds();
    const signed = await signJws(pair.privateKey, kid, 'rer-business-open+jwt', {
      v: 1, iss: issuer, aud: origin, installationId, sub, jti: id, iat, exp: iat + 60,
    });
    const form = (path, fields, from, cookie) => j.raw(path, { method: 'POST', body: new URLSearchParams(fields).toString(), headers: {
      Origin: from, 'Content-Type': 'application/x-www-form-urlencoded', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document', ...(cookie ? { Cookie: cookie } : {}),
    } });
    const page = await form('/auth/business-open', { token, signed }, issuer);
    assert.equal(page.status, 200, await page.clone().text());
    await page.body?.cancel();
    const done = await form('/auth/owner-signin', { businessOpen: id, signed }, origin, page.headers.get('set-cookie').split(';')[0]);
    assert.equal(done.status, 303, await done.clone().text());
    return done.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
  };

  const surface = JSON.parse(await readFile(new URL('../../../agent-surface.json', import.meta.url), 'utf8'));
  const client = createProtocol({
    fetch: j.raw, origin, surface, business, signer: { privateKey: pair.privateKey, issuer, kid, installationId },
    person: { email: ownerEmail, cookie: origin.startsWith('https:') ? await openFromBusiness() : j.cookie, sub }, consent: randomUUID(), agentId: randomUUID(),
    points: [], seq: 0, revision: 0,
  });
  // The door says beside an answer that it can hold outside words. The journeys compare the answer itself.
  const mcp = client.mcp;
  client.mcp = async (...args) => {
    const answer = await mcp(...args), value = answer.result?.structuredContent;
    if (value && Object.hasOwn(value, '_notice')) { answer.notice = value._notice; delete value._notice; }
    return answer;
  };
  const policy = autonomousPolicy();
  policy.rules.push({ id: 'hold-customer-publication', class: 'external', do: 'approval', approver: ['sponsor'], wait: 'PT1H' });
  const signed = await policyEnvelope(client, policy);
  const adopted = await post('/api/rer/agent-policy', { policy: signed.policy });
  assert.equal(adopted.status, 200, 'Lamp accepts the signed policy before admitting a Business agent');
  assert.deepEqual((await adopted.json()).adopted, { seq: 1, revision: 1 });
  client.adoptedSecond = seconds();
  return Object.assign(client, { reopen, stop: () => settings(2, { detached: true }), adoptedPolicy: signed.payload });
}
