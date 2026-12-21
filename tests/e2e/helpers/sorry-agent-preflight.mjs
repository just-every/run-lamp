import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { accessToken, autonomousPolicy, canonical, policyEnvelope, seconds, signJws } from '../../../modules/agent-door/conformance/crypto.mjs';
import { APPROVAL, errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { schemaErrors } from '../../../modules/agent-door/conformance/schema.mjs';
import { planFingerprint } from '../../../modules/import-kit/src/plan/index.ts';
import { publicAliasInventory } from '../../helpers/import-notifications.mjs';
import { pairBusiness } from './pair-business.mjs';
import { preferenceFixture } from './sorry-inactive-flow.mjs';
import { checkBaseline, preflight } from './sorry-preflight.mjs';

const name = 'lamp.subscribers.preflight_sorry_inactive';
const scope = 'lamp:sorry-preflight';
const facts = { kind: 'public Sorry import check', measure: 1 };
const ready = { status: 'ready_for_input', groups: 1, components: 2, parity: 'unknown' };
const blocked = reason => ({ status: 'blocked', reason, parity: 'unknown' });
const hash = text => createHash('sha256').update(text).digest('hex');

function publicInput() {
  const created_at = '2025-04-02T10:00:00.000Z';
  const file = (name, data) => ({ name: 'sorry-' + name + '.json', text: JSON.stringify(data) });
  const components = [10, 11, 12].map(id => ({ id, name: 'Retained service ' + id, state: 'operational',
    parent_id: id === 10 ? null : 10, position: id, created_at }));
  const pageId = 'synthetic-page-id';
  return { source: 'sorry', pageId, publicAccessAcknowledged: true, files: [
    file('status', { page: { id: pageId, name: 'Synthetic page', url: 'https://status.example.invalid', created_at } }),
    file('components', { components, meta: { count: 3, total_count: 3 } }),
    file('notices', { notices: [], meta: { count: 0, total_count: 0 } }),
  ] };
}

// Include the text alternative, error fields, approval display and event data.
function withheld(value) {
  assert.doesNotMatch(JSON.stringify(value), /ready_for_input|\b(?:groups|components|reason|parity)\b|synthetic-page-id|Retained service|unexpected-input/);
}
function refused(answer, expected) {
  assert.equal(answer.result?.structuredContent, undefined);
  withheld(answer.body);
  for (const item of answer.decision?.classes ?? []) assert.deepEqual(item.facts, facts);
  if (typeof expected === 'number') assert.equal(answer.status, expected);
  else assert.equal(errorCode(answer), expected);
}
function matches(answer, expected) {
  assert.equal(answer.headers.get('cache-control'), 'no-store');
  assert.equal(answer.result?.isError, false, errorCode(answer) ?? String(answer.status));
  assert.deepEqual(answer.result.structuredContent, expected);
  assert.deepEqual(answer.result.content, [{ type: 'text', text: JSON.stringify(expected) }]);
  assert.deepEqual(answer.decision.classes.map(row => row.facts), [facts]);
  withheld(answer.result._meta);
}

async function inventory(db) {
  const tables = await db.prepare(`SELECT name FROM sqlite_schema WHERE type='table' AND
    (name GLOB 'ik_*' OR name GLOB 'sorry_*' OR name GLOB 'statuspage_import_*'
    OR name IN ('component_groups','components','public_snapshot_work','snapshot_builds','subscribers','subscriber_components'))
    ORDER BY name`).all();
  const rows = await db.batch(tables.results.map(({ name }) => db.prepare('SELECT * FROM ' + name)));
  return rows.map((row, i) => [tables.results[i].name, hash(JSON.stringify(row.results))]);
}

async function retainedEvidence(j, check) {
  const db = j.db;
  const head = await db.prepare(`SELECT p.* FROM ik_door_namespaces n JOIN ik_door_plans p ON n.head_id=p.id
    WHERE n.namespace='sorry'`).first();
  const setHead = id => db.prepare("UPDATE ik_door_namespaces SET head_id=? WHERE namespace='sorry'").bind(id).run();
  await setHead(null); // Completed legacy jobs cannot supply the missing head.
  await check(blocked('head'));
  await setHead(head.id);

  // Exercise the retained page check itself, past the outer integrity checks.
  const chunks = await db.prepare('SELECT body FROM ik_door_plan_chunks WHERE plan_id=? ORDER BY ordinal').bind(head.id).all();
  assert.equal(chunks.results.length, 1);
  const original = chunks.results[0].body;
  const replace = (body, fingerprint) => db.batch([
    db.prepare('UPDATE ik_door_plan_chunks SET body=? WHERE plan_id=?').bind(body, head.id),
    db.prepare('UPDATE ik_door_plans SET snapshot_hash=?,fingerprint=? WHERE id=?').bind(hash(body), fingerprint, head.id),
    db.prepare('UPDATE ik_jobs SET fingerprint=? WHERE id=?').bind(fingerprint, head.job_id),
  ]);
  const snapshot = JSON.parse(original);
  const metadata = snapshot.plan.entries.find(entry => entry.source.kind === 'metadata');
  metadata.source.payload.fieldMetadata['sorry-status.json'].page.id = 'different-page';
  snapshot.plan.fingerprint = planFingerprint(snapshot.plan);
  await replace(JSON.stringify(snapshot), snapshot.plan.fingerprint);
  await check(blocked('page'));
  await replace(JSON.stringify({ ...JSON.parse(original), records: null }), head.fingerprint);
  await check({ status: 'unknown', parity: 'unknown', reason: 'unavailable' });
  await replace('damaged', head.fingerprint);
  await check(blocked('body'));
  await replace(original, head.fingerprint);
  const marker = await db.prepare("SELECT * FROM statuspage_import_targets WHERE kind='component' LIMIT 1").first();
  const revision = value => db.prepare('UPDATE statuspage_import_targets SET revision=? WHERE id=?').bind(value, marker.id).run();
  await revision('changed');
  await check(blocked('native'));
  await revision(marker.revision);
  await check(ready);

  // A successful read must not depend on access to the subscriber list.
  await db.prepare('ALTER TABLE subscribers RENAME TO unavailable_subscribers').run();
  await db.prepare('ALTER TABLE subscriber_components RENAME TO unavailable_choices').run();
  await check(ready);
  await db.prepare('ALTER TABLE unavailable_choices RENAME TO subscriber_components').run();
  await db.prepare('ALTER TABLE unavailable_subscribers RENAME TO subscribers').run();
}

async function verifyGrants(j, client, auth) {
  const list = async grant => (await client.mcp('tools/list', {}, grant)).result.tools;
  const metadata = await (await j.raw('/.well-known/oauth-protected-resource/mcp')).json();
  assert.ok(metadata.scopes_supported.includes(scope));
  assert.deepEqual((await list({})).map(t => t.name), client.surface.tools.map(t => t.name).sort());
  const tools = await list(auth);
  assert.deepEqual(tools.map(t => t.name), [name]);
  const [tool] = tools;
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool._meta['com.runeditrun/scope'], scope);
  assert.deepEqual(tool._meta['com.runeditrun/classes'], ['sensitive']);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.deepEqual(tool.inputSchema.properties, {});
  assert.equal(tool.description, client.surface.tools.find(tool => tool.name === name).description);
  for (const valid of [ready, blocked('page'), { status: 'unknown', parity: 'unknown', reason: 'unavailable' }]) {
    assert.deepEqual(schemaErrors(tool.outputSchema, valid), []);
  }
  for (const invalid of [{ ...ready, pageId: 'extra' }, { ...ready, parity: 'verified' }, { ...blocked('head'), groups: 1 }]) {
    assert.ok(schemaErrors(tool.outputSchema, invalid).length);
  }
  for (const old of ['lamp:read lamp:draft lamp:publish import.start', 'lamp:sorry-stage', 'lamp:sorry-reconcile']) {
    const grant = { token: await accessToken(client, { scope: old }) };
    assert.ok(!(await list(grant)).some(t => t.name === name));
    refused(await client.tool(name, {}, grant), 403);
  }
  for (const other of ['stage', 'reconcile']) {
    refused(await client.tool('lamp.subscribers.' + other + '_sorry_inactive', {}, auth), 403);
  }
  // The Business issuer binds the seed and installation to its adopted revision.
  const { catalogue, seq, revision, document } = client.adoptedPolicy;
  const bound = { token: await accessToken(client, { scope, seed: 'lamp', client_id: 'rer-business',
    policy: { catalogue, seq, revision, installation_id: client.signer.installationId, document_sha256: hash(canonical(document)) } }) };
  matches(await client.tool(name, undefined, bound), ready);
  refused(await client.tool(name, {}, { token: await accessToken(client, { scope, consent: '' }) }), 401);
  for (const args of [undefined, {}, null, { pageId: 'unexpected-input' }]) {
    const response = await j.raw('/mcp', {
      method: 'POST', headers: { Authorization: 'Bearer ' + bound.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'tools/call', params: { name, arguments: args } }),
    });
    const body = await response.json(), result = body.result;
    const answer = { body, result, status: response.status, headers: response.headers, decision: result?._meta?.['com.runeditrun/decision'] };
    if (args === null || args?.pageId) refused(answer, 'invalid_arguments');
    else matches(answer, ready);
  }
  for (const version of ['2026-07-28', '2025-06-18']) {
    refused(await client.tool(name, { pageId: 'unexpected-input', files: [] }, { ...auth, version }), 'invalid_arguments');
  }
  refused(await client.tool(name, {}, { token: null }), 401);

  const jti = randomUUID(), iat = seconds(), exp = iat + 300;
  const single = { token: await accessToken(client, { scope, jti, iat, exp }) };
  matches(await client.tool(name, {}, single), ready);
  const { issuer, installationId, privateKey, kid } = client.signer;
  const revocation = await signJws(privateKey, kid, 'rer-agent-access-revocation+jwt', {
    iss: issuer, aud: j.appOrigin, installation_id: installationId, business: client.business,
    token_id: jti, token_exp: exp, iat, exp,
  });
  const response = await client.request('/api/rer/agent-access/revoke', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revocation }),
  });
  assert.equal(response.status, 200);
  await response.body.cancel();
  refused(await client.tool(name, {}, single), 401);
  matches(await client.tool(name, {}, auth), ready);

  // Retain a synthetic Business teammate without initiating an invitation.
  const id = '01J00000000000000000000093', sub = randomUUID(), email = 'synthetic-admin@example.test';
  await j.db.batch([
    j.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,'Manager','admin','active',?)").bind(id, email, Date.now()),
    j.db.prepare("INSERT INTO bs_team(email,operator_id,invite,state,business_id,business_role) VALUES(?,?,0,'active',?,'admin')").bind(email, id, sub),
  ]);
  const admin = { token: await accessToken({ ...client, person: { sub, email }, agentId: randomUUID(), consent: randomUUID() }, { scope }) };
  matches(await client.tool(name, {}, admin), ready);
  await client.adopt(hold);
  const pending = await client.tool(name, {}, admin);
  assert.equal(pending.result.resultType, 'input_required');
  withheld(pending.body);
  await j.json('/api/app/operators/' + id + '/role', 'POST', { role: 'communicator' });
  assert.deepEqual(await list(admin), []);
  refused(await client.tool(name, {}, admin), 403);
  const decision = await client.decideApproval(pending);
  assert.equal(decision.body.approval.state, 'refused');
  withheld(decision.body);
}

