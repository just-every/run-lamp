import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { accessToken, seconds, signJws } from '../../../modules/agent-door/conformance/crypto.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { document_sha256 } from '../../../modules/agent-door/policy/document.ts';

const catalogue = 'rer-agent-classes/2';
const scope = 'lamp:draft lamp:publish lamp:read';
const digest = 'a'.repeat(64);
const own = 'own-tool-work';
const surfaces = [
  'components.list', 'alerts.uptime_monitors', 'incidents.list', 'maintenance.list',
  'incidents.inspect', 'incidents.reach', 'incidents.read.private', 'incidents.draft.new-private',
  'incidents.draft.edit-private', 'incidents.declare', 'incidents.update', 'incidents.resolve',
];

// Installation-local enrollment is provisioned out of band, never by an agent.
async function incidentDelegation(j, client) {
  const { issuer, installationId, privateKey, kid } = client.signer;
  const { business } = client;
  const enrollment = {
    id: randomUUID(), source_sha: 'b'.repeat(40), fingerprint: digest, version_id: randomUUID(),
    deployment_id: randomUUID(), account_id: randomUUID(), script: 'lamp', pair_generation: randomUUID(),
    native_owner_id: (await j.json('/api/app/session')).operator.id, consent_sha256: digest,
    artifact_sha256: digest, config_sha256: digest, graph_sha256: digest, qualification_sha256: digest,
    effects: surfaces.map(name => ({ surface: 'lamp.' + name, classes: [own,
      ...(/\.(declare|update|resolve)$/.test(name) ? ['customer-send'] : []),
      ...(name.endsWith('edit-private') ? ['last-copy-loss'] : []),
    ] })),
  };
  await client.reopen({ RER_DEPLOY_SOURCE: enrollment.source_sha, RER_DEPLOY_FINGERPRINT: digest,
    RER_VERSION: { id: enrollment.version_id } });
  await j.db.prepare('INSERT INTO agent_door_receiver_qualifications VALUES (?,?,?,?,?,?,NULL)')
    .bind(enrollment.id, business, installationId, 'lamp', scope, JSON.stringify(enrollment)).run();
  let seq = 1;
  return async (publication, { edit = 'autonomous', internal = 'autonomous', daily } = {}) => {
    seq++;
    const iat = seconds(), exp = iat + 172800;
    const document = { schema: 'rer-agent-policy/1', catalogue, spend: { none: true }, reviewers: ['role:owner'], rules: [
      { id: 'internal', class: own, do: internal,
        ...(internal === 'approval' ? { approver: ['sponsor'], wait: 'PT1H' } : {}) },
      { id: 'edit', class: 'last-copy-loss', do: edit },
      ...(daily ? [{ id: 'daily', class: 'customer-send', seed: 'lamp', max_per_day: daily, do: 'autonomous' }] : []),
      { id: 'publication', class: 'customer-send', do: publication,
        ...(publication === 'approval' ? { approver: ['role:owner'], wait: 'PT1H' } : {}) },
    ] };
    const document_sha = await document_sha256(document);
    const revision_signature = await signJws(privateKey, kid, 'rer-agent-policy-revision+jwt', {
      v: 1, iss: issuer, business, revision: seq, catalogue, document_sha256: document_sha,
      confirmed_by: client.person.sub, confirmed_at: new Date(iat * 1000).toISOString(), iat,
    });
    const policy = await signJws(privateKey, kid, 'rer-agent-policy+jwt', {
      v: 1, iss: issuer, aud: j.appOrigin, sub: installationId, business, document, paused: false,
      catalogue, seq, revision: seq, revision_signature,
      iat, exp, receiver_authority: { epoch: 1, bindings: [enrollment.id] } });
    const response = await j.raw('/api/rer/agent-policy', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ policy }) });
    assert.equal(response.status, 200, 'the signed company policy was accepted');
    assert.deepEqual((await response.json()).door.effects.bindings, [enrollment.id]);
    const jti = randomUUID();
    const issue = (effects, changes = {}) => accessToken(client, { scope, seed: 'lamp', iat, exp, jti,
      policy: { installation_id: installationId, seq, revision: seq, catalogue, document_sha256: document_sha,
        receiver: { ...enrollment, effects, binding_epoch: 1 } }, ...changes });
    const revoke = async () => {
      const now = seconds();
      const revocation = await signJws(privateKey, kid, 'rer-agent-access-revocation+jwt', {
        iss: issuer, aud: j.appOrigin, installation_id: installationId, business, token_id: jti,
        token_exp: exp, iat: now, exp: now + 300,
      });
      const result = await j.raw('/api/rer/agent-access/revoke', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revocation }) });
      assert.equal(result.status, 200);
      await result.body?.cancel();
    };
    return { token: await issue(enrollment.effects), revoke,
      limited: async changes => ({ token: await issue(enrollment.effects.filter(e => e.surface === 'lamp.incidents.inspect'),
        { jti: randomUUID(), ...changes }) }) };
  };
}

