import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accessToken, autonomousPolicy, heldPolicy, seconds, signJws } from '../../../modules/agent-door/conformance/crypto.mjs';
import { APPROVAL, errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { schemaErrors } from '../../../modules/agent-door/conformance/schema.mjs';
import { uploadSorryPreferences } from '../../../scripts/sorry-preferences.mjs';
import { privateUploadName } from '../../../src/core/features/statuspage-import/sorry/private-upload.ts';
import { uploadMoveIn } from '../../../src/core/features/statuspage-import/move-in-client.ts';
import { publicAliasInventory } from '../../helpers/import-notifications.mjs';
import { pairBusiness } from './pair-business.mjs';
import { preferenceFixture, existing, selected } from './sorry-inactive-flow.mjs';
import { sources } from './sorry-preferences.mjs';

const name = 'lamp.subscribers.review_sorry_inactive';
const scope = 'lamp:sorry-review';
const stage = 'lamp.subscribers.stage_sorry_inactive';
const reconcile = 'lamp.subscribers.reconcile_sorry_inactive';
const settings = '/api/app/import-door/settings';
const uploads = '/api/rer/import/uploads';
const privateFields = /example.invalid|Service 11|sorry-page|sorry-subscribers|sourceId|component_ids|unexpected-input/;
function withheld(value) {
  assert.doesNotMatch(JSON.stringify(value), privateFields);
  assert.doesNotMatch(JSON.stringify(value), /reviewed_fingerprint|bundleSha256|"(?:original|selections|suppressed|unresolved|evidence)\\*"/);
}

async function grant(client, overrides = {}) {
  const { privateKey, kid, issuer, installationId } = client.signer;
  const iat = seconds();
  return signJws(privateKey, kid, 'rer-import-grant+jwt', {
    v: 1, iss: issuer, aud: client.origin, installationId, email: client.person.email,
    jti: randomUUID(), iat, exp: iat + 300, action: 'uploads', namespace: 'sorry',
    maxBytes: 16 * 1024 * 1024, maxChunks: 256, maxRecords: 5000, ...overrides,
  });
}

async function transfer(j, client, input, token) {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-synthetic-review-'));
  const options = { directory, clientId: 'rer-agent-conformance', pageId: input.pageId, publicAccessAcknowledged: true };
  const post = (path, body, bearer) => j.raw(path, { method: 'POST', headers: {
    'Content-Type': 'application/json', Authorization: 'Bearer ' + bearer,
  }, body: JSON.stringify(body) });
  try {
    for (const { name, text } of input.files) {
      await writeFile(join(directory, name), text + (name === 'sorry-page.json' ? ' '.repeat(65536) : ''), { mode: 0o600 });
    }
    let calls = 0;
    const send = async (path, chunk) => {
      assert.equal(path, uploads);
      const signed = await grant(client);
      calls++;
      const response = await post(path, chunk, signed);
      assert.equal(response.status, 200);
      assert.equal((await post(path, chunk, signed)).status, 403, 'chunk grants are single-use');
      return response;
    };
    for (const patch of [{ pageId: undefined }, { pageId: 'wrong' }, { publicAccessAcknowledged: false }]) {
      await assert.rejects(uploadSorryPreferences({ ...options, ...patch }, send), /^Error: Private Sorry upload failed/);
    }
    const unsafe = join(directory, 'sorry-subscribers.json');
    const original = input.files.find(file => file.name === 'sorry-subscribers.json').text;
    const data = JSON.parse(original);
    data.response[0].phone_number = 'synthetic-only';
    await writeFile(unsafe, JSON.stringify(data));
    await assert.rejects(uploadSorryPreferences(options, send), /^Error: Private Sorry upload failed/);
    await writeFile(unsafe, original);
    assert.equal(calls, 0);
    // The Business link opened imports. The owner turns them off and on again on the Agents page.
    assert.equal((await post(uploads, {}, await grant(client))).status, 400);
    assert.deepEqual(await j.json('/agents/api/imports/off', 'POST', {}), { imports: 'off' });
    assert.match(await (await j.raw('/agents', { headers: { Cookie: client.person.cookie } })).text(), /data-imports="off".*data-imports-action="on"/);
    const seen = await post('/api/rer/owner-claim-status', {}, await grant(client, { action: 'owner-claim-status',
      namespace: undefined, maxBytes: undefined, maxChunks: undefined, maxRecords: undefined }));
    assert.equal(seen.headers.get('rer-import-switch'), 'off');
    assert.equal((await seen.json()).importDoor.enabled, false);
    const closed = await post(uploads, {}, await grant(client));
    assert.equal(closed.status, 403);
    const { error, details } = await closed.json();
    assert.equal(error, 'imports_closed');
    assert.match(details.message, /owner turned imports off in Lamp/);
    assert.ok(details.next.includes(`${client.origin}/agents`));
    assert.equal((await post(uploads, {}, 'not-a-grant')).status, 404);
    assert.equal((await post('/api/rer/import/status', { planId: randomUUID() }, await grant(client, { action: 'status' }))).status, 404);
    assert.equal((await client.personRequest('/agents/api/imports/on', { method: 'POST', body: '{}' })).status, 200);
    assert.equal((await post(uploads, {}, token)).status, 403);
    for (const bad of [{ installationId: randomUUID() }, { exp: seconds() - 1, iat: seconds() - 20 }, { action: 'plan' }]) {
      assert.equal((await post(uploads, {}, await grant(client, bad))).status, 403);
    }
    const args = await uploadSorryPreferences(options, send);
    assert.equal((await post(uploads, { uploadId: args.upload_id }, await grant(client, { namespace: 'statuspage' }))).status, 404);
    assert.equal(calls, 2);
    assert.deepEqual(Object.keys(args), ['upload_id']);
    const ref = { uploadId: args.upload_id };
    for (const action of ['uploads', 'preferences-review']) {
      assert.equal((await post('/api/operator/import/' + action, ref, token)).status, 401);
    }
    assert.equal((await post('/api/rer/import/preferences-review', ref, await grant(client))).status, 404);
    return args;
  } finally { await rm(directory, { recursive: true, force: true }); }
}

async function submit(j, client, value) {
  return uploadMoveIn('sorry', value, async body => {
    const response = await j.raw(uploads, { method: 'POST', headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + await grant(client),
    }, body: JSON.stringify({ ...body, name: privateUploadName('rer-agent-conformance') }) });
    assert.equal(response.status, 200);
    return response.json();
  });
}

