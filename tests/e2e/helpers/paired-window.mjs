import assert from 'node:assert/strict';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { importedRecordInventory, notificationActivity } from '../../helpers/import-notifications.mjs';

export async function componentWindow(j, client, read, checkout, unrelated, publish) {
  const incidents = 'lamp.incidents.list', maintenance = 'lamp.maintenance.list';
  const offered = (await client.mcp('tools/list', {}, read)).result.tools;
  for (const name of [incidents, maintenance]) {
    const tool = offered.find(candidate => candidate.name === name);
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.deepEqual(tool.inputSchema.properties.window.required.sort(), ['component_id', 'from', 'to']);
  }
  const hidden = await j.component('Private settlement service', { internal: true });
  const lookup = async (tool, args) => {
    const answer = await client.tool(tool, args, read);
    assert.equal(answer.result?.isError, false, errorCode(answer));
    assert.doesNotMatch(JSON.stringify(answer.result), /Private|Staff only|Unrelated|operator_id|@example\.test/);
    assert.ok(!JSON.stringify(answer.result).includes(hidden.id));
    return answer.result.structuredContent;
  };
  const iso = ms => new Date(ms).toISOString();
  const start = Date.now();
  const work = async (title, component, pagePaths = ['public']) => (await j.json('/api/app/maintenance', 'POST', {
    title, componentIds: [component.id], pagePaths, affectedAudience: 'Store visitors', customerImpact: 'Cards may take longer.',
    startsAt: iso(start - 60_000), endsAt: iso(start + 3600_000), autoStart: false, autoComplete: false,
  }, 201)).maintenance;
  const scheduled = await work('Checkout upgrade', checkout);
  const quiet = await work('Quiet scheduled maintenance', checkout);
  await work('Unrelated upgrade', unrelated);
  const delay = await j.incident('Checkout delay', [checkout, hidden]);
  await publish(delay.id, 'Earlier wording before the latest notice.');
  const before = await publish(delay.id, 'Card checks are delayed.');
  const ongoing = await j.incident('Cart refresh delayed', [checkout]);
  const carried = await publish(ongoing.id, 'Refresh can take a minute.');
  await j.save(ongoing.id, { customerImpact: 'Private scheduled progress' });
  await j.json(`/api/app/incidents/${ongoing.id}/draft/schedule`, 'POST', { publishAt: iso(start + 1800_000), channels: [] }, 202);

  const during = await publish(delay.id, 'A fix is being monitored.', { lifecycle: 'Monitoring' });
  await j.json(`/api/app/maintenance/${scheduled.id}/start`, 'POST', {});
  await j.json('/api/app/status-pages', 'POST', {
    path: 'staff', kind: 'staff', pageName: 'Operators', tagline: 'Internal', accentColor: '#75499b',
    timezone: 'UTC', componentIds: [checkout.id], footerCreditEnabled: true,
  }, 201);
  await work('Staff only upgrade', checkout, ['staff']);
  const staff = await j.incident('Staff only incident', [checkout]);
  await j.save(staff.id, { customerImpact: 'Staff only details' });
  await j.publish(staff.id, { pagePaths: ['staff'] });
  const resolved = await publish(delay.id, 'Checkout recovered.', { lifecycle: 'Resolved', nextUpdateAt: null });
  await j.json(`/api/app/maintenance/${scheduled.id}/complete`, 'POST', {});
  const window = { component_id: checkout.id, from: during.publishedAt, to: resolved.publishedAt };
  const inventory = async () => [await importedRecordInventory(j), await notificationActivity(j)];
  const prior = await inventory();
  const legacy = (await client.tool(maintenance, {}, read)).result.structuredContent;
  assert.ok(legacy.maintenance.find(row => row.id === scheduled.id).revision);
  const continuations = [];
  for (const [tool, key] of [[incidents, 'incidents'], [maintenance, 'maintenance']]) {
    const first = await lookup(tool, { window, limit: 1 });
    assert.equal(first[key].length, 1, tool);
    assert.deepEqual(first.coverage.window, window);
    assert.equal(first.coverage.current_component_state, 'Major outage');
    assert.match(first.coverage.history_limit, /Earlier wording/);
    const args = { window, limit: 1, cursor: first.next_cursor };
    assert.ok(args.cursor);
    continuations.push([tool, args]);
    const second = await lookup(tool, args);
    assert.equal(second[key].length, 1);
    assert.ok(second.next_cursor);
    const third = await lookup(tool, { ...args, cursor: second.next_cursor });
    assert.equal(third[key].length, 1);
    assert.equal(third.next_cursor, null);
    if (tool === incidents) {
      const rows = [first, second, third].map(page => page.incidents[0]);
      assert.deepEqual(rows.map(row => row.id), [delay.id, delay.id, ongoing.id]);
      assert.deepEqual(rows.flatMap(row => row.updates.map(u => [u.id, u.body, u.published_at, u.timing])), [
        [before.id, before.customerImpact, before.publishedAt, 'before_window'],
        [during.id, during.customerImpact, during.publishedAt, 'in_window'],
        [carried.id, carried.customerImpact, carried.publishedAt, 'before_window'],
      ]);
      assert.deepEqual([rows[1].updates[0].lifecycle, rows[1].lifecycle, rows[1].resolved_at], ['Monitoring', 'Resolved', window.to]);
      assert.equal(rows[1].updates[0].public_url, `${j.publicOrigin}/incidents/${delay.reference}#update-${during.id}`);
      await j.visible(`/incidents/${delay.reference}`, during.customerImpact);
      const later = await lookup(tool, { window: { ...window, from: window.to, to: iso(start + 3600_000) } });
      assert.deepEqual(later.incidents.flatMap(row => row.updates.map(u => [u.id, u.timing])), [
        [during.id, 'before_window'], [resolved.id, 'in_window'], [carried.id, 'before_window'],
      ], 'resolution moves to the next interval and the scheduled draft stays private');
    } else {
      const [context] = third.maintenance;
      assert.deepEqual([context.id, context.notice.timing, context.schedule_overlaps], [quiet.id, 'before_window', true]);
      const [a, b] = [first.maintenance[0], second.maintenance[0]];
      assert.deepEqual([a.id, b.id, a.schedule_overlaps, b.current_state], [scheduled.id, scheduled.id, true, 'Completed']);
      assert.deepEqual([a.notice.kind, a.notice.timing, b.notice.kind, b.notice.timing], ['scheduled', 'before_window', 'started', 'in_window']);
      assert.match(b.notice.body, /Cards may take longer/);
      assert.equal(b.public_url, `${j.publicOrigin}/maintenance/${scheduled.reference}`);
      await j.visible(`/maintenance/${scheduled.reference}`, 'Cards may take longer.');
    }
    const empty = await lookup(tool, { window: { ...window, from: iso(start - 86400_000), to: iso(start - 7200_000) } });
    assert.deepEqual([empty[key], empty.next_cursor], [[], null]);
    for (const invalid of [
      { window: { ...window, to: window.from } }, { window: { ...window, from: '2026-01-01T00:00:00+02:00' } },
      { window: { ...window, from: iso(start - 32 * 86400_000) } }, { window, limit: 51 },
      { cursor: args.cursor }, { ...args, window: { ...window, component_id: unrelated.id } },
    ]) assert.equal(errorCode(await client.tool(tool, invalid, read)), 'invalid_arguments');
  }
  assert.deepEqual(await inventory(), prior, 'history reads leave native records and notification work untouched');
  // A later entry can carry an earlier public timeline date.
  const past = { ...window, from: iso(start - 48 * 3600_000), to: iso(start - 47 * 3600_000) };
  const archived = await j.incident('Earlier card delays', [checkout], { openedAt: past.from });
  await j.save(archived.id, { customerImpact: 'Card checks were slow.', details: '' });
  const original = (await j.publish(archived.id, { publishedAt: past.from })).update;
  await j.save(archived.id, { lifecycle: 'Resolved', nextUpdateAt: null });
  await j.publish(archived.id, { publishedAt: past.to });
  const historical = await lookup(incidents, { window: past });
  assert.equal(historical.incidents.length, 1);
  const [record] = historical.incidents;
  assert.equal(record.resolved_at, past.to);
  assert.equal(record.updates.length, 1);
  const [entry] = record.updates;
  assert.deepEqual([entry.id, entry.timing, entry.published_at, entry.is_retroactive],
    [original.id, 'in_window', past.from, true]);
  assert.ok(entry.recorded_at > past.to && entry.updated_at >= entry.recorded_at);
  const { groupId, name, description, note } = checkout;
  const visibility = internal => j.json(`/api/app/components/${checkout.id}`, 'PUT', { groupId, name, description, note, internal });
  await visibility(true);
  for (const [tool, args] of continuations) {
    const page = await lookup(tool, args);
    assert.equal(page.coverage.current_component_state, null);
    assert.deepEqual([page.incidents ?? page.maintenance, page.next_cursor], [[], null]);
  }
  await visibility(false);
  return continuations;
}
