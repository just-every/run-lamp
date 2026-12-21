import { preflight, checkBaseline } from './sorry-preflight.mjs';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { accessToken, autonomousPolicy } from '../../../modules/agent-door/conformance/crypto.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { preferenceFixture, capture, rows, email, existing, selected } from './sorry-inactive-flow.mjs';
import { publicAliasInventory, importedRecordInventory, undoNotificationInventory } from '../../helpers/import-notifications.mjs';

const stage = 'lamp.subscribers.stage_sorry_inactive';
const reconcile = 'lamp.subscribers.reconcile_sorry_inactive';
const directory = 'tests/fixtures/sorry/public';
const file = (name, value) => ({ name, text: JSON.stringify(value) });
const list = (key, values) => ({ [key]: values, meta: { count: values.length, total_count: values.length } });

export function sources() {
  const input = capture([...rows, ...Array.from({ length: 24 }, (_, i) => email(100 + i, 'extra-' + i))]);
  const components = JSON.parse(input.files[1].text).response;
  // Only public rows carry child navigation and an uptime display.
  for (const row of components) {
    row.links = { children: { href: '/api/v1/components?filter[parent_id_eq]=' + row.id,
      count: components.filter(child => child.parent_id === row.id).length } };
    row.metrics_summary = null;
  }
  const files = readdirSync(directory).map(name => {
    const value = JSON.parse(readFileSync(directory + '/' + name));
    if (value.page) value.page.id = input.pageId;
    return file(name, value.components ? list('components', components) : value);
  });
  // Same public records in different management envelopes and ledger paths.
  for (const { name, text } of files) {
    const value = JSON.parse(text);
    if (value.notices) input.files[2] = file(name, { response: value.notices, count: value.notices.length });
    if (value.notice) input.files.push(file(name, { response: value.notice }));
  }
  return { input, first: { source: 'sorry', pageId: input.pageId, publicAccessAcknowledged: true, files } };
}

