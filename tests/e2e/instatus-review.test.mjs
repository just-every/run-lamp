import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { test } from 'node:test';
import { businessDoor, upload } from './helpers/instatus-business.mjs';
import { openStatusJourney } from './helpers/status-journey.mjs';

const sourceDir = new URL('../fixtures/instatus/small/', import.meta.url);
const owner = { email: 'lamp-owner@example.test', name: 'Lamp Owner' };
const file = (name, value) => ({ name: 'instatus-' + name + '.json', text: JSON.stringify(value) });

async function openDoor(t) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const issuer = 'https://business.example.test', kid = 'local-business', installationId = randomUUID();
  const runtime = await openStatusJourney({ owner, extraBindings: {
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: publicKey.export({ format: 'jwk' }) }),
  } });
  t.after(() => runtime.close());
  await runtime.json('/api/app/import-door/settings', 'PUT', { enabled: true });
  const door = businessDoor(runtime, { issuer, kid, installationId, operator: owner, privateKey });
  const plan = async (files, catchup = false) => {
    const uploadId = await upload(door, { source: 'instatus', pageId: 'synthpage01', publicAccessAcknowledged: true, files });
    return door('plan', { uploadId, catchup });
  };
  const approvals = new Map();
  const apply = (review, expectedStatus = 200) => {
    if (!approvals.has(review.planId)) approvals.set(review.planId, {
      fingerprint: review.fingerprint, approvalRecordId: randomUUID(), approvedAt: new Date().toISOString(),
    });
    return door('apply', { planId: review.planId, reviewedFingerprint: review.fingerprint }, approvals.get(review.planId), expectedStatus);
  };
  return { runtime, door, plan, apply };
}

test('Instatus catch-up counts and update exceptions reflect a conflicting native edit', async t => {
  const { runtime, plan, apply } = await openDoor(t);
  const files = await Promise.all((await readdir(sourceDir)).map(async name => ({ name, text: await readFile(new URL(name, sourceDir), 'utf8') })));
  const incidents = files.find(entry => entry.name === 'instatus-incidents.json');
  const [first, second] = JSON.parse(incidents.text);
  const initial = await plan(files);
  assert.equal((await apply(initial)).job.state, 'completed');
  const title = 'Local incident title retained';
  await runtime.db.prepare('UPDATE incidents SET title=? WHERE title=?').bind(title, first.name).run();
  first.updates[0].message = 'Replacement source wording';
  incidents.text = JSON.stringify([first, second]);
  const reviewed = await plan(files, true);
  assert.equal(reviewed.entityCounts.incident.rejected, 1);
  assert.equal(reviewed.entityCounts['incident-update'].rejected, first.updates.length);
  for (const update of first.updates) assert.ok(reviewed.exceptions.some(item =>
    item.kind === 'incident-update' && item.sourceId === first.id + ':' + update.id && item.outcome === 'rejected'));
  assert.equal((await apply(reviewed)).job.state, 'completed');
  assert.ok(await runtime.db.prepare('SELECT id FROM incidents WHERE title=?').bind(title).first());
});

async function existingTeammate(runtime) {
  const email = 'existing-teammate@example.test';
  await runtime.json('/api/app/operators/invite', 'POST', { email, displayName: 'Existing teammate', role: 'communicator' }, 202);
  await runtime.signIn(email);
  await runtime.signIn(owner.email);
  const member = (await runtime.json('/api/app/operators')).operators.find(account => account.email === email);
  const files = ['components', 'incidents', 'maintenances', 'subscribers', 'audience-groups'].map(kind => file(kind, []));
  files.push(file('pages', [{ id: 'synthpage01', name: 'Example', subdomain: 'example' }]),
    file('teammates', [{ id: 'member', user: { id: 'existing', email, name: 'Existing teammate' } }]),
    file('teammate-access', { pageId: 'synthpage01', teammates: [{ id: 'member', status: 'active', permission: 'EDITOR', lampRole: 'communicator' }] }));
  return { member, files };
}

