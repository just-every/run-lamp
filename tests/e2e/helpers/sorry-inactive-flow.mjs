import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { createRelaySubscriberRepository } from '../../../src/core/features/subscribers/relay.repository.ts';
import { createMoveInClient } from '../../../src/core/features/statuspage-import/move-in-client.ts';
import { importedRecordInventory, undoNotificationInventory } from '../../helpers/import-notifications.mjs';
import { openStatusJourney } from './status-journey.mjs';

const time = '2025-04-02T10:00:00.000Z';
const file = (name, data) => ({ name: `sorry-${name}.json`, text: JSON.stringify(data) });
const email = (id, name, component_ids = [10], fields = {}) =>
  ({ id, email: name + '@example.invalid', notify_by_email: true, component_ids, ...fields });
const rows = [
  email(1, 'group', [10], { notify_by_phone_number: true, confirmed: true }),
  email(2, 'all', []), email(3, 'single', [10, 11]), email(4, 'withdrawn'),
  email(5, 'conflict'), email(6, 'local'), email(7, 'existing'), email(8, 'unknown', [], { notify_by_email: null }),
  email(9, 'GROUP', [12, 11]), email(10, 'WITHDRAWN', [], { unsubscribed: true }),
  email(11, 'conflict', []), email(12, 'unknown-component', [99]), email(13, 'missing', [], { component_ids: undefined }),
  email(14, 'disabled', [], { notify_by_email: false }), { id: 15, notify_by_email: false, notify_by_phone_number: true },
  email(16, 'unconfirmed', [], { verified: false }),
];

function capture(subscribers = rows, pageId = 'sample') {
  const components = [10, 11, 12].map(id => ({ id, name: 'Service ' + id, state: 'operational',
    parent_id: id === 10 ? null : 10, position: id, created_at: time }));
  const pages = Math.ceil(subscribers.length / 8);
  return { source: 'sorry', pageId, publicAccessAcknowledged: true, subscriberMode: 'inactive', files: [
    file('page', { response: { id: pageId, name: 'Synthetic page', endpoint: 'status.example.invalid', created_at: time } }),
    file('components', { response: components, count: components.length }), file('notices', { response: [], count: 0 }),
    ...Array.from({ length: pages }, (_, index) => {
      const response = subscribers.slice(index * 8, index * 8 + 8);
      return file(index ? 'subscribers-' + (index + 1) : 'subscribers', { response, count: response.length,
        pagination: { current: index + 1, next: index + 1 < pages ? index + 2 : null, per_page: 8, count: subscribers.length, pages } });
    }),
  ] };
}

// Use the same upload, stepped review, retry and reversal client as Move in.
function client(send) {
  return createMoveInClient('sorry', async (action, body) => {
    const response = await send(action, body);
    const result = await response.json();
    if (!response.ok) throw Object.assign(new Error(result.error), { status: response.status });
    return result;
  });
}

async function fixture(extraBindings = {}) {
  let outbound = 0, ticking = false;
  const j = await openStatusJourney({
    builtWorker: true, appHost: 'intake-lamp.example.test', company: { name: 'Synthetic intake', components: [] }, extraBindings,
    providerEdge(request) {
      // Cron checks its own public page. Serve only that exact GET locally.
      if (ticking && request.method === 'GET' && request.url === j.publicOrigin + '/') return j.publicResponse('/');
      outbound++;
      return new Response(null, { status: 503 });
    },
  });
  const before = await undoNotificationInventory(j);
  const silent = async () => {
    assert.deepEqual(await undoNotificationInventory(j), before);
    assert.deepEqual(await createRelaySubscriberRepository(j.db).pendingEmail(100), [], 'no relay confirmation candidates');
    assert.equal((await j.db.prepare('SELECT count(*) n FROM subscriber_intake').first()).n, 0, 'no invitation batches');
    assert.equal(outbound, 0, 'no outbound fetch even when a request would have failed');
  };
  const send = (action, body) => j.request('/api/operator/import/' + action, {
    method: 'POST', headers: { 'X-Import-Source': 'sorry' }, body: JSON.stringify(body),
  });
  const read = id => j.json('/api/app/statuspage-import/jobs/' + id);
  const tick = async () => {
    ticking = true;
    try { await j.tick(Date.now()); } finally { ticking = false; }
  };
  return { j, send, read, silent, tick, move: client(send), async close() { await j.close(); assert.equal(outbound, 0); } };
}

