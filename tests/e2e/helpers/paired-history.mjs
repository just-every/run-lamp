import assert from 'node:assert/strict';
import { accessToken, autonomousPolicy } from '../../../modules/agent-door/conformance/crypto.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { componentWindow } from './paired-window.mjs';

export async function comparePublishedHistory(j, client, other, foreignAccess, monitorLookup) {
  const read = { token: await accessToken(client, { scope: 'lamp:read' }) };
  const history = 'lamp.incidents.list';
  const { group } = await j.json('/api/app/component-groups', 'POST', { name: 'Store services', displayOrder: 0 }, 201);
  const api = await j.component('Basket API', { groupId: group.id });
  const catalogue = (await client.tool('lamp.components.list', {}, read)).result.structuredContent;
  assert.deepEqual(catalogue.groups, [{ id: group.id, name: group.name, display_order: group.displayOrder }]);
  const grouped = catalogue.components.find(row => row.id === api.id);
  assert.deepEqual([grouped.group_id, grouped.group_name], [group.id, group.name]);
  const loose = catalogue.components.find(row => row.name === 'Orchard Web');
  assert.deepEqual([loose.group_id, loose.group_name], [null, null]);

  const closed = await j.incident('Basket requests delayed', [api]);
  const active = await j.incident('Website images delayed', [loose]);
  const unpublished = await j.incident('Private investigation', [api]);
  await j.save(unpublished.id, { customerImpact: 'Private initial draft' });
  const publish = async (id, body, patch = {}) => {
    await j.save(id, { customerImpact: body, affectedAudience: 'Store visitors', whatStillWorks: 'The help centre is available.', details: '', ...patch });
    return (await j.publish(id)).update;
  };
  const first = await publish(closed.id, 'Basket requests are slow.');
  const last = await publish(closed.id, 'Baskets are working again.', { lifecycle: 'Resolved', nextUpdateAt: null });
  const current = await publish(active.id, 'Some images are loading slowly.');
  await j.save(active.id, { customerImpact: 'Private next update' });
  await j.json(`/api/app/incidents/${active.id}/internal-notes`, 'POST', { body: 'Private internal note' }, 201);

  const rows = [];
  let cursor;
  do {
    const page = await client.tool(history, { limit: 1, ...(cursor ? { cursor } : {}) }, read);
    assert.equal(page.result?.isError, false, errorCode(page));
    assert.doesNotMatch(JSON.stringify(page.result), /Private|authorOperatorId|author_operator_id|@example\.test/);
    const { incidents, next_cursor } = page.result.structuredContent;
    assert.equal(incidents.length, 1);
    const [incident] = incidents;
    assert.equal(incident.updates.length, 1);
    rows.push(incident);
    assert.ok(rows.length <= 3, 'cursor advances through all published updates');
    cursor = next_cursor;
  } while (cursor !== null);
  assert.deepEqual(rows.map(row => [row.id, row.updates[0].id, row.updates[0].body, row.updates[0].published_at]),
    [first, last, current].map(update => [update.incidentId, update.id, update.customerImpact, update.publishedAt]));
  assert.deepEqual(rows[0].components, [{ id: api.id, name: api.name }]);
  assert.equal(rows[0].resolved_at, last.publishedAt);
  assert.equal(rows[2].resolved_at, null);
  const complete = (await client.tool(history, {}, read)).result.structuredContent;
  assert.deepEqual(complete.incidents.map(row => row.updates.length), [2, 1]);
  assert.equal(complete.next_cursor, null);
  assert.deepEqual((await other.tool(history, {}, foreignAccess)).result.structuredContent, { incidents: [], next_cursor: null });
  const inspect = 'lamp.incidents.inspect';
  const reach = 'lamp.incidents.reach';
  const published = { id: closed.id, update_id: first.id };
  for (const answer of [
    await other.tool(inspect, { id: closed.id }, foreignAccess),
    await client.tool(inspect, { id: unpublished.id }, read),
    await other.tool(reach, published, foreignAccess),
    await client.tool(reach, { ...published, id: active.id }, read),
    await client.tool(reach, { ...published, id: unpublished.id }, read),
  ]) {
    assert.equal(errorCode(answer), 'incident_not_found');
    assert.equal(answer.result?.structuredContent, undefined);
  }
  const pages = await componentWindow(j, client, read, api, loose, publish);
  const denied = async ([tool, args], access, expected) => {
    const answer = await client.tool(tool, args, access);
    assert.equal(answer.result?.structuredContent, undefined);
    assert.doesNotMatch(JSON.stringify(answer.body), /Basket|Orchard|Private|orchard-checkout/);
    if (typeof expected === 'number') assert.equal(answer.status, expected);
    else if (expected) assert.equal(errorCode(answer), expected);
    else assert.ok(answer.status >= 400 || answer.result?.isError || answer.message?.error);
  };
  const noRead = { token: await accessToken(client, { scope: 'lamp:draft' }) };
  const tools = [['lamp.components.list', {}], [history, {}], [inspect, { id: closed.id }], [reach, published], monitorLookup, ...pages];
  for (const tool of tools) {
    await denied(tool, foreignAccess, 401);
    await denied(tool, noRead, 403);
  }
  client.seq = client.revision = 1;
  const blocked = autonomousPolicy();
  blocked.rules.push({ id: 'hold-reads', class: 'standard', do: 'blocked' });
  await client.adopt(blocked);
  for (const tool of tools) await denied(tool, read, 'policy_blocked');
  await client.adopt(autonomousPolicy(), { paused: true });
  for (const tool of tools) await denied(tool, read, 'agents_paused');
  await client.adopt(autonomousPolicy());
  await client.stop();
  for (const tool of tools) await denied(tool, read);
}
