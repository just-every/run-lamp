import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { accessToken, autonomousPolicy } from '../../../modules/agent-door/conformance/crypto.mjs';
import { APPROVAL, errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { assertNoNewNotificationWork, undoNotificationInventory } from '../../helpers/import-notifications.mjs';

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
  assert.equal(errorCode(await client.tool(list, { source_id }, read)), 'insufficient_scope');
  assert.equal(errorCode(await client.tool(patch, { ...first, source_id: other.id })), 'revision_conflict');
  assert.equal(errorCode(await client.tool(patch, edit(initial.revision, [picks[0], { ...picks[1], component_id: other.id }]))), 'not_found');
  const saved = content(await client.tool(patch, first));
  const cursor = (await page()).next_cursor;
  assert.ok(cursor);
  assert.equal(errorCode(await client.tool(patch, edit(initial.revision, [picks[200]]))), 'revision_conflict');
  assert.equal(errorCode(await client.tool(patch, { ...first, changes: [picks[201]] })), 'idempotency_conflict');
  const second = content(await client.tool(patch, edit(saved.revision, picks.slice(200, 400))));
  assert.equal(errorCode(await client.tool(list, { source_id, cursor })), 'revision_conflict');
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
  const expired = await client.decideApproval(pending);
  assert.equal(expired.status, 409);
  assert.equal(expired.body.code, 'approval_expired');
  assert.equal((await client.tool(patch, removal)).status, 401);
  const active = { token: await accessToken(client, { consent: randomUUID() }) };
  assert.equal(content(await client.tool(list, { source_id }, active)).revision, removed.revision);
  await client.stop();
  assert.equal((await client.tool(patch, edit(removed.revision, [picks[0]]), active)).status, 401);
  await route('probe-0', null);
  assert.deepEqual(JSON.parse(await j.publicText('/api/public/v1/incidents')).data, []);
  assert.equal(JSON.parse(await j.publicText('/api/public/status')).overall, 'Operational');
  await assertNoNewNotificationWork(j, before, 'private Uptime routing');
}