async function refusals(j, client, input, auth, ref) {
  const request = (upload_id, options = auth) => client.tool(name, { upload_id, idempotency_key: randomUUID() }, options);
  const changed = structuredClone(input);
  changed.files[1].text = changed.files[1].text.replace('Service 11', 'Replaced');
  for (const value of [changed, { ...input, pageId: undefined }, { ...input, subscriberMode: 'live' },
    { ...input, publicAccessAcknowledged: false }, { ...input, files: input.files.slice(0, -1) }]) {
    const rejected = await request(await submit(j, client, value));
    assert.equal(errorCode(rejected), 'preference_batch_unavailable');
    withheld(rejected.body);
  }
  const unsafe = structuredClone(input);
  const file = unsafe.files.find(f => f.name === 'sorry-subscribers.json');
  const data = JSON.parse(file.text);
  data.response[0].phone_number = 'synthetic-only';
  file.text = JSON.stringify(data);
  const id = await submit(j, client, unsafe);
  assert.equal(errorCode(await request(id)), 'preference_batch_unavailable');
  assert.equal(await j.db.prepare('SELECT 1 FROM ik_door_chunks WHERE upload_id=?').bind(id).first(), null);

  const admin = '01J00000000000000000000093', sub = randomUUID(), email = 'synthetic-admin@example.test';
  await j.db.batch([
    j.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,'Manager','admin','active',?)").bind(admin, email, Date.now()),
    j.db.prepare("INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES(?,?,0,'active',?,'admin')").bind(email, admin, sub),
  ]);
  const agentId = randomUUID();
  const manager = { token: await accessToken({ ...client, person: { sub, email }, agentId, consent: randomUUID() }, { scope }) };
  const daily = autonomousPolicy();
  daily.rules.push({ id: 'private', class: 'sensitive', do: 'blocked' },
    { id: 'manager', class: 'sensitive', seed: 'lamp', agent: agentId, max_per_day: 100, do: 'autonomous' });
  await client.adopt(daily);
  assert.equal(errorCode(await request(ref.upload_id, manager)), 'policy_blocked');
  const adminArgs = { ...ref, max_records: 100, idempotency_key: randomUUID() };
  const approved = await client.tool(name, adminArgs, manager);
  assert.equal(approved.result.isError, false, errorCode(approved));
  assert.equal(approved.result.structuredContent.original.inactive, 27);
  assert.deepEqual(approved.decision.classes.map(c => c.facts.measure), [1, 100]);
  await client.reopen();
  assert.deepEqual((await client.tool(name, adminArgs, manager)).result.structuredContent, approved.result.structuredContent);
  const spent = await client.tool(name, { ...adminArgs, max_records: 1, idempotency_key: randomUUID() }, manager);
  assert.equal(errorCode(spent), 'policy_blocked');
  const hold = autonomousPolicy();
  hold.rules.push({ id: 'review', class: 'sensitive', do: 'approval', approver: ['role:owner'], wait: 'PT1H' });
  await client.adopt(hold);
  const pending = await request(ref.upload_id, manager);
  assert.equal(pending.result.resultType, 'input_required');
  await j.json('/api/app/operators/' + admin + '/role', 'POST', { role: 'communicator' });
  assert.equal((await request(ref.upload_id, manager)).status, 403);
  assert.equal((await client.tool(name, adminArgs, manager)).status, 403);
  assert.equal((await client.decideApproval(pending)).body.approval.state, 'refused');
  const off = await request(ref.upload_id);
  await j.json(settings, 'PUT', { enabled: false });
  assert.equal((await client.decideApproval(off)).body.approval.state, 'refused');
  await j.json(settings, 'PUT', { enabled: true });
  await client.adopt(autonomousPolicy());
}