const selected = async j => (await j.db.prepare(`SELECT s.id, s.destination, s.state, s.deactivation_reason, s.selection_mode,
  (SELECT group_concat(name, ',') FROM (SELECT c.name FROM subscriber_components l JOIN components c ON c.id=l.component_id
   WHERE l.subscriber_id=s.id ORDER BY c.name)) AS choices
  FROM subscribers s ORDER BY s.destination`).all()).results;

async function existing(j, name, state) {
  await j.db.prepare(`INSERT INTO subscribers(id,channel,destination,state,token_hash,deactivation_reason,created_at,updated_at)
    VALUES(?, 'email', ?, ?, ?, ?, ?, ?)`).bind(name, name + '@example.invalid', state, randomUUID(),
      state === 'deactivated' ? 'unsubscribed' : null, time, time).run();
}

export async function inactiveSorryFlow() {
  const { j, send, read, silent, tick, move, close } = await fixture();
  try {
    await existing(j, 'local', 'deactivated');
    await existing(j, 'existing', 'active');
    const original = await importedRecordInventory(j);
    const input = capture();
    const subset = capture(rows.slice(0, 3));
    const live = await move.plan({ ...subset, subscriberMode: undefined });
    assert.equal(live.report.subscriberReconciliation.mapped, 3);
    assert.equal(live.report.cutover.inactiveSubscribers, 0);
    const offline = await move.plan(subset);
    assert.notEqual(offline.fingerprint, live.fingerprint);
    assert.equal(offline.report.subscriberReconciliation.inactive, 3);
    assert.equal(offline.report.subscriberReconciliation.mapped, 0);
    await assert.rejects(move.apply(offline.planId, live.fingerprint), { status: 409 });
    await assert.rejects(move.plan({ ...input, subscriberMode: 'pending' }), { status: 400 });
    await assert.rejects(move.plan({ ...input, source: 'statuspage' }), { status: 400 });
    await assert.rejects(move.plan({ ...input, publicAccessAcknowledged: false }), { status: 400 });
    const problems = await move.plan(capture([
      email(21, 'ambiguous'), email(22, 'ambiguous', [99]), email(23, 'invalid', [], { email: 'invalid' }),
      email(24, 'ambiguous-confirmation', [], { confirmed: 'unknown' }), email(25, 'missing-flag', [], { notify_by_email: undefined }),
      email(26, 'dual', [11], { components: [{ id: 12 }] }), email(27, 'bounce', [12], { bounced_at: time }),
    ]));
    assert.deepEqual([problems.report.subscriberReconciliation.inactive, problems.report.subscriberReconciliation.unresolved,
      problems.report.subscriberReconciliation.suppressed], [0, 6, 1]);
    const plan = await move.plan(input);
    assert.notEqual(plan.fingerprint, live.fingerprint);
    assert.deepEqual(await importedRecordInventory(j), original);
    const summary = plan.report.subscriberReconciliation;
    assert.deepEqual([summary.basis, summary.subscriberMode, summary.source, summary.mapped, summary.inactive,
      summary.suppressed, summary.unsupported, summary.duplicate, summary.unresolved], ['review', 'inactive', 16, 0, 3, 5, 1, 2, 5]);
    assert.deepEqual(summary.unresolvedRows.map(row => [row.sourceId, row.code]).sort(), [
      ['11', 'conflicting'], ['12', 'preferences'], ['13', 'preferences'], ['5', 'conflicting'], ['8', 'consent'],
    ]);
    assert.deepEqual(summary.scope, { all: 1, selected: 2, selections: [
      { componentIds: '11, 12', count: 1 }, { componentIds: '11', count: 1 },
    ] });
    assert.deepEqual(plan.report.subscriberChannels.map(c => [c.channel, c.carried, c.inactive ?? 0, c.notCarried]),
      [['Email', 0, 3, 10], ['SMS / phone', 0, 0, 2]]);
    assert.doesNotMatch(JSON.stringify(plan.report), /@|arrives subscribed|receive future/i);
    const applyBody = { planId: plan.planId, reviewedFingerprint: plan.fingerprint };
    assert.equal((await send('apply', { ...applyBody, subscriberMode: 'live' })).status, 400);
    assert.equal((await j.raw('/api/operator/import/apply', { method: 'POST', body: JSON.stringify(applyBody) })).status, 401);
    await assert.rejects(move.apply(plan.planId, live.fingerprint), { status: 409 });
    await silent();
    // The response is lost before the caller learns the job id.
    const reply = await send('apply', applyBody);
    assert.equal(reply.status, 200);
    await reply.body.cancel();
    await j.restart();
    const job = await move.apply(plan.planId, plan.fingerprint);
    assert.equal(job.state, 'completed');
    const native = { ...summary, basis: 'native' };
    const saved = await read(job.id);
    assert.deepEqual(saved.report.subscriberReconciliation, native);
    const reconciled = await send('reconcile', { planId: plan.planId });
    assert.equal(reconciled.status, 200);
    assert.deepEqual((await reconciled.json()).subscriberReconciliation, native);
    assert.equal(saved.report.cutover.inactiveSubscribers, 3);
    assert.equal(saved.report.cutover.subscribers, 3);
    const evidence = await read(job.id + '/verification');
    assert.deepEqual(evidence.subscriberReconciliation, native);
    assert.equal(evidence.unexplainedDifferences, 0);
    assert.equal((await j.raw('/api/app/statuspage-import/jobs/' + job.id)).status, 401);
    const imported = await selected(j);
    assert.deepEqual(imported.map(r => [r.destination.split('@')[0], r.state, r.selection_mode, r.choices]), [
      ['all', 'deactivated', 'all', null], ['existing', 'active', 'all', null],
      ['group', 'deactivated', 'selected', 'Service 11,Service 12'], ['local', 'deactivated', 'all', null],
      ['single', 'deactivated', 'selected', 'Service 11'],
    ]);
    assert.equal(imported.filter(row => row.deactivation_reason === 'inactive Sorry import').length, 3);
    const repeated = await move.plan(input);
    assert.equal(repeated.planId, plan.planId);
    assert.deepEqual(repeated.report.subscriberReconciliation, native);
    assert.equal((await move.apply(plan.planId, plan.fingerprint)).id, job.id);
    await tick();
    assert.deepEqual(await selected(j), imported);
    await silent();
    const landing = await j.publicText('/subscriber/email/new');
    assert.doesNotMatch(landing, /still get updates|@example.invalid|inactive Sorry|subscriberMode/);
    await assert.rejects(move.plan(capture(rows, 'another-page')), /same Sorry page/);
    await assert.rejects(move.plan({ ...capture(rows.slice(0, 3)), subscriberMode: undefined }), /Keep subscribers inactive/);
    const changed = capture(rows.map(row => row.id === 2 ? { ...row, component_ids: [12] }
      : row.id === 3 ? { ...row, unsubscribed_at: time } : row));
    const stale = await move.plan(changed);
    const editGroup = mode => j.db.prepare("UPDATE subscribers SET selection_mode=? WHERE destination='group@example.invalid'").bind(mode).run();
    await editGroup('all');
    await assert.rejects(move.apply(stale.planId, stale.fingerprint), { status: 409 });
    const refreshed = await move.plan(changed);
    assert.notEqual(refreshed.planId, stale.planId);
    assert.ok(refreshed.report.subscriberReconciliation.unresolvedRows.some(row => row.sourceId === '1' && row.code === 'scope'));
    await editGroup('selected');
    const next = await move.plan(changed);
    assert.equal(next.report.subscriberReconciliation.inactive, 2, 'unchanged targets remain in the same ancestry');
    assert.equal(next.report.subscriberReconciliation.suppressed, 6, 'a later source withdrawal remains suppressed');
    assert.equal(next.report.cutover.inactiveSubscribers, 2);
    const second = await move.apply(next.planId, next.fingerprint);
    const caught = (await read(second.id)).report;
    assert.equal(caught.subscriberReconciliation.inactive, 2);
    assert.equal(caught.subscriberReconciliation.suppressed, 6);
    assert.equal(caught.cutover.inactiveSubscribers, 2);
    assert.deepEqual((await selected(j)).slice(1), imported.slice(1), 'withdrawal cannot activate, delete or broaden any choice');
    assert.equal((await selected(j))[0].choices, 'Service 12');
    await assert.rejects(move.undo(plan.planId), { status: 409 });
    await j.restart();
    assert.equal((await move.undo(next.planId)).state, 'undone');
    assert.deepEqual(await selected(j), imported);
    assert.equal((await move.undo(plan.planId)).state, 'undone');
    assert.deepEqual(await importedRecordInventory(j), original);
    await silent();
  } finally { await close(); }
}