function sensitive(rule) {
  const policy = autonomousPolicy();
  policy.rules.push({ id: 'import-check', class: 'sensitive', ...rule });
  return policy;
}
const hold = sensitive({ do: 'approval', approver: ['role:owner'], wait: 'PT1H' });

async function verifyPolicy(j, client, auth, call) {
  const before = await inventory(j.db);
  await client.adopt(null);
  assert.deepEqual((await client.mcp('tools/list', {}, auth)).result.tools, []);
  refused(await call(), 'policy_unset');
  await client.adopt(autonomousPolicy(), { paused: true });
  refused(await call(), 'agents_paused');
  await client.adopt(sensitive({ do: 'blocked' }));
  refused(await call(), 'policy_blocked');
  await client.adopt(hold);
  const held = await call();
  assert.equal(held.result.resultType, 'input_required');
  assert.deepEqual(held.decision.classes.map(row => row.facts), [facts]);
  withheld(held.body);
  const resume = { requestState: held.result.requestState };
  const id = held.result._meta[APPROVAL].id;
  const view = await client.personJson('/agents/api/approvals/' + id);
  assert.deepEqual(view.approval.summary, { arguments: {} });
  withheld(view);
  const setBinding = destination => j.db.prepare("UPDATE ik_door_scopes SET destination=? WHERE namespace='sorry'").bind(destination).run();
  await setBinding('elsewhere');
  await client.reopen();
  const approval = await client.decideApproval(held);
  assert.equal(approval.body.approval.state, 'executed');
  withheld(approval.body);
  const stored = await j.db.prepare('SELECT result FROM agent_door_approvals WHERE id=?').bind(id).first();
  assert.deepEqual(JSON.parse(stored.result).result, blocked('binding'));
  matches(await call(resume), blocked('binding'));
  await setBinding('lamp');
  matches(await call(resume), ready);
  await setBinding('elsewhere');
  matches(await call(resume), blocked('binding'));
  await client.adopt(sensitive({ do: 'blocked' }));
  refused(await call(resume), 'policy_blocked');
  refused(await call(), 'policy_blocked');
  await setBinding('lamp');

  await client.adopt(hold);
  const awaiting = await call();
  withheld(awaiting.body);
  await client.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [client.consent] } });
  refused(await call({ requestState: awaiting.result.requestState }), 401);
  refused(await call(resume), 401);
  assert.equal((await client.mcp('tools/list', {}, auth)).status, 401);
  assert.equal((await client.personJson('/agents/api/approvals/' + awaiting.result._meta[APPROVAL].id)).approval.state, 'expired');
  await client.adopt(autonomousPolicy(), { revoked: { agents: [client.agentId], consents: [] } });
  refused(await call(), 401);

  const events = (await j.db.prepare("SELECT event FROM agent_door_events WHERE json_extract(event,'$.type') LIKE 'approval.%'").all())
    .results.map(row => JSON.parse(row.event));
  assert.ok(events.some(event => event.type === 'approval.pending') && events.some(event => event.type === 'approval.decided'));
  for (const event of events) assert.deepEqual(event.classes, [{ class: 'sensitive', facts }]);
  withheld(events);
  const audit = (await j.db.prepare("SELECT row,evidence FROM agent_door_audit WHERE json_extract(row,'$.tool')=?").bind(name).all()).results;
  assert.ok(audit.some(row => JSON.parse(row.row).outcome === 'refused'));
  withheld(audit);
  assert.deepEqual(await inventory(j.db), before);
  await client.adopt(autonomousPolicy());
  matches(await call(), ready);
  await client.stop();
  refused(await call(), 401);
  refused(await call(resume), 401);
}