async function recovery(j, client, auth, ref) {
  const args = { ...ref, max_records: 40, idempotency_key: randomUUID() };
  const call = () => client.tool(name, args, auth);
  await j.db.prepare(`CREATE TRIGGER lose_review BEFORE UPDATE OF outcome ON agent_door_calls
    WHEN NEW.state='done' BEGIN SELECT RAISE(IGNORE); END`).run();
  const dropped = await j.raw('/mcp', {
    method: 'POST', headers: { Origin: j.appOrigin, Authorization: 'Bearer ' + auth.token,
      Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json', 'MCP-Protocol-Version': '2025-06-18' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
  });
  assert.equal(dropped.status, 200);
  await dropped.body.cancel();
  assert.equal((await j.db.prepare('SELECT outcome FROM agent_door_calls WHERE key=?').bind(args.idempotency_key).first()).outcome, null);
  await j.db.prepare('DROP TRIGGER lose_review').run();
  await client.reopen();
  // The door has no outcome for that key and never runs it again. A new call reads the same upload.
  assert.equal(errorCode(await call()), 'call_in_progress');
  args.idempotency_key = randomUUID();
  const result = (await call()).result.structuredContent;
  assert.equal(result.original.inactive, 27);
  assert.deepEqual((await call()).result.structuredContent, result);
  await j.db.prepare("UPDATE sorry_preference_batches SET reviewed_at=datetime('now','-31 minutes') WHERE id=?").bind(result.batch_id).run();
  assert.equal(errorCode(await call()), 'preference_batch_unavailable');
  const { original, ...review } = result;
  const expired = await client.tool(stage, { ...review, idempotency_key: randomUUID() });
  assert.equal(errorCode(expired), 'preference_batch_unavailable');
}

async function reviewBudget(j, client, auth, ref, count) {
  const args = max_records => ({ ...ref, max_records, idempotency_key: randomUUID() });
  const call = (body, options = auth) => client.tool(name, body, options);
  const usage = async () => (await j.db.prepare(`SELECT json_extract(value,'$.facts.measure') AS records
    FROM agent_door_usage, json_each(classes) WHERE json_extract(value,'$.class')='sensitive'
    ORDER BY agent_door_usage.rowid`).all()).results.map(row => row.records);
  const custody = () => j.db.prepare(`SELECT bundle_sha256, total_chunks, total_bytes,
    (SELECT count(*) FROM ik_door_chunks WHERE upload_id=?) AS chunks FROM ik_door_uploads WHERE id=?`)
    .bind(ref.upload_id, ref.upload_id).first();
  const before = await custody();
  const policy = autonomousPolicy();
  policy.rules.push({ id: 'private', class: 'sensitive', do: 'blocked' },
    { id: 'daily', class: 'sensitive', seed: 'lamp', max_per_day: 100, do: 'autonomous' },
    { id: 'one', class: 'standard', max: 1, do: 'autonomous' },
    { id: 'more', class: 'standard', do: 'blocked' });
  await client.adopt(policy);
  for (const limit of [undefined, 5000, 101]) {
    const denied = await call(args(limit));
    assert.equal(errorCode(denied), 'policy_blocked');
    assert.deepEqual(denied.decision.classes.map(c => c.facts), [{}, {}]);
    withheld(denied.body);
  }
  // All 40 source rows count, including the 13 that cannot be staged.
  for (const limit of [1, 39]) {
    const excess = await call(args(limit));
    assert.equal(errorCode(excess), 'preference_batch_unavailable');
    withheld(excess.body);
  }
  const strict = autonomousPolicy();
  strict.rules.push({ id: 'small', class: 'sensitive', max: 40, do: 'blocked' });
  await client.adopt(strict);
  for (const limit of [undefined, 100]) {
    const restricted = await call(args(limit));
    assert.equal(errorCode(restricted), 'preference_batch_unavailable');
    withheld(restricted.body);
  }
  assert.equal(await count(), 0);
  assert.deepEqual(await usage(), []);
  assert.deepEqual(await custody(), before);

  const hold = structuredClone(policy);
  Object.assign(hold.rules.find(r => r.id === 'daily'), { do: 'approval', approver: ['sponsor'], wait: 'PT1H' });
  await client.adopt(hold);
  const exact = args(40);
  const held = await call(exact);
  const missing = await call({ ...args(40), upload_id: randomUUID() });
  const excess = await call(args(39));
  const competing = await call(args(61));
  assert.equal(competing.result.resultType, 'input_required');
  withheld(competing.body);
  for (const pending of [held, missing, excess]) {
    assert.equal(pending.result.resultType, 'input_required');
    withheld(pending.body);
    const view = await client.personJson('/agents/api/approvals/' + pending.result._meta[APPROVAL].id);
    withheld(view);
    const limit = pending === excess ? 39 : 40;
    assert.deepEqual(view.approval.classes.map(c => c.facts.measure), [1, limit]);
    assert.ok(view.approval.summary.items.some(item => item.includes(String(limit))));
  }
  assert.deepEqual(held.decision.classes, missing.decision.classes);
  const changed = async () => {
    for (const patch of [{ max_records: 41 }, { max_records: undefined }, { upload_id: randomUUID() }]) {
      const answer = await call({ ...exact, ...patch });
      assert.equal(errorCode(answer), 'idempotency_conflict');
      withheld(answer.body);
    }
    const other = await call(exact, { token: await accessToken(client, { scope, consent: randomUUID() }) });
    assert.equal(errorCode(other), 'preference_batch_unavailable');
    withheld(other.body);
  };
  await changed();
  const refused = await client.decideApproval(excess);
  assert.equal(refused.body.approval.state, 'refused');
  withheld(refused.body);
  assert.deepEqual(await usage(), []);
  assert.equal(await count(), 0);
  assert.deepEqual(await custody(), before);

  assert.equal((await client.decideApproval(held)).body.approval.state, 'executed');
  assert.equal(await count(), 1);
  assert.deepEqual(await usage(), [40]);
  await client.reopen();
  await changed();
  const recovered = await call(exact);
  assert.equal(recovered.result.isError, false, errorCode(recovered));
  const result = recovered.result.structuredContent;
  assert.equal(result.original.source, 40);
  assert.equal(result.original.inactive, 27);
  assert.equal(result.batch_id, held.decision.id);
  assert.deepEqual((await call(exact)).result.structuredContent, result);
  assert.equal((await client.decideApproval(held)).body.approval.state, 'executed');
  await changed();
  assert.equal(await count(), 1);
  assert.deepEqual(await usage(), [40]);
  assert.equal(errorCode(await call(args(61))), 'policy_blocked');
  const overBudget = await client.decideApproval(competing);
  assert.equal(overBudget.status, 409);
  assert.equal(overBudget.body.approval.state, 'pending', 'a yes over today\'s allowance runs nothing and can be given again tomorrow');
  assert.ok(Date.parse(overBudget.body.again_from) > Date.now());
  assert.equal(await count(), 1);
  assert.deepEqual(await usage(), [40]);
  await client.adopt(policy);
  assert.equal(errorCode(await call(exact)), 'preference_batch_unavailable');
  const last = args(60);
  const remaining = await call(last);
  assert.deepEqual(remaining.result.structuredContent.original, result.original);
  assert.deepEqual((await call(last)).result.structuredContent, remaining.result.structuredContent);
  assert.equal(errorCode(await call(args(1))), 'policy_blocked');
  assert.deepEqual(await usage(), [40, 60]);
  assert.equal(await count(), 2);
  assert.deepEqual(await custody(), before);
}

export async function agentReview() {
  const { j, move, send, silent, close } = await preferenceFixture();
  try {
    const client = await pairBusiness(j);
    client.seq = client.revision = 1;
    const { input, first } = sources();
    const plan = await move.plan(first);
    assert.equal((await move.apply(plan.planId, plan.fingerprint)).state, 'completed');
    await publicAliasInventory(j);
    await existing(j, 'local', 'deactivated');
    await existing(j, 'existing', 'active');
    const baseline = () => j.db.prepare(`SELECT head_id,pending_id,requested_revision,completed_revision,
      (SELECT count(*) FROM snapshot_builds) builds,(SELECT count(*) FROM ik_jobs) jobs,
      (SELECT count(*) FROM ik_door_plans) plans FROM ik_door_namespaces,public_snapshot_work WHERE namespace='sorry'`).first();
    const before = await baseline();
    const auth = { token: await accessToken(client, { scope }) };
    const list = async grant => (await client.mcp('tools/list', {}, grant)).result.tools;
    const tools = await list(auth);
    assert.deepEqual(tools.map(t => t.name), [name]);
    assert.equal(tools[0].annotations.readOnlyHint, false);
    assert.equal(tools[0].description, client.surface.tools.find(t => t.name === name).description);
    assert.deepEqual(Object.keys(tools[0].inputSchema.properties).sort(), ['idempotency_key', 'max_records', 'upload_id']);
    const ref = await transfer(j, client, input, auth.token);
    const args = { ...ref, idempotency_key: randomUUID() };
    const call = (options = auth, body = args) => client.tool(name, body, options);
    const prior = { token: await accessToken(client, { scope:
      'lamp:read lamp:draft lamp:publish import.start lamp:sorry-preflight lamp:sorry-stage lamp:sorry-reconcile' }) };
    assert.ok(!(await list(prior)).some(t => t.name === name));
    assert.equal((await call(prior)).status, 403);
    assert.equal((await call({ token: await accessToken(client, { scope, consent: '' }) })).status, 401);
    for (const other of [stage, reconcile]) assert.equal((await client.tool(other, {}, auth)).status, 403);
    const invalid = [0, -1, 5001, 1.5, '40', 'unexpected-input', null, true, {}, []].map(max_records => ({ max_records }));
    for (const version of ['2026-07-28', '2025-06-18']) {
      for (const bad of [...invalid, { max_staged: 1 }, { files: [] }, { subscriberMode: 'live' },
        { idempotency_key: 'unexpected-input' }, { upload_id: 'unexpected-input' }]) {
        const answer = await call({ ...auth, version }, { ...args, ...bad });
        assert.ok(answer.result.isError);
        withheld(answer.body);
      }
    }
    const count = async () => (await j.db.prepare('SELECT count(*) n FROM sorry_preference_batches').first()).n;
    await j.json(settings, 'PUT', { enabled: false });
    const closed = await call();
    assert.equal(errorCode(closed), 'imports_closed');
    assert.ok(closed.result.content[0].text.includes(`${client.origin}/agents`));
    assert.equal(errorCode(await client.tool(stage, { batch_id: randomUUID(), reviewed_fingerprint: '0'.repeat(64), idempotency_key: randomUUID() },
      { token: await accessToken(client, { scope: 'lamp:sorry-stage' }) })), 'imports_closed');
    await j.json(settings, 'PUT', { enabled: true });
    await client.adopt(null);
    assert.equal(errorCode(await call()), 'policy_unset');
    await client.adopt(autonomousPolicy(), { paused: true });
    assert.equal(errorCode(await call()), 'agents_paused');
    const blocked = autonomousPolicy();
    blocked.rules.push({ id: 'refuse', class: 'sensitive', do: 'blocked' });
    await client.adopt(blocked);
    assert.equal(errorCode(await call()), 'policy_blocked');
    await reviewBudget(j, client, auth, ref, count);
    await client.adopt(heldPolicy());
    const held = await call();
    const unknown = await call(auth, { upload_id: randomUUID(), idempotency_key: randomUUID() });
    for (const pending of [held, unknown]) {
      assert.equal(pending.result.resultType, 'input_required');
      withheld(pending.body);
      const view = await client.personJson('/agents/api/approvals/' + pending.result._meta[APPROVAL].id);
      withheld(view);
    }
    assert.deepEqual(held.decision.classes, unknown.decision.classes);
    assert.equal(await count(), 2);
    await client.reopen();
    assert.equal((await client.decideApproval(held)).body.approval.state, 'executed');
    const accepted = await call();
    assert.equal(accepted.headers.get('cache-control'), 'no-store');
    assert.equal(accepted.result.isError, false, errorCode(accepted));
    const result = accepted.result.structuredContent;
    assert.deepEqual(schemaErrors(tools[0].outputSchema, result), []);
    assert.doesNotMatch(JSON.stringify(accepted.body), privateFields);
    const { original, ...review } = result;
    assert.deepEqual([original.source, original.inactive, original.suppressed, original.unresolved, original.duplicate, original.unsupported],
      [40, 27, 5, 5, 2, 1]);
    assert.equal(original.selections, undefined);
    assert.deepEqual((await call()).result.structuredContent, result);
    assert.equal(await count(), 3);
    assert.equal((await selected(j)).length, 2);
    assert.deepEqual(await baseline(), before);
    await silent();
    const otherClient = async scope => ({ token: await accessToken(client, { scope, client_id: 'different-client' }) });
    assert.equal(errorCode(await call(await otherClient(scope))), 'idempotency_conflict');
    const foreign = await call(await otherClient(scope), { ...ref, idempotency_key: randomUUID() });
    assert.equal(foreign.result.resultType, 'input_required');
    withheld(foreign.body);
    const denied = await client.decideApproval(foreign);
    assert.equal(denied.body.approval.state, 'refused');
    withheld(denied.body);
    await j.db.prepare("UPDATE ik_door_namespaces SET head_id=NULL WHERE namespace='sorry'").run();
    assert.equal(errorCode(await call()), 'preference_batch_unavailable');
    await j.db.prepare("UPDATE ik_door_namespaces SET head_id=? WHERE namespace='sorry'").bind(before.head_id).run();
    const otherConsent = { token: await accessToken(client, { scope, consent: randomUUID() }) };
    assert.equal(errorCode(await call(otherConsent)), 'preference_batch_unavailable');
    await client.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [client.consent] } });
    assert.equal((await call()).status, 401);
    // Access that ended stays ended. The owner lets the agent in anew.
    client.consent = randomUUID();
    auth.token = await accessToken(client, { scope });
    await client.adopt(autonomousPolicy());
    await recovery(j, client, auth, ref);
    assert.equal(await count(), 5);
    await refusals(j, client, input, auth, ref);
    assert.equal(await count(), 6, 'only the active admin review was added');
    const write = { token: await accessToken(client, { scope: 'lamp:sorry-stage' }) };
    const read = { token: await accessToken(client, { scope: 'lamp:sorry-reconcile' }) };
    const second = { upload_id: await submit(j, client, input), idempotency_key: randomUUID() };
    const { original: secondCounts, ...unused } = (await call(auth, second)).result.structuredContent;
    assert.deepEqual(secondCounts, original);
    const exact = { ...review, idempotency_key: randomUUID() };
    assert.equal((await client.tool(stage, exact, auth)).status, 403);
    await client.adopt(heldPolicy());
    const holdStage = async batch_id => client.tool(stage, { ...review, batch_id, idempotency_key: randomUUID() }, write);
    const real = await holdStage(review.batch_id), missing = await holdStage(randomUUID());
    assert.equal(real.result.resultType, 'input_required');
    assert.equal(missing.result.resultType, 'input_required');
    assert.deepEqual(real.decision.classes, missing.decision.classes);
    await client.adopt(autonomousPolicy());
    for (const limits of [{ max_records: 39 }, { max_staged: 26 }]) {
      const denied = await client.tool(stage, { ...review, ...limits, idempotency_key: randomUUID() }, write);
      assert.equal(errorCode(denied), 'preference_batch_unavailable');
      withheld(denied.body);
    }
    assert.equal(errorCode(await client.tool(stage, { ...review, idempotency_key: randomUUID() }, await otherClient('lamp:sorry-stage'))), 'preference_batch_unavailable');
    const staged = await client.tool(stage, exact, write);
    assert.deepEqual(staged.result.structuredContent, { ...review, staged: 27 });
    assert.equal(errorCode(await call()), 'preference_batch_unavailable');
    const batch = { batch_id: review.batch_id };
    assert.equal(errorCode(await client.tool(reconcile, batch, await otherClient('lamp:sorry-reconcile'))), 'preference_batch_unavailable');
    // A more restrictive small-batch rule cannot be skipped by over-reserving.
    const restricted = autonomousPolicy();
    restricted.rules.push({ id: 'small', class: 'sensitive', max: 100, do: 'blocked' });
    await client.adopt(restricted);
    assert.equal(errorCode(await client.tool(reconcile, batch, read)), 'preference_batch_unavailable');
    const limited = autonomousPolicy();
    limited.rules.push({ id: 'private', class: 'sensitive', do: 'blocked' },
      { id: 'small', class: 'sensitive', max: 100, do: 'autonomous' });
    await client.adopt(limited);
    const over = await client.tool(reconcile, batch, read);
    assert.equal(errorCode(over), 'policy_blocked');
    withheld(over.body);
    assert.equal((await client.tool(reconcile, { ...batch, max_records: 100 }, read)).result.structuredContent.inactive, 27);
    assert.equal(errorCode(await client.tool(reconcile, { ...batch, max_records: 39 }, read)), 'preference_batch_unavailable');
    await client.adopt(heldPolicy());
    const pending = await client.tool(reconcile, batch, read);
    const absent = await client.tool(reconcile, { batch_id: randomUUID() }, read);
    for (const response of [pending, absent]) {
      assert.equal(response.result.resultType, 'input_required');
      withheld(response.body);
      withheld(await client.personJson('/agents/api/approvals/' + response.result._meta[APPROVAL].id));
    }
    assert.deepEqual(pending.decision.classes, absent.decision.classes);
    assert.equal((await client.decideApproval(pending)).body.approval.state, 'executed');
    const checked = await client.tool(reconcile, batch, { ...read, requestState: pending.result.requestState });
    const { selections, ...counts } = checked.result.structuredContent.original;
    assert.deepEqual(counts, original);
    assert.equal(checked.result.structuredContent.inactive, 27);
    assert.equal((await selected(j)).filter(r => r.deactivation_reason === 'inactive Sorry import').length, 27);
    await client.adopt(autonomousPolicy());
    const person = (await selected(j)).find(row => row.deactivation_reason === 'inactive Sorry import');
    assert.equal((await j.request('/api/app/subscribers/' + person.id, { method: 'DELETE' })).status, 204);
    assert.equal(errorCode(await call(auth, second)), 'preference_batch_unavailable');
    assert.equal(errorCode(await client.tool(stage, { ...unused, idempotency_key: randomUUID() }, write)), 'preference_batch_unavailable');
    const erased = await submit(j, client, input);
    const small = await call(auth, { upload_id: erased, max_records: 39, idempotency_key: randomUUID() });
    assert.equal(errorCode(small), 'preference_batch_unavailable');
    withheld(small.body);
    assert.ok(await j.db.prepare('SELECT 1 FROM ik_door_chunks WHERE upload_id=?').bind(erased).first());
    assert.equal(errorCode(await call(auth, { upload_id: erased, idempotency_key: randomUUID() })), 'preference_batch_unavailable');
    assert.equal(await j.db.prepare('SELECT 1 FROM ik_door_chunks WHERE upload_id=?').bind(erased).first(), null);
    const undo = await send('preferences-undo', review);
    assert.deepEqual(await undo.json(), { reversed: 26, retained: 1 });
    assert.deepEqual((await client.tool(stage, exact, write)).result.structuredContent, staged.result.structuredContent);
    const remaining = await selected(j);
    assert.equal(remaining.length, 3);
    assert.equal(remaining.find(row => row.id === person.id).destination, 'deleted:' + person.id);
    assert.deepEqual(await baseline(), before);
    for (const table of ['agent_door_calls', 'agent_door_audit', 'agent_door_events', 'agent_door_approvals', 'agent_door_reviews']) {
      assert.ok(!privateFields.test(JSON.stringify((await j.db.prepare('SELECT * FROM ' + table).all()).results)), table);
    }
    await silent();
    const lastGrant = await grant(client);
    await j.json(settings, 'PUT', { enabled: true, revokedKids: [client.signer.kid] });
    const revoked = await j.raw(uploads, { method: 'POST', headers: {
      Authorization: 'Bearer ' + lastGrant, 'Content-Type': 'application/json',
    }, body: JSON.stringify({ uploadId: ref.upload_id }) });
    assert.equal(revoked.status, 403);
    await client.stop();
    assert.equal((await call()).status, 401);
    assert.deepEqual(client.points.filter(p => !p.ok), []);
  } finally { await close(); }
}

if (import.meta.main) {
  await agentReview();
  console.log('Signed private upload, scoped review, inactive staging, reconciliation and native undo passed.');
}