export async function sorryPreferences(t, pairBusiness) {
  const { j, send, silent, tick, move, close } = await preferenceFixture();
  t.after(close);
  const client = await pairBusiness(j);
  const { input, first } = sources();
  const call = async (action, body, expected = 200) => {
    const response = await send(action, body);
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  };
  const upload = async value => {
    const bytes = Buffer.from(JSON.stringify(value));
    const hash = createHash('sha256').update(bytes).digest('hex');
    const { uploadId } = await call('uploads', {
      name: 'sorry-move-in.json', bundleSha256: hash, totalBytes: bytes.length,
      totalChunks: 1, index: 0, chunkSha256: hash, base64: bytes.toString('base64')
    });
    return { uploadId };
  };
  const plan = await move.plan(first);
  assert.equal((await move.apply(plan.planId, plan.fingerprint)).state, 'completed');
  await publicAliasInventory(j);
  await existing(j, 'local', 'deactivated');
  await existing(j, 'existing', 'active');
  const select = async (sql, ...params) => (await j.db.prepare(sql).bind(...params).all()).results;
  const change = async (sql, ...params) => j.db.prepare(sql).bind(...params).run();
  const assertNone = async () => {
    assert.equal((await selected(j)).length, 2);
    assert.deepEqual(await select('SELECT * FROM sorry_preference_members'), []);
    assert.deepEqual(await select('SELECT operation_id FROM sorry_preference_batches WHERE operation_id IS NOT NULL'), []);
    await silent();
  };
  const publicState = async () => {
    const { subscribers, subscriber_components, ...rest } = await importedRecordInventory(j);
    return {
      ...rest, aliases: await publicAliasInventory(j),
      source: await select('SELECT * FROM statuspage_import_sources'),
      sourceMarkers: await select('SELECT * FROM statuspage_import_source_targets'),
      head: await select('SELECT * FROM ik_door_namespaces'),
      jobs: await select('SELECT id,checkpoint,total,state FROM ik_jobs'), provenance: await select('SELECT * FROM ik_provenance'),
      builds: await select('SELECT * FROM snapshot_builds'), work: await select('SELECT * FROM public_snapshot_work')
    };
  };
  const before = await publicState();
  assert.equal(before.statuspage_import_targets.length, 5);
  assert.equal((await j.json(preflight)).status, 'ready_for_input');
  assert.deepEqual(await publicState(), before);
  const source = await upload(input);
  const direct = (path, session) => j.raw('/api/operator/import/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Import-Source': 'sorry', ...session },
    body: JSON.stringify(source),
  });
  for (const path of ['preferences-review', 'preferences-undo']) {
    assert.equal((await direct(path, { Origin: j.appOrigin })).status, 401);
    assert.equal((await direct(path, { Origin: 'https://other.example.invalid', Cookie: j.cookie })).status, 403);
  }
  const { original, ...review } = await call('preferences-review', source);
  assert.deepEqual([original.source, original.inactive, original.suppressed, original.unresolved, original.duplicate, original.unsupported],
    [40, 27, 5, 5, 2, 1]);
  assert.deepEqual(await publicState(), before);
  const write = { token: await accessToken(client, { scope: 'lamp:sorry-stage' }) };
  const read = { token: await accessToken(client, { scope: 'lamp:sorry-reconcile' }) };
  const args = { ...review, idempotency_key: randomUUID() };
  const request = { batch_id: review.batch_id };
  const legacy = { token: await accessToken(client, { scope: 'lamp:read lamp:draft lamp:publish import.start' }) };
  const names = async auth => (await client.mcp('tools/list', {}, auth)).result.tools.map(tool => tool.name);
  assert.deepEqual(await names(write), [stage]);
  assert.deepEqual(await names(read), [reconcile]);
  assert.deepEqual((await names(legacy)).filter(name => [stage, reconcile].includes(name)), []);
  for (const auth of [legacy, read]) assert.equal((await client.tool(stage, args, auth)).status, 403);
  for (const auth of [legacy, write]) assert.equal((await client.tool(reconcile, request, auth)).status, 403);
  assert.equal(errorCode(await client.tool(reconcile, request, read)), 'preference_batch_unavailable');
  assert.equal(errorCode(await client.tool(stage, { ...args, reviewed_fingerprint: '0'.repeat(64) }, write)), 'preference_batch_unavailable');
  assert.equal(errorCode(await client.tool(stage, { ...args, batch_id: randomUUID() }, write)), 'preference_batch_unavailable');
  await call('preferences-review', await upload({ ...input, subscriberMode: 'live' }), 409);
  await call('preferences-review', await upload(capture(rows, 'foreign')), 409);
  await call('preferences-review', await upload(first), 409);
  const unsafe = await upload(capture([email(77, 'private', [11], { phone_number: 'synthetic-only' })]));
  await call('preferences-review', unsafe, 409);
  assert.deepEqual(await select('SELECT ordinal FROM ik_door_chunks WHERE upload_id=?', unsafe.uploadId), []);
  const swapped = structuredClone(input);
  const swap = JSON.parse(swapped.files[1].text);
  swap.response[1].id = 13;
  swapped.files[1].text = JSON.stringify(swap);
  await call('preferences-review', await upload(swapped), 409);
  swap.response[1].id = 11;
  swap.response[1].description = 'Same ID, different record';
  swapped.files[1].text = JSON.stringify(swap);
  await call('preferences-review', await upload(swapped), 409);
  const denyStage = async () => {
    const result = await client.tool(stage, { ...args, idempotency_key: randomUUID() }, write);
    assert.equal(errorCode(result), 'preference_batch_unavailable', JSON.stringify(result.message));
    await assertNone();
  };
  // Alter a valid retained choice without changing source count or layout.
  const [savedChunk] = await select('SELECT * FROM ik_door_chunks WHERE upload_id=?', source.uploadId);
  const alter = async (hash, base64) => {
    await change('UPDATE ik_door_chunks SET sha256=?,base64=? WHERE upload_id=?', hash, base64, source.uploadId);
    await change('UPDATE ik_door_uploads SET bundle_sha256=? WHERE id=?', hash, source.uploadId);
  };
  const replaced = structuredClone(input);
  const page = JSON.parse(replaced.files[3].text);
  page.response[2].component_ids = [10, 12];
  replaced.files[3].text = JSON.stringify(page);
  const altered = Buffer.from(JSON.stringify(replaced));
  assert.equal(altered.length, savedChunk.size);
  await alter(createHash('sha256').update(altered).digest('hex'), altered.toString('base64'));
  await denyStage();
  await alter(savedChunk.sha256, savedChunk.base64);
  const [{ installation }] = await select('SELECT installation FROM sorry_preference_batches WHERE id=?', review.batch_id);
  await change('UPDATE sorry_preference_batches SET installation=? WHERE id=?', randomUUID(), review.batch_id);
  await denyStage();
  await change('UPDATE sorry_preference_batches SET installation=? WHERE id=?', installation, review.batch_id);
  await change("UPDATE ik_door_namespaces SET head_id=NULL WHERE namespace='sorry'");
  await denyStage();
  await change("UPDATE ik_door_namespaces SET head_id=? WHERE namespace='sorry'", plan.planId);
  const [leaf] = await select("SELECT * FROM components WHERE name='Service 11'");
  const [marker] = await select("SELECT * FROM statuspage_import_targets WHERE id=?", leaf.id);
  await change("DELETE FROM statuspage_import_targets WHERE id=?", leaf.id);
  await denyStage();
  await call('preferences-review', source, 409);
  await change('INSERT INTO statuspage_import_targets(kind,id,revision) VALUES(?,?,?)', marker.kind, leaf.id, marker.revision);
  const [chunk] = await select('SELECT * FROM ik_door_plan_chunks WHERE plan_id=? AND ordinal=0', plan.planId);
  await change('DELETE FROM ik_door_plan_chunks WHERE plan_id=? AND ordinal=0', plan.planId);
  assert.equal((await j.json(preflight)).reason, 'body');
  await denyStage();
  await change('INSERT INTO ik_door_plan_chunks(plan_id,ordinal,body) VALUES(?,?,?)', plan.planId, 0, chunk.body);

  const held = autonomousPolicy();
  held.rules.push({ id: 'hold-sensitive', class: 'sensitive', do: 'approval', approver: ['sponsor'], wait: 'PT1H' });
  await client.adopt(held, { revision: 2, seq: 2 });
  const pending = await client.tool(stage, { ...args, idempotency_key: randomUUID() }, write);
  assert.equal(pending.decision?.disposition, 'approval', JSON.stringify(pending.message));
  const [approval] = await select('SELECT saved FROM agent_door_approvals');
  const display = JSON.parse(approval.saved).summary;
  assert.equal(display.target.id, review.batch_id);
  assert.ok(JSON.stringify(display).includes(review.reviewed_fingerprint));
  assert.doesNotMatch(JSON.stringify(display), /example.invalid|@|Service 11|sorry-page|sourceId/);
  await existing(j, 'group', 'deactivated');
  const decided = await client.decideApproval(pending);
  assert.equal(decided.body.approval.state, 'refused', JSON.stringify(decided.body));
  await change("DELETE FROM subscribers WHERE id='group'");
  await client.adopt(autonomousPolicy(), { paused: true });
  assert.equal(errorCode(await client.tool(stage, args, write)), 'agents_paused');
  await client.adopt(autonomousPolicy());
  await assertNone();
  await tick();
  assert.deepEqual(await publicState(), before);

  // Abort late in the D1 transaction, after the subscriber and link inserts.
  await change(`CREATE TRIGGER interrupt_stage BEFORE INSERT ON sorry_preference_members
    WHEN (SELECT count(*) FROM sorry_preference_members)=15 BEGIN SELECT RAISE(ABORT,'interrupted'); END`);
  await denyStage();
  await change('DROP TRIGGER interrupt_stage');
  await client.reopen();
  await tick();
  await assertNone();
  assert.deepEqual(await publicState(), before);

  // Lose the door outcome after native commit. Drop the response too.
  await change(`CREATE TRIGGER lose_outcome BEFORE UPDATE OF outcome ON agent_door_calls
    WHEN NEW.state='done' BEGIN SELECT RAISE(IGNORE); END`);
  const reply = await j.raw('/mcp', {
    method: 'POST', headers: {
      Origin: j.appOrigin, Authorization: 'Bearer ' + write.token,
      Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2025-06-18'
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: stage, arguments: args } })
  });
  assert.equal(reply.status, 200);
  await reply.body.cancel();
  assert.deepEqual(await select('SELECT outcome FROM agent_door_calls WHERE key=?', args.idempotency_key), [{ outcome: null }]);
  await change('DROP TRIGGER lose_outcome');
  const saved = await selected(j);
  assert.equal(saved.length, 29);
  assert.equal(saved.filter(row => row.state === 'deactivated' && row.deactivation_reason === 'inactive Sorry import').length, 27);
  assert.equal(saved.find(row => row.destination === 'group@example.invalid').choices, 'Service 11,Service 12');
  await client.reopen();
  const staged = await client.tool(stage, args, write);
  assert.deepEqual(staged.result?.structuredContent, { ...review, staged: 27 }, JSON.stringify(staged.message));
  assert.deepEqual((await client.tool(stage, args, write)).result.structuredContent, staged.result.structuredContent);
  assert.equal(errorCode(await client.tool(stage, { ...args, batch_id: randomUUID() }, write)), 'idempotency_conflict');
  assert.equal(errorCode(await client.tool(stage, { ...args, idempotency_key: randomUUID() }, write)), 'preference_batch_unavailable');
  assert.deepEqual(await selected(j), saved);
  const report = async () => {
    const answer = await client.tool(reconcile, request, read);
    assert.ok(answer.result?.structuredContent, JSON.stringify(answer.message));
    const value = answer.result.structuredContent;
    assert.deepEqual(value.original, original);
    assert.doesNotMatch(JSON.stringify(value), /@|example.invalid|Service 11|sorry-page|sourceId/);
    return value;
  };
  assert.deepEqual(await report(), {
    ...review, original, evidence: 'retained', mapping: 'verified', inactive: 27,
    reversible: 27, changed_or_missing: 0, reversed: 0, undo_complete: false
  });
  await change('UPDATE sorry_preference_batches SET installation=? WHERE id=?', randomUUID(), review.batch_id);
  assert.equal(errorCode(await client.tool(reconcile, request, read)), 'preference_batch_unavailable');
  await call('preferences-undo', review, 409);
  await change('UPDATE sorry_preference_batches SET installation=? WHERE id=?', installation, review.batch_id);
  assert.equal(original.all, 1);
  assert.equal(original.selected, 26);
  assert.equal(original.reasons.find(row => row.code === 'duplicate').count, 1);
  assert.equal(original.reasons.find(row => row.code === 'conflicting').count, 2);
  assert.equal(original.reasons.find(row => row.code === 'optedOut').count, 1);
  assert.equal(original.reasons.find(row => row.code === 'existing').count, 1);
  assert.equal(errorCode(await client.tool(reconcile, { batch_id: randomUUID() }, read)), 'preference_batch_unavailable');
  await tick();
  await silent();
  assert.deepEqual(await publicState(), before);
  t.diagnostic(`Public revision ${before.work[0].requested_revision}/${before.work[0].completed_revision}, ${before.builds.length} builds unchanged through interruption, lost outcome, restart and cron`);

  // A second review has no right to take ownership of earlier destinations.
  await call('preferences-review', source, 409);
  const second = await call('preferences-review', await upload(capture([email(401, 'new'), email(402, 'extra-0')])));
  const another = { batch_id: second.batch_id, reviewed_fingerprint: second.reviewed_fingerprint };
  assert.equal((await client.tool(stage, { ...another, idempotency_key: randomUUID() }, write)).result.structuredContent.staged, 1);
  const secondReport = (await client.tool(reconcile, { batch_id: second.batch_id }, read)).result.structuredContent;
  assert.equal(secondReport.original.source, 2);
  assert.equal(secondReport.inactive, 1);
  await call('preferences-undo', { ...another, reviewed_fingerprint: review.reviewed_fingerprint }, 409);
  assert.deepEqual(await call('preferences-undo', another), { reversed: 1, retained: 0 });
  assert.deepEqual(await selected(j), saved);
  assert.equal((await report()).inactive, 27);
  assert.deepEqual(await publicState(), before);
  await change("DELETE FROM statuspage_import_targets WHERE id=?", leaf.id);
  const drift = await report();
  assert.deepEqual([drift.mapping, drift.inactive, drift.reversible], ['changed', 0, 27]);
  await change('INSERT INTO statuspage_import_targets(kind,id,revision) VALUES(?,?,?)', marker.kind, leaf.id, marker.revision);
  assert.equal((await report()).inactive, 27);
  await change("UPDATE ik_door_namespaces SET head_id=? WHERE namespace='sorry'", randomUUID());
  assert.equal((await report()).mapping, 'changed');
  await change("UPDATE ik_door_namespaces SET head_id=? WHERE namespace='sorry'", plan.planId);
  assert.equal((await report()).mapping, 'verified');
  // A different, old cutover hold is in an unrelated retained upload. Its
  // expiry withdraws the entire door's bodies, leaving the plan headers.
  await existing(j, 'legacy', 'deactivated');
  await upload(capture([email(555, 'legacy')]));
  const age = days => new Date(Date.now() - days * 86400000).toISOString();
  await change("UPDATE subscribers SET created_at=?,deactivation_reason='held for Sorry cutover' WHERE id='legacy'", age(29));
  await tick();
  assert.equal((await report()).evidence, 'retained');
  await change("UPDATE subscribers SET created_at=? WHERE id='legacy'", age(31));
  await tick();
  await client.reopen();
  assert.deepEqual(await selected(j), saved);
  assert.deepEqual(await select('SELECT id FROM ik_door_plans'), [{ id: plan.planId }]);
  assert.deepEqual(await select('SELECT ordinal FROM ik_door_plan_chunks'), []);
  assert.deepEqual(await select('SELECT ordinal FROM ik_door_chunks'), []);
  const expired = await report();
  assert.deepEqual([expired.evidence, expired.mapping, expired.inactive, expired.reversible], ['expired', 'unavailable', 0, 27]);
  assert.deepEqual((await client.tool(stage, args, write)).result.structuredContent, staged.result.structuredContent);
  await call('preferences-review', source, 409);
  await call('preferences-review', await upload(capture([email(556, 'fresh')])), 409);
  await silent();
  assert.deepEqual(await publicState(), before);

  const person = name => saved.find(row => row.destination === name + '@example.invalid').id;
  const erased = person('single');
  assert.equal((await j.request('/api/app/subscribers/' + erased, { method: 'DELETE' })).status, 204);
  assert.deepEqual(await select('SELECT * FROM subscriber_components WHERE subscriber_id=?', erased), []);
  assert.deepEqual(await select('SELECT * FROM sorry_preference_members WHERE subscriber_id=?', erased), []);
  assert.equal((await report()).reversible, 26);
  const reupload = await upload(input);
  await call('preferences-review', reupload, 409);
  assert.deepEqual(await select('SELECT ordinal FROM ik_door_chunks WHERE upload_id=?', reupload.uploadId), []);
  await change("UPDATE subscribers SET deactivation_reason='unsubscribed' WHERE id=?", person('all'));
  await change('DELETE FROM subscriber_components WHERE subscriber_id=? AND component_id=?', person('group'), leaf.id);
  await client.reopen({ EFFECTS_PAUSED: '1' });
  const edited = await report();
  assert.deepEqual([edited.reversible, edited.changed_or_missing], [24, 3]);
  const audit = await select("SELECT row,evidence FROM agent_door_audit WHERE json_extract(row,'$.tool') IN (?,?)", stage, reconcile);
  assert.ok(audit.length > 0);
  assert.doesNotMatch(JSON.stringify(audit), /example.invalid|sorry-page|sourceId|Service 11|extra-0/);
  assert.ok(!JSON.stringify(audit).includes(erased));
  await silent();
  const incident = await j.incident('Synthetic billing outage', [leaf]);
  await j.save(incident.id);
  const { update } = await j.publish(incident.id, { channels: ['email'] });
  assert.deepEqual(await select('SELECT subscriber_id,outcome FROM notification_deliveries WHERE incident_update_id=?', update.id),
    [{ subscriber_id: 'existing', outcome: 'queued' }]);
  assert.deepEqual(await select('SELECT * FROM notification_attempt_records'), []);
  const notifications = await undoNotificationInventory(j);
  assert.deepEqual(await call('preferences-undo', review), { reversed: 24, retained: 3 });
  await client.reopen({ EFFECTS_PAUSED: '1' });
  assert.deepEqual(await call('preferences-undo', review), { reversed: 24, retained: 3 });
  assert.deepEqual(await undoNotificationInventory(j), notifications);
  const final = await report();
  assert.deepEqual([final.reversed, final.reversible, final.undo_complete], [24, 0, true]);
  assert.deepEqual((await selected(j)).map(row => row.destination).sort(), [
    'all@example.invalid', 'deleted:' + erased, 'existing@example.invalid', 'group@example.invalid', 'local@example.invalid',
  ].sort());
  assert.deepEqual((await client.tool(stage, args, write)).result.structuredContent, staged.result.structuredContent);
  assert.equal((await selected(j)).length, 5);
  await client.stop();
  for (const [tool, values, auth] of [[stage, args, write], [reconcile, request, read]]) {
    assert.equal((await client.tool(tool, values, auth)).result?.structuredContent, undefined);
  }
  t.diagnostic('Expired original evidence, 24 reversed, two edits and one erasure preserved. Later incident queued only the active control, zero attempts.');
}