async function secondCatalogue() {
  const { j, move, silent, close } = await preferenceFixture();
  try {
    const client = await pairBusiness(j);
    const auth = { token: await accessToken(client, { scope }) };
    const plan = await move.plan(publicInput());
    await move.apply(plan.planId, plan.fingerprint);
    matches(await client.tool(name, {}, auth), ready);

    // An authentic /2 adoption must close /1, including across restart.
    const catalogue = 'rer-agent-classes/2', iat = seconds();
    const document = { ...autonomousPolicy(), catalogue };
    const { privateKey, kid, issuer, installationId } = client.signer;
    const document_sha256 = hash(canonical(document));
    const revision_signature = await signJws(privateKey, kid, 'rer-agent-policy-revision+jwt', {
      v: 1, iss: issuer, business: client.business, revision: 2, catalogue, iat, confirmed_by: client.person.sub,
      confirmed_at: new Date(iat * 1000).toISOString(), document_sha256,
    });
    const { policy } = await policyEnvelope(client, document, { seq: 2, revision: 2, catalogue, revision_signature });
    const receipt = await j.json('/api/rer/agent-policy', 'POST', { policy });
    assert.equal(receipt.door.effects.catalogue, catalogue);
    assert.ok(!receipt.door.effects.surfaces.includes(name));
    const review = 'lamp.subscribers.review_sorry_inactive';
    assert.ok(!receipt.door.effects.surfaces.includes(review));
    await client.reopen();
    const current = { token: await accessToken(client, { scope, seed: 'lamp',
      policy: { catalogue, installation_id: installationId, seq: 2, revision: 2, document_sha256 } }) };
    for (const grant of [auth, current]) {
      assert.deepEqual((await client.mcp('tools/list', {}, grant)).result.tools, []);
      refused(await client.tool(name, {}, grant), 'effect_principal_unavailable');
    }
    const reviewGrant = { token: await accessToken(client, { scope: 'lamp:sorry-review', seed: 'lamp',
      policy: { catalogue, installation_id: installationId, seq: 2, revision: 2, document_sha256 } }) };
    assert.deepEqual((await client.mcp('tools/list', {}, reviewGrant)).result.tools, []);
    refused(await client.tool(review, { upload_id: randomUUID(), idempotency_key: randomUUID(), max_records: 100 },
      reviewGrant), 'effect_principal_unavailable');
    await silent();
  } finally { await close(); }
}

