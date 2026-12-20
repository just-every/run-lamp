import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { accessToken, autonomousPolicy, seconds, signJws } from '../../../modules/agent-door/conformance/crypto.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { assertNoNewNotificationWork, undoNotificationInventory } from '../../helpers/import-notifications.mjs';
import { openStatusJourney } from './status-journey.mjs';

const write = args => ({ ...args, idempotency_key: randomUUID() });
const page = draft => write({ ...draft, channels: 'page_only' });
const scope = 'lamp:read lamp:draft lamp:publish';

// An existing incident follow is independent of ordinary channel selection.
async function follow(db, id) {
  const now = new Date(Date.now() - 1000).toISOString();
  const reader = randomUUID();
  await db.batch([
    db.prepare("INSERT INTO subscribers(id,channel,destination,state,selection_mode,token_hash,created_at,updated_at) VALUES(?,'email',?,'active','all',?,?,?)")
      .bind(reader, 'incident:' + id + ':email:' + reader, randomUUID(), now, now),
    db.prepare("INSERT INTO incident_subscriptions(subscriber_id,incident_id,destination,include_report,created_at) VALUES(?,?,'synthetic-reader@example.test',0,?)")
      .bind(reader, id, now),
  ]);
  return () => db.prepare('UPDATE incident_subscriptions SET ended_at=? WHERE subscriber_id=?').bind(new Date().toISOString(), reader).run();
}

