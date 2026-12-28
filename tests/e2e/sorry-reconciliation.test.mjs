import { inactiveSorryFlow, inactiveBusinessFlow } from './helpers/sorry-inactive-flow.mjs';
import { activeSorryFlow } from './helpers/sorry-active-flow.mjs';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openStatusJourney, eventually } from './helpers/status-journey.mjs';
import { moveInDoor } from '../helpers/import-notifications.mjs';

const files = family => readdirSync(`tests/fixtures/sorry/${family}`).map(name => ({ name, text: readFileSync(`tests/fixtures/sorry/${family}/${name}`, 'utf8') }));
const row = (id, name, parent) => ({ id, name, state: 'operational', parent_id: parent ?? null, position: id, created_at: '2025-04-02T10:00:00.000Z', updated_at: '2025-04-02T10:00:00.000Z' });
// Two parents with six children each and two standalone rows: 16 source rows.
const customerServices = [row(10, 'Customer services'), row(11, 'Billing API', 10), ...[21, 22, 23, 24, 25].map(id => row(id, 'Customer part ' + id, 10))];
const platform = [row(20, 'Platform'), ...[26, 27, 28, 29, 30, 31].map(id => row(id, 'Platform part ' + id, 20))];
const website = row(40, 'Website'), mobile = row(41, 'Mobile app');
const rows = [...customerServices, ...platform, website, mobile];
const withComponents = (components, extra = []) => [...files('public').filter(file => file.name !== 'sorry-components.json'),
  { name: 'sorry-components.json', text: JSON.stringify({ components: [...components, ...extra], meta: { count: components.length + extra.length, total_count: components.length + extra.length } }) }];