// Real grant verification with a disposable in-memory issuer. No live trust,
// provider, network connection or installed credentials are involved.
export async function inactiveBusinessFlow() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const kid = 'fixture', installationId = randomUUID(), issuer = 'https://business.example.test';
  const { j, read, silent, close } = await fixture({
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: publicKey.export({ format: 'jwk' }) }),
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
  });
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  let approval;
  const send = (action, body, patch = {}) => {
    const iat = Math.floor(Date.now() / 1000);
    const claims = { v: 1, iss: issuer, aud: j.appOrigin, installationId, email: 'synthetic-lamp-owner@example.test',
      jti: randomUUID(), iat, exp: iat + 300, action, namespace: 'sorry', maxBytes: 8 * 1024 * 1024,
      maxChunks: 128, maxRecords: 5000, ...(action === 'apply' ? approval : {}), ...patch };
    const data = encode({ alg: 'ES256', typ: 'rer-import-grant+jwt', kid }) + '.' + encode(claims);
    const signature = sign('sha256', Buffer.from(data), { key: privateKey, dsaEncoding: 'ieee-p1363' });
    return j.raw('/api/rer/import/' + action, { method: 'POST', headers: {
      Authorization: 'Bearer ' + data + '.' + signature.toString('base64url'), 'Content-Type': 'application/json',
    }, body: JSON.stringify(body) });
  };
  try {
    const move = client(send);
    const input = capture([rows[0], rows[1], rows[2], rows[7]]);
    assert.equal((await send('uploads', {})).status, 404);
    await j.json('/api/app/import-door/settings', 'PUT', { enabled: true });
    const stale = await move.plan(input);
    approval = { fingerprint: stale.fingerprint, approvalRecordId: randomUUID(), approvedAt: new Date().toISOString() };
    await existing(j, 'control', 'active');
    await assert.rejects(move.apply(stale.planId, stale.fingerprint), { status: 409 });
    assert.equal((await selected(j)).length, 1, 'a changed destination invalidates the review');
    assert.equal((await send('undo', { planId: stale.planId })).status, 200);
    const plan = await move.plan(input);
    const { planId, fingerprint } = plan;
    assert.deepEqual(plan.subscriberChannels.map(row => [row.carried, row.inactive ?? 0]), [[0, 3], [0, 0]]);
    assert.equal(plan.subscriberReconciliation.subscriberMode, 'inactive');
    assert.deepEqual(plan.subscriberReconciliation.unresolvedRows, [{ sourceId: '8', code: 'consent' }]);
    const denied = await send('apply', { planId, reviewedFingerprint: fingerprint });
    assert.equal(denied.status, 403, 'earlier approval cannot substitute for this review');
    approval = { fingerprint, approvalRecordId: randomUUID(), approvedAt: new Date().toISOString() };
    const job = await move.apply(planId, fingerprint);
    assert.equal(job.state, 'completed');
    await j.restart();
    assert.equal((await move.apply(planId, fingerprint)).id, job.id);
    assert.equal((await send('reconcile', { planId }, { installationId: randomUUID() })).status, 403);
    const reconcile = async () => {
      const response = await send('reconcile', { planId });
      assert.equal(response.status, 200);
      const receipt = await response.json();
      assert.doesNotMatch(JSON.stringify(receipt), /@|example\.invalid/);
      const report = (await read(job.id)).report;
      assert.deepEqual(receipt.subscriberReconciliation, report.subscriberReconciliation);
      return receipt.subscriberReconciliation;
    };
    const current = await reconcile();
    assert.deepEqual(current, { ...plan.subscriberReconciliation, basis: 'native' });
    await silent();

    // Freeze dispatch only for the later incident. Actual publication must
    // select the existing control and none of the matching imported choices.
    await j.restart({ bindings: { EFFECTS_PAUSED: '1' } });
    const component = await j.db.prepare("SELECT id FROM components WHERE name='Service 11'").first();
    const incident = await j.incident('Synthetic interruption', [component]);
    await j.save(incident.id);
    const { update } = await j.publish(incident.id, { channels: ['email'] });
    const recipients = await j.db.prepare('SELECT subscriber_id, outcome FROM notification_deliveries WHERE incident_update_id=? AND channel=?')
      .bind(update.id, 'email').all();
    assert.deepEqual(recipients.results, [{ subscriber_id: 'control', outcome: 'queued' }]);
    assert.equal((await j.db.prepare('SELECT count(*) n FROM notification_delivery_attempts').first()).n, 0);
    const stored = await selected(j);
    const id = name => stored.find(row => row.destination === name + '@example.invalid').id;
    await j.db.prepare('DELETE FROM subscriber_components WHERE component_id=? AND subscriber_id=?').bind(component.id, id('group')).run();
    await j.db.prepare("UPDATE subscribers SET deactivation_reason='unsubscribed' WHERE id=?").bind(id('all')).run();
    const drift = await reconcile();
    assert.deepEqual([drift.inactive, drift.suppressed, drift.unresolved], [1, 1, 2]);
    assert.ok(drift.unresolvedRows.some(row => row.sourceId === '1' && row.code === 'scope'));
    assert.equal((await j.request('/api/app/subscribers/' + id('single'), { method: 'DELETE' })).status, 204);
    await j.restart({ bindings: { EFFECTS_PAUSED: '1' } });
    const erased = (await read(job.id)).report.subscriberReconciliation;
    assert.deepEqual([erased.source, erased.inactive, erased.suppressed, erased.unresolved], [4, 0, 2, 2]);
    assert.ok(erased.reasons.some(row => row.code === 'erased'));
    assert.equal((await j.db.prepare('SELECT count(*) n FROM ik_door_chunks').first()).n, 0);
    assert.equal((await j.db.prepare('SELECT count(*) n FROM ik_door_plan_chunks WHERE plan_id=?').bind(planId).first()).n, 0);
    assert.equal((await j.db.prepare('SELECT count(*) n FROM subscriber_components WHERE subscriber_id=?').bind(id('single')).first()).n, 0);
    await assert.rejects(move.plan(input), { status: 409 });
    const beforeUndo = await undoNotificationInventory(j);
    assert.equal((await move.undo(planId)).state, 'undone');
    assert.deepEqual(await undoNotificationInventory(j), beforeUndo);
    assert.ok((await selected(j)).some(row => row.id === id('all') && row.deactivation_reason === 'unsubscribed'));
  } finally { await close(); }
}

// The focused journeys also run as part of the existing MOVE-013 case.
if (import.meta.main) {
  await inactiveSorryFlow();
  console.log('Inactive Sorry owner review, restart, catch-up and retained-store undo passed.');
  await inactiveBusinessFlow();
  console.log('Business grants, private reconciliation, incident selection, erasure and undo passed.');
}

export { fixture as preferenceFixture, capture, rows, email, existing, selected };