export async function agentPreflight() {
  const { j, move, silent, tick, close } = await preferenceFixture();
  try {
    const client = await pairBusiness(j);
    client.seq = client.revision = 1;
    const auth = { token: await accessToken(client, { scope }) };
    const call = (options = {}) => client.tool(name, {}, { ...auth, ...options });
    const compare = async native => {
      // Direct fixture changes to the job checkpoint dirty the public page
      // without scheduling a build. Let the Worker settle that work first.
      if (native.reason === 'page' || native.status === 'ready_for_input') {
        const work = await j.db.prepare('SELECT requested_revision,completed_revision FROM public_snapshot_work').first();
        if (work.requested_revision !== work.completed_revision) await tick();
        await publicAliasInventory(j);
      }
      const before = await inventory(j.db);
      matches(await call(), native);
      assert.deepEqual(await inventory(j.db), before);
    };
    await checkBaseline(j, move, publicInput(), compare);
    await client.reopen();
    await retainedEvidence(j, async expected => {
      const native = await j.json(preflight);
      assert.deepEqual(native, expected);
      await compare(native);
    });
    await verifyGrants(j, client, auth);
    await verifyPolicy(j, client, auth, call);
    assert.deepEqual(client.points.filter(point => !point.ok), []);
    await silent();
  } finally { await close(); }
  await secondCatalogue();
}

if (import.meta.main) {
  await agentPreflight();
  console.log('AGENT-008 MOVE-013 signed Sorry preflight passed.');
}