test('MOVE-001 Move in explains how Sorry component rows arrive as components and groups', { timeout: 300_000 }, async t => {
  const runtime = await openStatusJourney({});
  try {
    const owner = async (path, body, method = body === undefined ? 'GET' : 'POST', headers) => {
      const response = await runtime.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers });
      return { status: response.status, body: response.status === 204 ? null : await response.json() };
    };
    const moveIn = moveInDoor((path, body, headers) => owner(path, body, undefined, headers));
    const source = { source: 'sorry', pageId: 'synthpage01', publicAccessAcknowledged: true };
    const standalone = report => report.items.filter(item => item.kind === 'component' && ['40', '41'].includes(item.sourceId));
    const reviewed = await moveIn.preview({ ...source, files: withComponents(rows) });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
    const { report, counts, diagnostics } = reviewed.body, reconciliation = report.reconciliation;
    assert.deepEqual(standalone(report).map(({ name, outcome }) => [name, outcome]), [['Website', 'imported'], ['Mobile app', 'imported']],
      'standalone components keep their source positions');
    assert.equal(reconciliation.statement, "16 source component rows -> 14 components + 2 groups (a parent row is shown once, as its children's group)");
    assert.deepEqual([reconciliation.sourceRows, reconciliation.components, reconciliation.groups], [16, 14, 2]);
    assert.deepEqual(reconciliation.groupRows.map(row => row.name).sort(), ['Customer services', 'Platform']);
    assert.equal(reconciliation.sourceRows, report.counts.component.read + report.counts.group.read, 'the reconciliation agrees with the machine-readable counts');
    assert.equal(counts.byKind.component + counts.byKind.group, 16);
    assert.match(reconciliation.effects.statement, new RegExp(`^${counts.effects} effects: 14 components, 2 groups`));
    assert.match(reconciliation.effects.statement, /2 effects lower than importing each parent twice/);
    assert.equal(reconciliation.effects.total, counts.effects, 'the explained effect total is the plan effect total');
    assert.deepEqual([counts.unmapped, diagnostics.filter(item => item.code === 'UNMAPPED')], [0, []], 'a parent row shown as its children\'s group is not an unmapped warning');
    t.diagnostic(`PROBE: ${reconciliation.statement}; unmapped warnings ${counts.unmapped}`);

    const applied = await moveIn.apply(reviewed.body);
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    assert.equal(applied.body.job.state, 'completed');
    assert.deepEqual(applied.body.report.reconciliation, reconciliation, 'the receipt of the apply carries the dry run\'s reconciliation');
    const evidence = await owner(`/api/app/statuspage-import/jobs/${applied.body.job.id}/verification`);
    assert.equal(evidence.status, 200);
    assert.deepEqual(evidence.body.rowReconciliation, reconciliation, 'the verification evidence carries it too');
    assert.equal(evidence.body.counts.unmapped, 0);
    assert.equal(evidence.body.nativeCounts.component + evidence.body.nativeCounts.group, 16, 'the native rows add back up to the source rows');
    assert.equal(evidence.body.unexplainedDifferences, 0);
    assert.equal((await moveIn.undo(applied.body.door)).status, 200);

    // Website precedes the Platform heading; Mobile app precedes its first member.
    const [platformHeading, ...platformMembers] = platform;
    const interleaved = [...customerServices, website, platformHeading, mobile, ...platformMembers]
      .map((row, position) => ({ ...row, position }));
    const reorder = await moveIn.preview({ ...source, files: withComponents(interleaved) });
    assert.equal(reorder.status, 200, JSON.stringify(reorder.body));
    const changes = standalone(reorder.body.report);
    assert.deepEqual(changes.map(({ name, outcome }) => [name, outcome]), [['Website', 'imported'], ['Mobile app', 'imported']]);
    assert.deepEqual([reorder.body.report.counts.component.imported, reorder.body.report.counts.component.changed], [14, 0]);
    const positions = reorder.body.report.fieldLedger.filter(field => field.target === 'components.page_order' && ['40', '41'].includes(field.sourceId));
    assert.deepEqual(positions.map(({ sourceId, outcome }) => [sourceId, outcome]), [['40', 'changed'], ['41', 'changed']]);
    const reordered = await moveIn.apply(reorder.body);
    assert.equal(reordered.status, 200, JSON.stringify(reordered.body));
    assert.equal(reordered.body.job.state, 'completed');
    assert.deepEqual(standalone(reordered.body.report), changes, 'the job retains the dry-run explanation');

    const markers = ['Customer services', 'Billing API', 'Website', 'Platform', 'Platform part 26', 'Mobile app'];
    const publicPage = await runtime.visible('/', 'Mobile app');
    const offsets = markers.map(name => publicPage.indexOf('>' + name + '<'));
    assert.ok(offsets.every((offset, index) => offset >= 0 && (index === 0 || offset > offsets[index - 1])),
      'the public page retains the source’s group and standalone order: ' + JSON.stringify(offsets));
    assert.ok(!publicPage.includes('Other services'), 'the imported standalone rows have no generated heading');
    t.diagnostic('PROBE public order: ' + markers.join(' -> '));
    assert.equal((await moveIn.undo(reordered.body.door)).status, 200);

    // An omitted position uses the response order. Explicit positions still
    // win for all other rows, even when the response lists them in reverse.
    const beforeFirstGroup = await moveIn.preview({ ...source, files: withComponents([
      { ...website, position: undefined },
      ...[...customerServices, ...platform, mobile].reverse(),
    ]) });
    assert.equal(beforeFirstGroup.status, 200, JSON.stringify(beforeFirstGroup.body));
    const edge = standalone(beforeFirstGroup.body.report);
    assert.deepEqual(edge.map(({ name, outcome }) => [name, outcome]), [['Website', 'imported'], ['Mobile app', 'imported']]);

    // Source defects are reviewed through the same ordinary Move in door.
    const capture = (patch, updatePatch = updates => updates) => withComponents(rows).map(file => {
      if (!['sorry-notices.json', 'sorry-notice-100.json'].includes(file.name)) return file;
      const data = JSON.parse(file.text);
      if (data.notices) data.notices = data.notices.map(notice => notice.id === 100 ? { ...notice, ...patch } : notice);
      else data.notice = { ...data.notice, ...patch, updates: updatePatch(data.notice.updates) };
      return { ...file, text: JSON.stringify(data) };
    });
    for (const [selection, expected] of [
      [[10, 11], ['Billing API']],
      [[10], rows.filter(row => row.parent_id === 10).map(row => row.name)],
      [[10, 11, 20, 26, 40], ['Billing API', 'Platform part 26', 'Website']],
    ]) {
      const began_at = '2025-04-02T10:00:00.000Z', ended_at = '2025-04-02T09:00:00.000Z';
      const closed = '2025-04-02T10:45:00.000Z';
      const bundle = capture({ components: selection.map(id => ({ id })), began_at, ended_at }, updates => [
        ...updates,
        { id: 1002, state: 'resolved', content: 'Recovery remains confirmed.', created_at: closed, updated_at: closed },
      ]);
      const plan = await moveIn.preview({ ...source, files: bundle });
      assert.equal(plan.status, 200, JSON.stringify(plan.body));
      const change = plan.body.report.items.find(item => item.sourceId === '100' && item.kind === 'incident');
      assert.equal(change.outcome, 'changed');
      assert.ok(change.reason.includes(ended_at) && change.reason.includes(began_at) && change.reason.includes(closed), 'review discloses the original invalid end and the source-supported replacement');
      const result = await moveIn.apply(plan.body);
      assert.equal(result.status, 200, JSON.stringify(result.body));
      const incidents = (await owner('/api/app/incidents')).body.incidents;
      const incident = incidents.find(item => item.title === 'Delayed invoice processing');
      const detail = (await owner(`/api/app/incidents/${incident.id}`)).body.incident;
      assert.deepEqual(detail.components.map(item => item.componentName).sort(), [...expected].sort());
      assert.equal(Date.parse(detail.openedAt), Date.parse(began_at));
      assert.equal(Date.parse(detail.resolvedAt), Date.parse(closed));
      assert.deepEqual(detail.updates.map(item => Date.parse(item.publishedAt)).sort(), [began_at, '2025-04-02T10:30:00.000Z', closed].map(Date.parse).sort(), 'every authored update keeps its source instant');
      const publicIncident = await eventually(async () => {
        const response = await runtime.raw(runtime.publicOrigin + '/api/public/v1/incidents');
        return response.status === 200 ? (await response.json()).data.find(item => item.id === incident.id) : null;
      }, value => value?.title === incident.title, 'normalized incident reaches the public API');
      assert.deepEqual(publicIncident.components.sort(), [...expected].sort(), 'public affected set excludes unlisted siblings');
      assert.equal(Date.parse(publicIncident.openedAt), Date.parse(began_at));
      assert.equal(Date.parse(publicIncident.resolvedAt), Date.parse(closed));
      assert.deepEqual(publicIncident.updates.map(item => Date.parse(item.publishedAt)).sort(), detail.updates.map(item => Date.parse(item.publishedAt)).sort(), 'public updates retain every source publication time');
      assert.equal((await moveIn.undo(result.body.door)).status, 200);
    }
    for (const updatePatch of [updates => updates.slice(0, 1), updates => updates.map(update => ({ ...update, created_at: '2025-04-02T09:00:00.000Z' }))]) {
      const refused = await moveIn.preview({ ...source, files: capture({ ended_at: '2025-04-02T09:00:00.000Z' }, updatePatch) });
      assert.equal(refused.status, 200, JSON.stringify(refused.body));
      const rejection = refused.body.report.items.find(item => item.sourceId === '100' && item.kind === 'incident');
      assert.equal(rejection.outcome, 'rejected', 'no usable authored resolution must remain refused');
      assert.match(rejection.reason, /end precedes its start/);
    }

    t.diagnostic('PROBE: mixed parent/child selection affects only listed children; parent alone includes its group; malformed end uses latest authored resolution and discloses it; absent or pre-start resolution still refuses');

    // A grandchild still needs an explicit warning about the flattened hierarchy.
    const nested = await moveIn.preview({ ...source, files: withComponents(rows, [row(90, 'Billing detail', 11)]) });
    assert.equal(nested.status, 200, JSON.stringify(nested.body));
    const warnings = nested.body.diagnostics.filter(item => item.code === 'UNMAPPED');
    assert.deepEqual(warnings.map(item => [item.kind, item.sourceId]), [['group', '11']]);
    assert.match(warnings[0].message, /Nested Sorry component grouping/);
    assert.equal(nested.body.counts.unmapped, 1);
    assert.equal(nested.body.report.reconciliation.statement, "17 source component rows -> 14 components + 3 groups (a parent row is shown once, as its children's group)");
    t.diagnostic('PROBE: the nested group still warns about flattening');
  } finally { await runtime.close(); }
});

