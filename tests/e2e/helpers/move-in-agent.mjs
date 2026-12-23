import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { hashToken } from '../../../node_modules/@runeditrun/rer/modules/operator-auth/crypto.mjs';
import { createMoveInClient } from '../../../src/core/features/statuspage-import/move-in-client.ts';
import { notificationInventory } from '../../helpers/import-notifications.mjs';
import { openStatusJourney } from './status-journey.mjs';

/** A connected installation and the sign-in rer issues for its own agent. */
export async function openMoveInAgent() {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const secret = randomUUID() + randomUUID();
  const runtime = await openStatusJourney({ signInInitially: false, extraBindings: {
    SESSION_SECRET: secret, RER_IMPORT_DOOR: 'on', RER_OWNER_CLAIM_ISSUER: 'https://business.example.test', RER_OWNER_CLAIM_INSTALLATION_ID: randomUUID(),
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ fixture: publicKey.export({ format: 'jwk' }) }),
  } });
  const agent = randomUUID(), now = Date.now();
  await runtime.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,'operator@rer.invalid','rer operator','member','active',?)").bind(agent, now).run();
  async function link() {
    const token = randomBytes(32).toString('base64url'), at = Date.now();
    await runtime.db.prepare("INSERT INTO oa_tokens(id,token_hash,kind,operator_id,operator_version,return_to,created_at,expires_at) VALUES(?,?,'magic',?,1,'/app',?,?)")
      .bind(randomUUID(), await hashToken(secret, 'link', token), agent, at, at + 60_000).run();
    return token;
  }
  const session = await runtime.raw('/auth/confirm', { method: 'POST', headers: { Origin: runtime.appOrigin, 'Content-Type': 'application/json' }, body: JSON.stringify({ token: await link() }) });
  assert.equal(session.status, 303, await session.clone().text());
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const post = (source, action, body) => runtime.raw(`/api/operator/import/${action}`, { method: 'POST',
    headers: { Cookie: cookie, Origin: runtime.appOrigin, 'Content-Type': 'application/json', 'X-Import-Source': source }, body: JSON.stringify(body) });
  const client = source => createMoveInClient(source, async (action, body) => {
    const response = await post(source, action, body), result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  });
  /** rer's own record that it added this account; without it the address alone means nothing. */
  const provision = () => runtime.db.prepare("INSERT INTO oa_auth_audit(id,actor_id,action,value,created_at) VALUES(?,'rer signin --as operator','operator:rer-added',?,?)").bind(randomUUID(), agent, now).run();
  return { runtime, agent, client, post, link, provision };
}

/** The agent brings the followers of a saved Sorry copy onto the page its public
 * address supplied. History reads as before, and nobody hears of the move. */
export async function sorryAgentMove({ runtime, client, post }) {
  const fixture = family => readdirSync(`tests/fixtures/sorry/${family}`).map(name => ({ name, text: readFileSync(`tests/fixtures/sorry/${family}/${name}`, 'utf8') }));
  const move = client('sorry'), page = { source: 'sorry', publicAccessAcknowledged: true };
  const published = fixture('public').map(file => file.name === 'sorry-notice-100.json' ? { ...file, text: file.text.replace('"investigating"', '"identified"') } : file);
  // Sorry's answers with a token carry no state on an update.
  const saved = fixture('authenticated').map(file => {
    const value = JSON.parse(file.text);
    for (const notice of [value.response].flat()) for (const update of notice.updates ?? []) delete update.state;
    return { ...file, text: JSON.stringify(value) };
  });
  const first = await move.plan({ ...page, publicUrl: 'https://status.example.invalid', files: published });
  assert.equal((await move.apply(first.planId, first.fingerprint)).state, 'completed');
  const history = async () => (await runtime.db.prepare("SELECT lifecycle, details, customer_impact, published_at FROM incident_updates WHERE customer_impact LIKE 'Invoice processing%' ORDER BY published_at").all()).results;
  const before = await history(), quiet = await notificationInventory(runtime);
  assert.deepEqual(before.map(row => row.lifecycle), ['Identified', 'Resolved']);
  const review = await move.plan({ ...page, pageId: 'synthpage01', files: saved });
  assert.equal((await move.apply(review.planId, review.fingerprint)).state, 'completed');
  assert.deepEqual(await history(), before, 'the published history reads as it did');
  const followers = (await runtime.db.prepare('SELECT channel, state FROM subscribers').all()).results;
  assert.deepEqual(followers, [{ channel: 'email', state: 'active' }]);
  assert.deepEqual(await notificationInventory(runtime), quiet, 'nobody hears of the move');
  assert.equal((await post('sorry', 'preferences-review', { uploadId: randomUUID() })).status, 403, 'a private batch keeps its own consent');
  assert.equal((await move.undo(review.planId)).state, 'undone');
  assert.deepEqual(await history(), before);
  assert.equal((await runtime.db.prepare('SELECT count(*) AS n FROM subscribers').first()).n, 0);
}
