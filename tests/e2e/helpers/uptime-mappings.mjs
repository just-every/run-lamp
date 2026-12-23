import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { accessToken, autonomousPolicy } from '../../../modules/agent-door/conformance/crypto.mjs';
import { APPROVAL, errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { assertNoNewNotificationWork, undoNotificationInventory } from '../../helpers/import-notifications.mjs';
import { monitorTool } from './paired-monitors.mjs';
import { openStatusJourney } from './status-journey.mjs';

const list = 'lamp.alerts.list_uptime_mappings';
const patch = 'lamp.alerts.patch_uptime_monitors';
const content = answer => {
  assert.equal(answer.result?.isError, false, errorCode(answer));
  return answer.result.structuredContent;
};

export async function maintainMappings(j, client, source_id, early, alert, read) {
  const late = (await j.component('Warehouse')).id;
  await j.visible('/', 'Warehouse');
  const picks = Array.from({ length: 501 }, (_, i) => ({ monitor_id: 'probe-' + i, component_id: i < 300 ? early : late }));
  const { source: other } = await j.json('/api/app/intake/sources', 'POST', {
    name: 'Second Uptime', preset: 'uptime', credentialKind: 'bearer-token',
    monitorMappings: [{ monitorId: 'probe-0', componentId: late }],
  }, 201);
  const before = await undoNotificationInventory(j);
  const route = async (monitor, expected) => {
    const response = await alert(monitor, randomUUID());
    assert.equal(response.status, expected ? 202 : 400, monitor);
    const { incidentId } = await response.json();
    if (!expected) return assert.equal(incidentId, null);
    const incident = await j.read(incidentId);
    assert.deepEqual(incident.components.map(row => row.componentId), [expected]);
    assert.deepEqual(incident.updates, []);
  };
  assert.equal(errorCode(await client.tool('lamp.alerts.map_uptime_monitors', {
    source_id, monitor_mappings: picks, idempotency_key: randomUUID(),
  })), 'invalid_arguments');
  await route('checkout-monitor', null); // Omitted by the earlier full replacement.
  await route('probe-500', null);
  const tools = (await client.mcp('tools/list')).result.tools;
  assert.ok(tools.find(tool => tool.name === list)?.annotations.readOnlyHint);
  assert.ok(tools.find(tool => tool.name === patch)?.inputSchema.required.includes('revision'));
  const page = async (cursor, id = source_id) => content(await client.tool(list, { source_id: id, cursor }));
  const edit = (revision, changes) => ({ source_id, revision, changes, idempotency_key: randomUUID() });
  const initial = await page();
  assert.deepEqual(initial.monitor_mappings, [{ monitor_id: 'other-monitor', component_id: early }]);
  const first = edit(initial.revision, picks.slice(0, 200));
  assert.equal(errorCode(await client.tool(patch, first, read)), 'insufficient_scope');
  assert.deepEqual(content(await client.tool(list, { source_id }, read)), initial);
  const publish = { token: await accessToken(client, { scope: 'lamp:publish' }) };
  const offered = (await client.mcp('tools/list', {}, publish)).result.tools.map(tool => tool.name);
  assert.ok(offered.includes(patch) && !offered.includes(list));
  assert.equal(errorCode(await client.tool(list, { source_id }, publish)), 'insufficient_scope');
  assert.equal(errorCode(await client.tool(patch, { ...first, source_id: other.id })), 'revision_conflict');
  assert.equal(errorCode(await client.tool(patch, edit(initial.revision, [picks[0], { ...picks[1], component_id: other.id }]))), 'not_found');
  const saved = content(await client.tool(patch, first, publish));
  const cursor = (await page()).next_cursor;
  assert.ok(cursor);
  assert.equal(errorCode(await client.tool(patch, edit(initial.revision, [picks[200]]))), 'revision_conflict');
  assert.equal(errorCode(await client.tool(patch, { ...first, changes: [picks[201]] })), 'idempotency_conflict');
  const second = content(await client.tool(patch, edit(saved.revision, picks.slice(200, 400))));
  assert.equal(errorCode(await client.tool(list, { source_id, cursor })), 'revision_conflict');
  assert.equal(errorCode(await client.tool(list, { source_id, cursor }, read)), 'revision_conflict');
  // The native form might have been open before these pages were added.
  const native = { name: 'Uptime', preset: 'uptime', credentialKind: 'bearer-token' };
  await j.json('/api/app/intake/sources/' + source_id, 'PUT', {
    ...native, monitorMappings: [{ monitorId: 'other-monitor', componentId: early }],
  }, 400);
  const settings = await j.json('/api/app/intake/sources/' + source_id, 'PUT', native);
  assert.equal(settings.source.monitorMappings.length, second.total);
  const last = content(await client.tool(patch, edit((await page()).revision, picks.slice(400))));
  await client.reopen();
  assert.deepEqual(content(await client.tool(patch, first)), saved);
  const all = [];
  let next;
  do {
    const result = await page(next);
    assert.equal(result.revision, last.revision);
    all.push(...result.monitor_mappings);
    next = result.next_cursor;
  } while (next);
  assert.deepEqual(all, [...initial.monitor_mappings, ...picks]);
  await route('probe-0', early);
  await route('probe-500', late);

  // The old tool still supports a deliberate full replacement on a large source.
  const grow = edit((await page(undefined, other.id)).revision, picks.slice(1, 201));
  assert.equal(content(await client.tool(patch, { ...grow, source_id: other.id })).total, 201);
  const replacement = [{ ...picks[0], component_id: late }];
  content(await client.tool('lamp.alerts.map_uptime_monitors', {
    source_id: other.id, monitor_mappings: replacement, idempotency_key: randomUUID(),
  }));
  assert.deepEqual((await page(undefined, other.id)).monitor_mappings, replacement);

  const remove = { monitor_id: 'probe-0', component_id: null };
  assert.equal(errorCode(await client.tool(patch, edit(last.revision, [remove, picks[0]]))), 'invalid_arguments');
  client.seq = client.revision = 1;
  const policy = rule => client.adopt({ ...autonomousPolicy(), reviewers: ['sponsor'], rules: [
    ...autonomousPolicy().rules, { class: 'live', id: 'mapping-policy', ...rule },
  ] });
  await policy({ do: 'blocked' });
  assert.equal(errorCode(await client.tool(patch, edit(last.revision, [remove]))), 'policy_blocked');
  await policy({ do: 'review' });
  const changed = content(await client.tool(patch, edit(last.revision, [{ ...picks[1], component_id: late }])));
  assert.ok((await client.personJson('/agents/api/reviews')).reviews.some(row => row.tool === patch && row.state === 'open'));
  await policy({ do: 'approval', approver: ['sponsor'], wait: 'PT1H' });
  const removal = edit(changed.revision, [remove]);
  const stale = await client.tool(patch, edit(changed.revision, [picks[1]]));
  const held = await client.tool(patch, removal);
  assert.equal(held.decision?.disposition, 'approval');
  const { approval } = await client.personJson('/agents/api/approvals/' + held.result._meta[APPROVAL].id);
  assert.equal(approval.summary.target.id, source_id);
  assert.ok(approval.summary.items.some(item => item.includes('probe-0') && item.includes(early) && item.includes('remove')));
  assert.equal((await page()).revision, changed.revision);
  assert.equal((await client.decideApproval(held)).body.approval?.state, 'executed');
  assert.equal((await client.decideApproval(stale)).body.approval?.code, 'revision_conflict');
  const removed = content(await client.tool(patch, removal));
  assert.equal(removed.total, 501);
  await route('probe-0', null);
  await route('probe-1', late);
  await route('probe-500', late);
  assert.deepEqual((await page(undefined, other.id)).monitor_mappings, [{ ...picks[0], component_id: late }]);
  const pending = await client.tool(patch, edit(removed.revision, [picks[0]]));
  assert.equal(pending.decision?.disposition, 'approval');
  await client.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [client.consent] } });
  const ended = await client.decideApproval(pending);
  assert.deepEqual([ended.body.approval.state, ended.body.approval.code], ['refused', 'approval_authority_lost'], 'a yes does nothing for an agent whose access ended');
  assert.equal((await client.tool(patch, removal)).status, 401);
  assert.equal((await client.tool(list, { source_id }, read)).status, 401);
  const active = { token: await accessToken(client, { consent: randomUUID() }) };
  assert.equal(content(await client.tool(list, { source_id }, active)).revision, removed.revision);
  await client.stop();
  assert.equal((await client.tool(list, { source_id }, active)).status, 401);
  assert.equal((await client.tool(patch, edit(removed.revision, [picks[0]]), active)).status, 401);
  await route('probe-0', null);
  assert.deepEqual(JSON.parse(await j.publicText('/api/public/v1/incidents')).data, []);
  assert.equal(JSON.parse(await j.publicText('/api/public/status')).overall, 'Operational');
  await assertNoNewNotificationWork(j, before, 'private Uptime routing');
}