test('Business apply refuses a teammate review whose existing account lost access', async t => {
  const { runtime, plan, apply } = await openDoor(t);
  const { member, files } = await existingTeammate(runtime);
  const review = await plan(files);
  assert.equal(review.entityCounts.teammate.changed, 1);
  await runtime.db.prepare("UPDATE oa_operators SET status='inactive',version=version+1 WHERE id=?").bind(member.id).run();
  await apply(review, 409);
  assert.equal((await runtime.db.prepare('SELECT count(*) AS count FROM ik_jobs').first()).count, 0);
  assert.equal((await runtime.db.prepare('SELECT status FROM oa_operators WHERE id=?').bind(member.id).first()).status, 'inactive');
});


test('Business reconciliation checks the active role of a teammate matched to an existing account', async t => {
  const { runtime, door, plan, apply } = await openDoor(t);
  const { member, files } = await existingTeammate(runtime);
  const reviewed = await plan(files);
  const { job } = await apply(reviewed);
  assert.equal(job.state, 'completed');
  assert.equal((await door('reconcile', { planId: reviewed.planId })).ok, true);
  await runtime.db.prepare("UPDATE operator_roles SET role='viewer' WHERE operator_id=?").bind(member.id).run();
  const receipt = await door('reconcile', { planId: reviewed.planId });
  assert.equal(receipt.ok, false);
  assert.equal((await apply(reviewed)).job.id, job.id, 'an approval replay returns the committed job');
  assert.deepEqual(receipt.sourceIds.filter(row => row.status === 'mismatched').map(row => row.sourceId), ['member']);
});

test('A teammate job retains its owner-only permission after its review snapshot is withdrawn', async t => {
  const { runtime, door, plan, apply } = await openDoor(t);
  const { files } = await existingTeammate(runtime);
  const reviewer = 'import-admin@example.test';
  await runtime.json('/api/app/operators/invite', 'POST', { email: reviewer, displayName: 'Import admin', role: 'admin' }, 202);
  await runtime.signIn(reviewer);
  await runtime.signIn(owner.email);
  const review = await plan(files);
  const { job } = await apply(review);
  assert.equal((await door('undo', { planId: review.planId })).job.state, 'undone');
  // Model the snapshot withdrawal that erasure performs; the undone job
  // still holds the original, reviewed set of record kinds.
  await runtime.db.prepare('DELETE FROM ik_door_plan_chunks WHERE plan_id=?').bind(review.planId).run();
  await runtime.signIn(reviewer);
  const replay = await runtime.api('/api/operator/import/undo', { method: 'POST', headers: { 'X-Import-Source': 'instatus' },
    body: JSON.stringify({ planId: review.planId }) });
  assert.equal(replay.status, 403);
  assert.equal((await runtime.db.prepare('SELECT state FROM ik_jobs WHERE id=?').bind(job.id).first()).state, 'undone');
});

test('A revoked Business key has no access to a teammate review', async t => {
  const { runtime, door } = await openDoor(t);
  const { files } = await existingTeammate(runtime);
  const uploadId = await upload(door, { source: 'instatus', pageId: 'synthpage01', publicAccessAcknowledged: true, files });
  await runtime.json('/api/app/import-door/settings', 'PUT', { enabled: true, revokedKids: ['local-business'] });
  await door('plan', { uploadId, catchup: true }, {
    catchup: 'bounded', approvalRecordId: randomUUID(), approvedAt: new Date().toISOString(),
  }, 403);
  assert.equal((await runtime.db.prepare('SELECT count(*) AS count FROM ik_door_plans').first()).count, 0);
});


test('A write racing with a reviewed teammate match rolls the native batch back', async t => {
  const { runtime, plan, apply } = await openDoor(t);
  const { member, files } = await existingTeammate(runtime);
  const review = await plan(files);
  // The local trigger changes a matched role inside the native transaction.
  await runtime.db.prepare(`CREATE TRIGGER local_role_change AFTER INSERT ON statuspage_import_sources
    BEGIN UPDATE operator_roles SET role='viewer' WHERE role='communicator'; END`).run();
  await apply(review, 409);
  assert.equal((await runtime.db.prepare('SELECT role FROM operator_roles WHERE operator_id=?').bind(member.id).first()).role, 'communicator');
  assert.equal((await runtime.db.prepare('SELECT count(*) AS count FROM statuspage_import_sources').first()).count, 0);
});