test('MOVE-013 — a reviewed Sorry import keeps opt-outs, resolves duplicates and detects scope drift on reread', { timeout: 300_000 }, async () => {
  await inactiveSorryFlow();
  await inactiveBusinessFlow();
  await activeSorryFlow();
  const runtime = await openStatusJourney();
  try {
    const move = moveInDoor((path, body, headers) => runtime.api(path, body === undefined
      ? { headers } : { method: 'POST', body: JSON.stringify(body), headers }));
    const capture = files('authenticated');
    const subscribers = capture.find(file => file.name === 'sorry-subscribers.json');
    const email = (id, name, component_ids = [10]) => ({ id, email: name + '@example.invalid', notify_by_email: true, component_ids });
    const response = [
      email(1, 'billing'), email(2, 'BILLING', [11]), email(3, 'all', []),
      email(4, 'optout'), { ...email(5, 'OPTOUT'), unsubscribed: true },
      email(6, 'ambiguous'), email(7, 'ambiguous', []),
    ];
    subscribers.text = JSON.stringify({ count: response.length, response });
    const input = { source: 'sorry', pageId: 'synthpage01', publicAccessAcknowledged: true, files: capture };
    const preview = await move.preview(input);
    assert.equal(preview.status, 200, preview.text);
    const summary = preview.body.report.subscriberReconciliation;
    assert.deepEqual([summary.source, summary.mapped, summary.duplicate, summary.suppressed, summary.unresolved], [7, 2, 1, 2, 2]);
    assert.deepEqual(summary.scope, { all: 1, selected: 1, selections: [{ componentIds: '11', count: 1 }] });
    assert.doesNotMatch(JSON.stringify(summary), /@|billing|ambiguous/i);
    const applied = await move.apply(preview.body);
    assert.equal(applied.status, 200, applied.text);
    const read = async () => (await move.read(applied.body.job.id)).body.report.subscriberReconciliation;
    assert.deepEqual(await read(), { ...summary, basis: 'native' });
    const active = await runtime.db.prepare("SELECT destination FROM subscribers WHERE state='active' ORDER BY destination").all();
    assert.deepEqual(active.results.map(row => row.destination), ['all@example.invalid', 'billing@example.invalid']);
    await runtime.db.prepare("UPDATE subscribers SET selection_mode='all' WHERE destination='billing@example.invalid'").run();
    await runtime.db.prepare("UPDATE subscribers SET state='deactivated', deactivation_reason='unsubscribed' WHERE destination='all@example.invalid'").run();
    const changed = await read();
    assert.deepEqual([changed.source, changed.mapped, changed.suppressed, changed.unresolved], [7, 0, 3, 3]);
    assert.ok(changed.reasons.some(row => row.code === 'scope'));
    assert.ok(changed.reasons.some(row => row.code === 'optedOut'));
    const repeated = await move.preview(input);
    assert.deepEqual(repeated.body.report.subscriberReconciliation, changed);
    assert.equal((await move.apply(repeated.body)).body.job.id, applied.body.job.id);
    assert.deepEqual(await read(), changed);
  } finally { await runtime.close(); }
});