// Exercise native GET and MCP as the same non-publishing operator on a separate installation.
export async function inventoryMappings(t, pairBusiness) {
  let outbound = 0;
  const j = await openStatusJourney({ builtWorker: true, providerEdge() { outbound++; } });
  t.after(() => j.close());
  const member = { id: randomUUID(), email: 'synthetic-viewer@example.test', name: 'Inventory', role: 'member', invite: 1 };
  const client = await pairBusiness(j, [member]);
  const reader = { ...client, person: { sub: member.id, email: member.email }, agentId: randomUUID(), consent: randomUUID() };
  await j.signIn(member.email);
  const { operator } = await j.json('/api/app/session');
  await j.signIn();
  const operatorPath = '/api/app/operators/' + operator.id;
  const role = role => j.json(operatorPath + '/role', 'POST', { role });
  await role('viewer');

  const { id: componentId } = await j.component('Private route', { internal: true });
  const path = '/api/app/intake/sources';
  const signingSecret = randomUUID();
  const { source } = await j.json(path, 'POST', {
    name: 'Private source', preset: 'uptime', credentialKind: 'hmac-sha256', signingSecret,
    monitorMappings: ['first', 'second', 'last'].map(id => ({ monitorId: 'private-' + id, componentId })),
  }, 201);
  const { source: other } = await j.json(path, 'POST', {
    name: 'Other source', preset: 'uptime', credentialKind: 'bearer-token',
    monitorMappings: [{ monitorId: 'other-only', componentId }],
  }, 201);
  const { source: different } = await j.json(path, 'POST', {
    name: 'Different preset', preset: 'uptimerobot', credentialKind: 'bearer-token', componentId,
  }, 201);
  const source_id = source.id;
  await j.signIn(reader.person.email, { fresh: true });
  assert.equal((await j.json('/api/app/session')).operator.role, 'viewer');
  const native = async () => (await j.json(path)).sources;
  const before = await native();
  const expected = before.find(row => row.id === source_id).monitorMappings;
  assert.equal(expected.length, 3);
  await j.json(path, 'POST', {}, 403);
  const requests = outbound;
  const notifications = await undoNotificationInventory(j);
  const read = { token: await accessToken(reader, { scope: 'lamp:read' }) };
  const lookup = access => client.tool(monitorTool, { component_id: componentId }, access);
  const deniedLookup = async (access, expected) => {
    const answer = await lookup(access);
    if (typeof expected === 'number') assert.equal(answer.status, expected);
    else assert.equal(errorCode(answer), expected);
    assert.equal(answer.result?.structuredContent, undefined);
    const wire = JSON.stringify(answer.body);
    assert.ok(!wire.includes(source_id) && !wire.includes(other.id) && !/private-|other-only/i.test(wire));
  };
  const viewerMappings = content(await lookup(read)).mappings;
  assert.deepEqual(viewerMappings, [
    ...['private-first', 'private-last', 'private-second'].map(monitor_id => ({ source_id, monitor_id })),
    { source_id: other.id, monitor_id: 'other-only' },
  ]);
  await deniedLookup({ token: await accessToken(client, { scope: 'lamp:publish' }) }, 'insufficient_scope');
  const call = args => client.tool(list, args, read);
  const first = await call({ source_id, limit: 2 });
  assert.equal(first.result?.isError, false, 'Viewer GET returned all three picks, MCP returned ' + errorCode(first));
  const offered = (await client.mcp('tools/list', {}, read)).result.tools;
  const tool = offered.find(row => row.name === list);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool._meta['com.runeditrun/scope'], 'lamp:read');
  assert.deepEqual(tool.inputSchema.required, ['source_id']);
  assert.ok(offered.every(row => row.annotations.readOnlyHint));
  const { revision, next_cursor: cursor } = content(first);
  assert.deepEqual(cursor, { revision, offset: 2 });
  const second = await call({ source_id, cursor });
  for (const [answer, rows, next_cursor] of [[first, expected.slice(0, 2), cursor], [second, expected.slice(2), null]]) {
    const wire = JSON.stringify(answer.body);
    assert.ok(!wire.includes(signingSecret) && !/address|credential|secret|token|endpoint|private source|other-only|\/api\/intake/i.test(wire));
    assert.equal(answer.result._meta['com.runeditrun/untrusted'], true);
    assert.deepEqual(answer.decision.classes.map(row => row.class), ['standard']);
    const audit = JSON.parse(await j.db.prepare('SELECT row FROM agent_door_audit WHERE id=?').bind(answer.decision.id).first('row'));
    assert.deepEqual(audit.resource, { kind: 'alert-source', id: source_id });
    assert.deepEqual(audit.scopes, ['lamp:read']);
    assert.equal(audit.sponsor.id, operator.id);
    assert.deepEqual(content(answer), {
      source_id, revision, total: 3, next_cursor,
      monitor_mappings: rows.map(row => ({ monitor_id: row.monitorId, component_id: row.componentId })),
    });
    assert.deepEqual(JSON.parse(answer.result.content[0].text), { _notice: answer.notice, ...content(answer) });
  }
  for (const [args, code] of [
    [{}, 'invalid_arguments'], [{ source_id: 'Private source' }, 'invalid_arguments'],
    [{ source_id: componentId }, 'not_found'], [{ source_id: different.id }, 'not_found'],
    [{ source_id: other.id, cursor }, 'revision_conflict'],
    [{ source_id, cursor: { revision, offset: 3 } }, 'invalid_arguments'],
  ]) {
    const refused = await call(args);
    assert.equal(errorCode(refused), code);
    assert.equal(refused.result?.structuredContent, undefined);
    assert.ok(!JSON.stringify(refused.body).includes(signingSecret));
  }
  const remove = { source_id, changes: [{ monitor_id: 'private-first', component_id: null }], revision };
  const writes = [
    [patch, remove], ['lamp.alerts.map_uptime_monitors', { source_id, monitor_mappings: [] }],
    ['lamp.alerts.connect_uptime', { key: randomUUID().replaceAll('-', '').padEnd(43, 'k') }],
  ];
  const refuseWrites = async (access, code) => {
    for (const [name, args] of writes) {
      const denied = await client.tool(name, { ...args, idempotency_key: randomUUID() }, access);
      assert.equal(errorCode(denied), code, name);
    }
  };
  await refuseWrites(read, 'insufficient_scope');
  assert.deepEqual(await native(), before);
  await j.signIn();
  // A communicator can publish incidents but cannot change alert sources.
  const both = { token: await accessToken(reader, { scope: 'lamp:read lamp:publish' }) };
  await role('communicator');
  await refuseWrites(both, 'native_permission_required');
  await role('viewer');
  await refuseWrites(both, 'insufficient_scope');
  assert.deepEqual(content(await call({ source_id, cursor })), content(second));

  client.seq = client.revision = 1;
  const policy = rule => client.adopt({ ...autonomousPolicy(), rules: [
    ...autonomousPolicy().rules, { class: 'standard', id: 'inventory', ...rule },
  ] });
  await policy({ do: 'blocked' });
  await deniedLookup(read, 'policy_blocked');
  const blocked = await call({ source_id, cursor });
  assert.equal(errorCode(blocked), 'policy_blocked');
  assert.equal(blocked.result.structuredContent, undefined);
  await policy({ do: 'approval', approver: ['sponsor'], wait: 'PT1H' });
  const ownerRead = { token: await accessToken(client, { scope: 'lamp:read' }) };
  const held = await client.tool(list, { source_id, cursor }, ownerRead);
  assert.equal(held.decision.disposition, 'approval');
  assert.ok(!JSON.stringify(held.body).includes('private-last'));
  const resume = { ...ownerRead, requestState: held.result.requestState };
  assert.equal((await client.decideApproval(held)).body.approval.state, 'executed');
  assert.deepEqual(content(await client.tool(list, { source_id, cursor }, resume)), content(second));
  assert.equal(errorCode(await client.tool(list, { source_id: other.id, cursor }, resume)), 'invalid_arguments');

  await client.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [client.consent] } });
  await deniedLookup(ownerRead, 401);
  assert.equal((await client.tool(list, { source_id, cursor }, resume)).status, 401);
  assert.deepEqual(content(await call({ source_id, cursor })), content(second));
  await j.json(operatorPath + '/revoke-access', 'POST', {}, 204);
  assert.equal((await client.mcp('tools/list', {}, read)).status, 401);
  await deniedLookup(read, 401);
  const lost = await call({ source_id, cursor });
  assert.equal(lost.status, 401);
  assert.ok(!JSON.stringify(lost.body).includes('private-last'));
  assert.deepEqual(await native(), before);
  const activeRead = { token: await accessToken(client, { scope: 'lamp:read', consent: randomUUID() }) };
  assert.deepEqual(content(await lookup(activeRead)).mappings, viewerMappings);
  await client.stop();
  await deniedLookup(activeRead, 401);
  const status = await j.publicText('/api/public/status');
  assert.ok(!status.includes(source_id) && !status.includes('private-first') && !status.includes(signingSecret));
  assert.equal(outbound, requests);
  await assertNoNewNotificationWork(j, notifications, 'private mapping inventory');
  t.diagnostic('INTAKE-008 — Viewer pages matched native GET. Writes, foreign cursors and revoked access refused. No credentials disclosed or notification work created.');
}
