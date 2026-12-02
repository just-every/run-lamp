import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { importedRecordInventory, moveInDoor } from '../helpers/import-notifications.mjs';
import { openStatusJourney } from './helpers/status-journey.mjs';

function fixture(family) {
  const directory = new URL(`../fixtures/betterstack/${family}/`, import.meta.url);
  return readdirSync(directory)
    .filter(name => name.endsWith('.json') && !name.startsWith('team-members'))
    .sort()
    .map(name => ({ name, text: readFileSync(new URL(name, directory), 'utf8') }));
}

const response = (files, name) => JSON.parse(files.find(file => file.name === name).text);

function change(files, name, edit) {
  const envelope = response(files, name);
  edit(envelope);
  return files.map(file => file.name === name ? { name, text: JSON.stringify(envelope) } : file);
}

test('Better Stack preview validates and accounts for saved evidence', { timeout: 120_000 }, async t => {
  const files = fixture('cw2');
  const pageId = response(files, 'status-page.json').data.id;
  const runtime = await openStatusJourney();
  const moveIn = moveInDoor((path, json, headers) => runtime.api(path, json === undefined
    ? { headers } : { method: 'POST', headers, body: JSON.stringify(json) }));
  const before = await importedRecordInventory(runtime);
  try {
    const preview = async (saved, id = pageId) => moveIn.preview({
      source: 'betterstack', files: saved, pageId: id, publicAccessAcknowledged: true,
    });

    await t.test('a duplicated subscriber does not satisfy the declared total', async () => {
      const result = await preview(change(files, 'subscribers-3.json', envelope => {
        envelope.data[0] = response(files, 'subscribers.json').data[0];
      }));
      assert.equal(result.status, 400, 'the omitted subscriber is hidden behind a repeated row');
      assert.match(result.body.error, /subscribers-3\.json.*duplicat/iu);
    });

    await t.test('a repeated update inside the paginated list cannot hide behind the report detail', async () => {
      const result = await preview(change(files, 'status-updates-74210500.json', envelope => {
        envelope.data[1] = envelope.data[0];
      }));
      assert.equal(result.status, 400, 'detail overlap must not excuse a duplicate within a list');
      assert.match(result.body.error, /status-updates-74210500\.json.*duplicat/iu);
    });

    await t.test('a linked update missing from the report detail is detected', async () => {
      const result = await preview(change(files, 'status-report-74210501.json', envelope => {
        const related = envelope.data.relationships.status_updates.data;
        related.push({ id: 'unavailable-update', type: 'status_update' });
      }));
      assert.equal(result.status, 400, 'every update relationship declared by either response is checked');
      assert.match(result.body.error, /74210501.*missing related status updates/iu);
    });

    await t.test('an included update from a report outside the selected page cannot disappear silently', async () => {
      const result = await preview(change(files, 'status-reports.json', envelope => {
        const foreign = response(files, 'status-report-74210500.json').included[0];
        foreign.attributes.status_report_id = 'foreign-report';
        envelope.included = [foreign];
      }));
      assert.equal(result.status, 400, 'the foreign update is present in the supplied record count');
      assert.match(result.body.error, /status-reports\.json.*outside the selected report list/iu);
    });

    await t.test('the saved page must match an explicitly selected page ID', async () => {
      const result = await preview(files, 'different-page');
      assert.equal(result.status, 400, 'the source page differs from the requested one');
      assert.match(result.body.error, /status-page\.json.*selected Better Stack page/iu);
    });

    await t.test('an unrecognized subscriber channel is counted without returning its value', async () => {
      const unknown = 'private-contact@example.test';
      const result = await preview(change(files, 'subscribers.json', envelope => {
        envelope.data[0].attributes.channel = unknown;
      }));
      assert.equal(result.status, 200, result.body.error);
      const { subscriberChannels } = result.body.report;
      assert.ok(!JSON.stringify(subscriberChannels).includes(unknown), 'raw source fields do not belong in a channel count');
      assert.deepEqual(subscriberChannels.find(channel => channel.channel === 'Unsupported channel'), {
        channel: 'Unsupported channel', read: 1, carried: 0, notCarried: 1,
      });
    });

    assert.deepEqual(await importedRecordInventory(runtime), before);
  } finally { await runtime.close(); }
});

test('Better Stack catch-up accounts for a source timeline refused after a local edit', { timeout: 120_000 }, async () => {
  const files = fixture('small');
  const pageId = response(files, 'status-page.json').data.id;
  const sourceReport = response(files, 'status-reports.json').data[0];
  const updateFilename = `status-updates-${sourceReport.id}.json`;
  const firstUpdate = response(files, updateFilename).data[0];
  const runtime = await openStatusJourney();
  const moveIn = moveInDoor((path, json, headers) => runtime.api(path, json === undefined
    ? { headers } : { method: 'POST', headers, body: JSON.stringify(json) }));
  try {
    const preview = saved => moveIn.preview({
      source: 'betterstack', files: saved, pageId, publicAccessAcknowledged: true,
    });
    const initial = await preview(files);
    assert.equal(initial.status, 200, initial.body.error);
    const imported = await moveIn.apply(initial.body);
    assert.equal(imported.status, 200, imported.body.error);
    const { incidents } = await runtime.json('/api/app/incidents');
    const { id: incidentId } = incidents.find(incident => incident.title === sourceReport.attributes.title);
    const existing = (await runtime.read(incidentId)).updates.find(update => update.customerImpact === firstUpdate.attributes.message);
    const localWording = 'This update was clarified locally.';
    const edit = await runtime.api(`/api/app/incidents/${incidentId}/updates/${existing.id}`, {
      method: 'PATCH',
      headers: { 'If-Match': `"${existing.updatedAt}"` },
      body: JSON.stringify({ customerImpact: localWording }),
    });
    assert.equal(edit.status, 200, edit.body.error);

    const revisedWording = 'Better Stack has a different version of the published update.';
    const reviewed = await preview(change(files, updateFilename, envelope => {
      envelope.data[0].attributes.message = revisedWording;
    }));
    assert.equal(reviewed.status, 200, reviewed.body.error);
    assert.ok(reviewed.body.differences.conflicts.some(key => key.includes(sourceReport.id)));
    const { counts, items } = reviewed.body.report;
    assert.equal(items.find(item => item.kind === 'incident' && item.sourceId === sourceReport.id).outcome, 'rejected');
    assert.equal(items.find(item => item.kind === 'incident-update' && item.sourceId === `${sourceReport.id}:${firstUpdate.id}`).outcome, 'rejected');
    assert.equal(counts.incident.rejected, 1);
    assert.equal(counts['incident-update'].rejected, sourceReport.relationships.status_updates.data.length);

    const completed = await moveIn.apply(reviewed.body);
    assert.equal(completed.status, 200, completed.body.error);
    assert.deepEqual(completed.body.report.counts, counts);
    const after = await runtime.read(incidentId);
    assert.equal(after.updates.find(update => update.id === existing.id).customerImpact, localWording);
    assert.ok(!after.updates.some(update => update.customerImpact === revisedWording));
  } finally { await runtime.close(); }
});