export async function delegatedIncident(j, client) {
  const [component] = (await client.tool('lamp.components.list', {})).result.structuredContent.components;
  const join = await client.tool('lamp.alerts.connect_uptime', {
    key: randomUUID().replaceAll('-', '').padEnd(43, 'x'), idempotency_key: randomUUID(),
    monitor_mappings: [{ monitor_id: 'explicit-id', component_id: component.id }],
  });
  assert.equal(join.result?.isError, false, errorCode(join));
  const policy = await incidentDelegation(j, client);
  let grant = await policy('blocked', { edit: 'blocked' });
  const listed = await client.mcp('tools/list', {}, grant);
  assert.equal(listed.status, 200);
  const tools = listed.result.tools.map(tool => tool.name);
  const call = (name, args) => {
    assert.ok(tools.includes('lamp.' + name), name);
    return client.tool('lamp.' + name, args, grant);
  };
  const run = async (name, args) => {
    const result = await call(name, args);
    assert.equal(result.result?.isError, false, name + ' ' + errorCode(result));
    return result.result.structuredContent;
  };
  const [{ id: component_id }] = (await run('components.list', {})).components;
  assert.deepEqual((await run('alerts.uptime_monitors', { component_id })).mappings,
    [{ source_id: join.result.structuredContent.source_id, monitor_id: 'explicit-id' }]);
  const window = { component_id, from: '2026-12-18T10:00:00Z', to: '2026-12-18T11:00:00Z' };
  assert.deepEqual((await run('incidents.list', { window })).incidents, []);
  assert.deepEqual((await run('maintenance.list', { window })).maintenance, []);

  const write = args => ({ ...args, idempotency_key: randomUUID() });
  const title = 'Checkout disruption', next_update_at = new Date(Date.now() + 3600000).toISOString();
  const draft = await run('incidents.draft', write({ title, component_ids: [component_id],
    body: 'Private placeholder', affected_audience: 'Shoppers', next_update_at }));
  const { id } = draft;
  const edit = { ...draft, body: 'Checkout is slow' };
  assert.equal(errorCode(await call('incidents.draft', write(edit))), 'policy_blocked');
  assert.equal((await run('incidents.read', { id })).body, 'Private placeholder');
  assert.equal(errorCode(await call('incidents.declare', write(draft))), 'policy_blocked');
  assert.deepEqual((await run('incidents.list', {})).incidents, []);
  assert.ok(!(await j.publicText('/')).includes(title));

  grant = await policy('approval', { edit: 'review' });
  const saved = await run('incidents.draft', write(edit));
  const { reviews } = await client.personJson('/agents/api/reviews');
  assert.ok(reviews.some(row => row.tool === 'lamp.incidents.draft' && row.state === 'open'));
  assert.equal(errorCode(await call('incidents.declare', write({ ...saved, channels: ['email'] }))), 'publication_delivery_unsupported');
  const declaration = write(saved);
  const pending = await call('incidents.declare', declaration);
  assert.equal(pending.decision?.disposition, 'approval');
  assert.equal((await j.read(id)).updates.length, 0);
  await grant.revoke();
  assert.equal((await call('incidents.declare', write(saved))).status, 401);
  assert.equal((await client.decideApproval(pending)).status, 409);
  assert.equal((await j.read(id)).updates.length, 0);

  grant = await policy('approval');
  const approved = await call('incidents.declare', write(saved));
  assert.equal((await client.decideApproval(approved)).body.approval?.state, 'executed');
  await j.visible('/', title);
  assert.ok(!(await j.publicText('/')).includes('Private placeholder'));
  const limited = await grant.limited();
  assert.deepEqual((await client.mcp('tools/list', {}, limited)).result.tools.map(t => t.name), ['lamp.incidents.inspect']);
  const visible = await client.tool('lamp.incidents.inspect', { id }, limited);
  assert.equal(visible.result.structuredContent.state, 'active');
  const denied = await client.tool('lamp.incidents.draft', write({ id, revision: visible.result.structuredContent.revision,
    body: 'Read grants no write' }), limited);
  assert.equal(errorCode(denied), 'receiver_surface_unqualified');
  const expired = await grant.limited({ iat: seconds() - 100, exp: seconds() - 1 });
  assert.equal((await client.mcp('tools/list', {}, expired)).status, 401);
  const old = grant;
  grant = await policy('blocked', { daily: 2 });
  assert.deepEqual((await client.mcp('tools/list', {}, old)).result.tools, []);
  for (const [action, lifecycle, body] of [['update', 'Monitoring', 'Checkout is improving'], ['resolve', 'Resolved', 'Checkout recovered']]) {
    const { revision } = await run('incidents.inspect', { id });
    const update = await run('incidents.draft', write({ id, revision, body, lifecycle, next_update_at }));
    const history = await run('incidents.inspect', { id });
    assert.equal(history.revision, null);
    assert.ok(!JSON.stringify(history).includes(body));
    if (action === 'resolve') {
      // The approved declaration and autonomous update consumed today's allowance.
      assert.equal(errorCode(await call('incidents.resolve', write(update))), 'policy_blocked');
      grant = await policy('autonomous');
    }
    const args = write(update);
    const published = await run('incidents.' + action, args);
    assert.deepEqual(await run('incidents.' + action, args), published);
    const reach = await run('incidents.reach', { id, update_id: published.update_id });
    assert.deepEqual(reach.channels.map(c => [c.committed, c.delivered]), [[0, 0], [0, 0]]);
  }
  const final = await run('incidents.inspect', { id });
  assert.equal(final.state, 'resolved');
  assert.deepEqual(final.updates.map(u => u.body), [edit.body, 'Checkout is improving', 'Checkout recovered']);
  await j.visible('/incidents/' + final.reference, 'Checkout recovered');
  grant = await policy('blocked', { edit: 'blocked', internal: 'approval' });
  const heldRead = await call('incidents.inspect', { id });
  assert.equal(heldRead.result?.resultType, 'input_required');
  assert.equal((await client.decideApproval(heldRead)).body.approval?.state, 'executed');
  const resumed = await client.tool('lamp.incidents.inspect', { id }, { ...grant, requestState: heldRead.result.requestState });
  assert.deepEqual(resumed.result?.structuredContent, final);
  await client.stop();
  assert.equal((await call('incidents.inspect', { id })).status, 401);
}