export async function delegatedIncident(t, pairBusiness) {
  const j = await openStatusJourney({ builtWorker: true });
  t.after(() => j.close());
  const member = { id: randomUUID(), email: 'synthetic-reader@example.test', name: 'On call', role: 'member', invite: 1 };
  const client = await pairBusiness(j, [member]);
  client.seq = client.revision = 1;
  await j.signIn(member.email);
  const operator = (await j.json('/api/app/session')).operator;
  await j.signIn();
  const role = role => j.json('/api/app/operators/' + operator.id + '/role', 'POST', { role });
  const second = { token: await accessToken({ ...client, agentId: randomUUID(), consent: randomUUID(),
    person: { sub: member.id, email: member.email } }, { scope }) };
  const read = { token: await accessToken(client, { scope: 'lamp:read' }) };
  const grant = { token: await accessToken(client, { scope }) };
  const listed = await client.mcp('tools/list', {}, grant);
  const call = (name, args, access = grant) => {
    assert.ok(listed.result.tools.some(tool => tool.name === 'lamp.' + name), name);
    return client.tool('lamp.' + name, args, access);
  };
  const run = async (name, args, access) => {
    const result = await call(name, args, access);
    assert.equal(result.result?.isError, false, name + ' ' + errorCode(result));
    return result.result.structuredContent;
  };
  const before = await undoNotificationInventory(j);
  const jti = randomUUID(), exp = seconds() + 300;
  const short = { token: await accessToken(client, { scope, jti, exp }) };
  await run('components.list', {}, short);
  const { issuer, installationId, privateKey, kid } = client.signer;
  const iat = seconds();
  const revocation = await signJws(privateKey, kid, 'rer-agent-access-revocation+jwt', {
    iss: issuer, aud: j.appOrigin, installation_id: installationId, business: client.business,
    token_id: jti, token_exp: exp, iat, exp: iat + 300,
  });
  const revoked = await j.raw('/api/rer/agent-access/revoke', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revocation }) });
  assert.equal(revoked.status, 200);
  await revoked.body?.cancel();
  const { id: component_id } = await j.component('Checkout API');
  const monitor = { monitor_id: 'checkout-us', component_id };
  const join = await run('alerts.connect_uptime', write({
    key: randomUUID().replaceAll('-', '').padEnd(43, 'x'), monitor_mappings: [monitor],
  }));
  assert.deepEqual((await run('alerts.uptime_monitors', { component_id }, read)).mappings,
    [{ source_id: join.source_id, monitor_id: monitor.monitor_id }]);
  const window = { component_id, from: '2026-12-18T10:00:00Z', to: '2026-12-18T11:00:00Z' };
  assert.deepEqual((await run('incidents.list', { window }, read)).incidents, []);
  assert.deepEqual((await run('maintenance.list', { window }, read)).maintenance, []);

  const title = 'Checkout disruption', next_update_at = new Date(Date.now() + 3600000).toISOString();
  const draft = await run('incidents.draft', write({ title, component_ids: [component_id],
    body: 'Private placeholder', affected_audience: 'Shoppers', next_update_at }));
  const { id } = draft;
  const edit = { ...draft, body: 'Checkout is slow' };
  assert.equal((await call('incidents.draft', write(edit), short)).status, 401);
  assert.equal(errorCode(await call('incidents.draft', write(edit), read)), 'insufficient_scope');
  await role('communicator');
  for (const [tool, args] of [['read', { id }], ['draft', write(edit)], ['declare', page(draft)]]) {
    const denied = await call('incidents.' + tool, args, second);
    assert.equal(errorCode(denied), 'incident_not_found');
    assert.ok(!JSON.stringify(denied.body).includes('Private placeholder'));
  }
  await role('viewer');
  const heldPolicy = client.adoptedPolicy.document;
  const blocked = autonomousPolicy();
  blocked.rules.push({ id: 'hold-publication', class: 'external', do: 'blocked' });
  await client.adopt(blocked);
  assert.equal(errorCode(await call('incidents.declare', page(draft))), 'policy_blocked');
  assert.equal((await run('incidents.read', { id })).body, 'Private placeholder');
  const noDraft = autonomousPolicy();
  noDraft.rules.push({ id: 'block-draft', class: 'standard', do: 'blocked' });
  await client.adopt(noDraft);
  assert.equal(errorCode(await call('incidents.draft', write(edit))), 'policy_blocked');
  assert.equal((await j.read(id)).draft.customerImpact, 'Private placeholder');
  const review = { ...heldPolicy, reviewers: ['sponsor'], rules: [
    ...heldPolicy.rules, { id: 'review-work', class: 'standard', do: 'review' },
  ] };
  await client.adopt(review);
  const saved = await run('incidents.draft', write(edit));
  assert.ok((await client.personJson('/agents/api/reviews')).reviews.some(row => row.tool === 'lamp.incidents.draft' && row.state === 'open'));
  const pending = await call('incidents.declare', page(saved));
  assert.equal(pending.decision?.disposition, 'approval');
  assert.ok(!(await j.publicText('/')).includes(title));
  await client.adopt(heldPolicy);
  assert.equal((await client.decideApproval(pending)).body.approval?.state, 'refused');
  assert.equal((await j.read(id)).updates.length, 0);
  const declaration = page(saved);
  const held = await call('incidents.declare', declaration);
  assert.equal((await client.decideApproval(held)).body.approval?.state, 'executed');
  const first = await run('incidents.declare', declaration);
  await j.visible('/', title);
  assert.ok(!(await j.publicText('/')).includes('Private placeholder'));
  const visible = await run('incidents.inspect', { id }, second);
  assert.equal(visible.revision, null);
  assert.deepEqual(visible.updates.map(row => row.id), [first.update_id]);
  assert.equal(errorCode(await call('incidents.draft', write({ id, revision: first.revision, body: 'Denied' }), second)), 'insufficient_scope');

  await client.adopt(autonomousPolicy());
  for (const [action, lifecycle, body] of [['update', 'Monitoring', 'Checkout is improving'], ['resolve', 'Resolved', 'Checkout recovered']]) {
    const { revision } = await run('incidents.inspect', { id });
    const update = await run('incidents.draft', write({ id, revision, body, lifecycle, next_update_at }));
    const history = await run('incidents.inspect', { id });
    assert.equal(history.revision, null);
    assert.ok(!JSON.stringify(history).includes(body));
    const name = 'incidents.' + action;
    if (action === 'update') {
      const end = await follow(j.db, id);
      assert.equal(errorCode(await call(name, page(update))), 'publication_delivery_unsupported');
      assert.equal((await j.read(id)).updates.length, 1);
      assert.equal((await j.read(id)).draft.customerImpact, body);
      await end();
    }
    const args = page(update);
    const published = await run(name, args);
    assert.deepEqual(await run(name, args), published);
    const reach = await run('incidents.reach', { id, update_id: published.update_id });
    assert.deepEqual(reach.channels.map(c => [c.committed, c.delivered]), [[0, 0], [0, 0]]);
  }
  const final = await run('incidents.inspect', { id });
  assert.equal(final.state, 'resolved');
  assert.deepEqual(final.updates.map(u => u.body), [edit.body, 'Checkout is improving', 'Checkout recovered']);
  await j.visible('/incidents/' + final.reference, 'Checkout recovered');
  await assertNoNewNotificationWork(j, before, 'page-only incident');
  await client.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [client.consent] } });
  assert.equal((await call('incidents.draft', write(edit))).status, 401);
  await run('incidents.inspect', { id }, second);
  await client.stop();
  assert.equal((await call('incidents.inspect', { id }, second)).status, 401);
  t.diagnostic('Signed Business policy, author-only edit, stale approval refused, approved declaration, follower rollback, autonomous update and resolution, zero delivery work, token revocation, revoked consent and Stop.');
}
