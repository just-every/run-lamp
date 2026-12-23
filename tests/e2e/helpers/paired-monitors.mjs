import assert from 'node:assert/strict';
import { retainedPublicSnapshot } from './preset-recovery-flow.mjs';
import { eventually } from './status-journey.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { importedRecordInventory, undoNotificationInventory } from '../../helpers/import-notifications.mjs';

export const monitorTool = 'lamp.alerts.uptime_monitors';

async function inventory(j) {
  return {
    setup: (await j.db.prepare('SELECT step, checked_at FROM setup_readiness ORDER BY step').all()).results,
    sources: (await j.db.prepare('SELECT id, updated_at, monitor_mappings_json FROM alert_sources ORDER BY id').all()).results,
    receipts: await j.db.prepare('SELECT count(*) AS n FROM alert_receipts').first('n'),
    revision: await j.db.prepare('SELECT requested_revision FROM public_snapshot_work').first(),
    records: await importedRecordInventory(j),
    notifications: await undoNotificationInventory(j),
  };
}

// The same monitor ID can occur on different sources. Both names below
// point at the wrong component if a reader tries to join on text.
export async function beforeFirstAlert(j, client, read, checkout, firstSourceId) {
  const other = await j.component('probe-42');
  const quiet = await j.component('checkout-monitor');
  await j.json('/api/app/intake/sources', 'POST', {
    name: checkout.name, preset: 'uptimerobot', credentialKind: 'bearer-token', componentId: quiet.id,
  }, 201);
  const conditional = await j.component('Standby', { onlyShowIfDegraded: true });
  const removed = await j.component('Retired service');
  const { source } = await j.json('/api/app/intake/sources', 'POST', {
    name: 'Private source label', preset: 'uptime', credentialKind: 'bearer-token',
    monitorMappings: [
      { monitorId: other.name, componentId: checkout.id },
      { monitorId: checkout.name, componentId: other.id },
      { monitorId: 'checkout-monitor', componentId: checkout.id },
      { monitorId: 'probe-57', componentId: conditional.id },
      { monitorId: 'retired-probe', componentId: removed.id },
    ],
  }, 201);
  await j.json('/api/app/components/' + removed.id, 'DELETE', undefined, 204);
  await j.visible('/', checkout.name);
  const before = await inventory(j);
  assert.equal(before.receipts, 0);
  assert.equal(before.records.incidents.length, 0);
  assert.ok(before.sources.some(row => row.monitor_mappings_json.includes(removed.id)));
  const offered = (await client.mcp('tools/list', {}, read)).result.tools;
  const tool = offered.find(row => row.name === monitorTool);
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ['component_id']);
  assert.ok(!offered.some(row => ['lamp.alerts.connect_uptime', 'lamp.alerts.map_uptime_monitors'].includes(row.name)));

  const window = { component_id: checkout.id, from: '2026-12-18T10:00:00Z', to: '2026-12-18T11:00:00Z' };
  for (const kind of ['incidents', 'maintenance']) {
    const history = await client.tool(`lamp.${kind}.list`, { window }, read);
    assert.deepEqual(history.result.structuredContent[kind], []);
    assert.equal(history.result.structuredContent.coverage.current_component_state, 'Operational');
  }
  const lookup = async component_id => {
    const answer = await client.tool(monitorTool, { component_id }, read);
    assert.equal(answer.result?.isError, false, errorCode(answer));
    assert.equal(answer.result._meta['com.runeditrun/untrusted'], true);
    assert.deepEqual(answer.decision.classes.map(row => row.class), ['standard']);
    const result = answer.result.structuredContent;
    assert.equal(result.component_id, component_id);
    assert.deepEqual(Object.keys(result).sort(), ['component_id', 'evidence_limit', 'mappings']);
    assert.match(result.evidence_limit, /current.*stale.*historical routing.*observation.*impact.*delivery/i);
    assert.doesNotMatch(JSON.stringify(answer.body), /private source|standby|retired|address|credential|secret|token|\/api\/intake|payload|@example/i);
    assert.deepEqual(JSON.parse(answer.result.content[0].text), { _notice: answer.notice, ...result });
    return result.mappings;
  };
  assert.deepEqual(await lookup(checkout.id), [
    { source_id: firstSourceId, monitor_id: 'checkout-monitor' },
    { source_id: source.id, monitor_id: 'checkout-monitor' },
    { source_id: source.id, monitor_id: other.name },
  ]);
  assert.deepEqual(await lookup(other.id), [{ source_id: source.id, monitor_id: checkout.name }]);
  assert.deepEqual(await lookup(quiet.id), []);
  assert.deepEqual(await lookup(conditional.id), [{ source_id: source.id, monitor_id: 'probe-57' }]);
  for (const [component_id, code] of [
    ['00000000000000000000000000', 'component_not_found'], [removed.id, 'component_not_found'],
    [undefined, 'invalid_arguments'], [checkout.name, 'invalid_arguments'],
  ]) {
    const answer = await client.tool(monitorTool, { component_id }, read);
    assert.equal(errorCode(answer), code);
    assert.equal(answer.result?.structuredContent, undefined);
    assert.doesNotMatch(JSON.stringify(answer.body), /standby|retired|checkout-monitor|probe-42|probe-57/i);
    assert.ok(!JSON.stringify(answer.body).includes(source.id));
  }
  assert.deepEqual(await inventory(j), before, 'lookups leave intake, publication and notification work unchanged');
  const { groupId, name, description, note } = other;
  const visibility = internal => j.json('/api/app/components/' + other.id, 'PUT', { groupId, name, description, note, internal });
  const checkResources = async (component, expected) => {
    for (const resource of ['feed.atom', 'feed.rss', 'badge.svg', 'uptime.svg']) {
      const response = await j.publicResponse(`/components/${component.id.toLowerCase()}/${resource}`);
      assert.equal(response.status, expected, resource);
      await response.body?.cancel();
    }
  };
  await j.visible('/', other.name);
  await checkResources(other, 200);
  await visibility(true);
  await eventually(() => j.publicText('/api/public/v1/components'),
    body => body.includes(quiet.id) && !body.includes(other.id), 'updated public component snapshot');
  const snapshot = () => retainedPublicSnapshot({
    worker: j.runtime, publicOrigin: j.publicOrigin,
    sql: async query => (await j.db.prepare(query).all()).results,
  });
  const publicBefore = await snapshot();
  const hiddenBefore = await inventory(j);
  assert.deepEqual(await lookup(conditional.id), [{ source_id: source.id, monitor_id: 'probe-57' }]);
  assert.deepEqual(await lookup(other.id), [{ source_id: source.id, monitor_id: checkout.name }]);
  for (const component of [other, conditional]) {
    await checkResources(component, 404);
    for (const kind of ['incidents', 'maintenance']) {
      const history = await client.tool(`lamp.${kind}.list`, { window: { ...window, component_id: component.id } }, read);
      const result = history.result.structuredContent;
      assert.deepEqual([result[kind], result.next_cursor, result.coverage.current_component_state], [[], null, null]);
      assert.match(result.coverage.history_limit, /Public history unavailable/);
    }
  }
  assert.deepEqual(await snapshot(), publicBefore, 'private reads preserve retained artifacts and public response bytes');
  assert.deepEqual(await inventory(j), hiddenBefore, 'private reads leave publication and notification work unchanged');
  for (const path of ['/', '/history', '/api/public/status', '/api/public/v1/components', '/feed.atom', '/widget.js']) {
    const body = await j.publicText(path);
    for (const value of [other.name, other.id, conditional.name, conditional.id, source.id, 'probe-57']) {
      assert.ok(!body.includes(value), `private data excluded from ${path}`);
    }
  }
  assert.equal(JSON.parse(await j.publicText('/api/public/status')).overall, 'Operational');
  assert.deepEqual(await j.json('/api/app/intake/sources/' + source.id, 'DELETE'), { erased: true });
  assert.deepEqual(await lookup(other.id), [], 'removing the source removes its mappings');
  assert.deepEqual(await lookup(conditional.id), []);
  assert.deepEqual(await lookup(checkout.id), [{ source_id: firstSourceId, monitor_id: 'checkout-monitor' }]);
  await visibility(false);
}
