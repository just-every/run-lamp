import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { hashToken } from '../../../node_modules/@runeditrun/rer/modules/operator-auth/crypto.mjs';
import { createMoveInClient } from '../../../src/core/features/statuspage-import/move-in-client.ts';
import { notificationInventory } from '../../helpers/import-notifications.mjs';
import { pairBusiness } from './pair-business.mjs';
import { openStatusJourney } from './status-journey.mjs';

/** A connected installation and the sign-in rer issues for its own agent. */
export async function openMoveInAgent(options = {}) {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const secret = randomUUID() + randomUUID();
  const runtime = await openStatusJourney({ ...options, signInInitially: false, extraBindings: {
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

/** Linked by the signed link, with no setting at the deployment, the agent imports until the owner turns it off on the
 * Agents page. Undo stays open, and the owner's on lets the agent import again. */
export async function linkedAgentMove(t) {
  const { runtime, client, provision } = await openMoveInAgent({ builtWorker: true });
  t.after(() => runtime.close());
  await provision();
  await runtime.signIn();
  const business = await pairBusiness(runtime);
  await business.reopen({ RER_IMPORT_DOOR: '' });
  const input = { source: 'statuspage', files: ['page', 'page-access-groups', 'components', 'subscribers'].map(name => (
    { name: `${name}.json`, text: readFileSync(`tests/fixtures/statuspage/small/${name}.json`, 'utf8') })) };
  const move = client('statuspage'), quiet = await notificationInventory(runtime);
  const count = async () => (await runtime.db.prepare('SELECT count(*) AS n FROM subscribers').first()).n;
  const first = await move.plan(input);
  assert.equal((await move.apply(first.planId, first.fingerprint)).state, 'completed');
  const carried = await count();
  assert.ok(carried > 0);
  await runtime.json('/agents/api/imports/off', 'POST', {});
  await assert.rejects(move.plan(input), /imports_closed/);
  assert.equal((await move.undo(first.planId)).state, 'undone');
  assert.equal(await count(), 0);
  await runtime.json('/agents/api/imports/on', 'POST', {});
  const again = await move.plan(input);
  assert.equal((await move.apply(again.planId, again.fingerprint)).state, 'completed');
  assert.equal(await count(), carried);
  assert.deepEqual(await notificationInventory(runtime), quiet, 'nobody hears of the imports');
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

/** The agent brings a saved copy across, runs it again and undoes it. The key that
 * read the copy has no place in an upload, and the agent has no read that takes one. */
export async function savedAgentMove({ runtime, client, post }, { source, pageId, people }) {
  const folder = `tests/fixtures/${source}/small`;
  const files = readdirSync(folder).map(name => ({ name, text: readFileSync(`${folder}/${name}`, 'utf8') }));
  const move = client(source), input = { source, files, publicAccessAcknowledged: true, ...(pageId ? { pageId } : {}) };
  await assert.rejects(move.plan({ ...input, publicAccessAcknowledged: false }), /public|unrestricted/u, 'the owner has to state that the page is public');
  await assert.rejects(move.plan({ ...input, apiKey: 'synthetic-key-000000' }));
  assert.equal((await post(source, 'fetch', { source, apiKey: 'synthetic-key-000000' })).status, 404);
  const quiet = await notificationInventory(runtime);
  const review = await move.plan(input);
  const job = await move.apply(review.planId, review.fingerprint);
  assert.equal(job.state, 'completed');
  const followers = (await runtime.db.prepare('SELECT state FROM subscribers').all()).results;
  assert.deepEqual(followers, Array.from({ length: people }, () => ({ state: 'active' })));
  assert.equal((await move.plan(input)).jobId, job.id, 'the same copy again is the same move');
  const everybodyLeft = files.map(file => file.name === 'instatus-subscribers.json' ? { ...file, text: '[]' }
    : file.name.startsWith('subscribers') ? { ...file, text: JSON.stringify({ ...JSON.parse(file.text), data: [] }) } : file);
  const later = await move.plan({ ...input, files: everybodyLeft });
  assert.deepEqual(later.report.subscriberChangeCounts, { joined: 0, left: people, leftHere: 0, onlyHere: 0 });
  assert.ok(!JSON.stringify(later).includes('@'), 'the agent reads how many left, never who');
  assert.deepEqual(await notificationInventory(runtime), quiet, 'nobody hears of the move');
  // While somebody has stopped here, looking at the undo says so and undoes nothing.
  await runtime.db.prepare("UPDATE subscribers SET state='deactivated',deactivation_reason='unsubscribed',deactivated_at=updated_at WHERE id=(SELECT min(id) FROM subscribers)").run();
  assert.deepEqual(await move.previewUndo(review.planId), { planId: review.planId, staysStopped: 1, stops: '1 person who stopped news stays stopped.' });
  assert.equal((await runtime.db.prepare('SELECT count(*) AS n FROM subscribers').first()).n, people);
  await runtime.db.prepare("UPDATE subscribers SET state='active',deactivation_reason=NULL,deactivated_at=NULL WHERE state='deactivated'").run();
  assert.equal((await move.undo(review.planId)).state, 'undone');
  assert.equal((await runtime.db.prepare('SELECT count(*) AS n FROM subscribers').first()).n, 0);
}