export async function changedPreferences(t, pairBusiness) {
  const { j, send, move, silent, tick, close } = await preferenceFixture();
  t.after(close);
  assert.equal((await j.json(preflight)).reason, 'installation');
  const client = await pairBusiness(j);
  const { first, input } = sources();
  await checkBaseline(j, move, first);
  const bytes = Buffer.from(JSON.stringify(input)), hash = createHash('sha256').update(bytes).digest('hex');
  const { uploadId } = await (await send('uploads', {
    name: 'sorry-move-in.json', bundleSha256: hash, totalBytes: bytes.length,
    totalChunks: 1, index: 0, chunkSha256: hash, base64: bytes.toString('base64')
  })).json();
  const review = async () => send('preferences-review', { uploadId });
  const { batch_id, reviewed_fingerprint } = await (await review()).json();
  const refusal = async () => {
    await tick(); // Settle the fixture edit itself before measuring the refusal.
    await publicAliasInventory(j);
    const state = () => j.db.prepare('SELECT requested_revision,completed_revision,(SELECT count(*) FROM snapshot_builds) builds FROM public_snapshot_work').first();
    const before = await state();
    assert.equal((await j.json(preflight)).reason, 'native');
    assert.equal((await review()).status, 409);
    assert.equal(errorCode(await client.tool(stage, { batch_id, reviewed_fingerprint, idempotency_key: randomUUID() })), 'preference_batch_unavailable');
    await tick();
    assert.deepEqual(await state(), before);
    assert.deepEqual(await selected(j), []);
    await silent();
  };
  await j.db.prepare("UPDATE components SET name='Edited' WHERE name='Service 12'").run();
  await refusal();
  await j.db.prepare("DELETE FROM components WHERE name='Edited'").run();
  await refusal();
  await j.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES ('other','other@example.test','Other','owner','active',?)").bind(Date.now()).run();
  await j.db.prepare("UPDATE oa_operators SET role='member' WHERE id<>'other'").run();
  assert.equal((await client.tool(stage, { batch_id, reviewed_fingerprint, idempotency_key: randomUUID() })).status, 401);
  assert.equal((await client.tool(reconcile, { batch_id })).status, 401);
  assert.equal((await j.request(preflight)).status, 401, 'role change invalidated the old session');
  assert.ok([401, 403].includes((await send('preferences-undo', { batch_id, reviewed_fingerprint })).status));
}
