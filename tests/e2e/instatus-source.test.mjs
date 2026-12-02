import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { load } from '../operator-readiness/runtime.mjs';

const { readInstatusResponses } = await load('src/core/features/statuspage-import/instatus/normalize.ts');
const fixture = new URL('../fixtures/instatus/small/', import.meta.url);
const files = await Promise.all((await readdir(fixture)).map(async name => ({
  name, text: await readFile(new URL(name, fixture), 'utf8'),
})));

function readWith(changes) {
  return readInstatusResponses(files.map(file => {
    const edit = changes[file.name];
    if (!edit) return file;
    const rows = JSON.parse(file.text);
    edit(rows);
    return { ...file, text: JSON.stringify(rows) };
  }), { pageId: 'synthpage01', publicAccessAcknowledged: true });
}

test('Instatus scopes every embedded group and public permalink to the selected project', async t => {
  await t.test('group identity is verified before repeated parents are collapsed', async () => {
    await assert.rejects(readWith({
      'instatus-components.json': components => {
        components[1].group = { ...components[0].group };
        components[0].group.site = { id: 'different-page' };
      },
    }), /different page/iu);
  });
  await t.test('an unrelated public origin cannot claim an alias on the moved page', async () => {
    await assert.rejects(readWith({
      'instatus-summary.json': summary => { summary.activeMaintenances[0].url = 'https://other.instatus.com/maintenance/maintenance-1'; },
    }), /page|domain/iu);
  });
});

test('Instatus honors archival and access evidence in both management views of a record', async t => {
  await t.test('archived source pages cannot publish their history', async () => {
    await assert.rejects(readWith({
      'instatus-pages.json': pages => { pages[0].archivedAt = '2026-01-01T00:00:00Z'; },
    }), /archived/iu);
  });
  await t.test('a restricted incident component and a deleted maintenance component withhold their histories', async () => {
    const read = await readWith({
      'instatus-incidents.json': incidents => { incidents[0].components[0].private = true; },
      'instatus-maintenance-maintenance-1.json': detail => { detail.components[0].deletedAt = '2026-01-01T00:00:00Z'; },
    });
    assert.deepEqual(read.data.incidents.map(row => row.id), ['incident-2']);
    assert.deepEqual(read.data.maintenance, []);
    for (const [kind, sourceId] of [['incident', 'incident-1'], ['maintenance', 'maintenance-1']]) {
      assert.ok(read.accounting.some(row => row.kind === kind && row.sourceId === sourceId && ['skipped', 'rejected'].includes(row.outcome)));
    }
  });
});

test('Instatus isolates a subscriber whose saved response omits approval evidence', async () => {
  const read = await readWith({
    'instatus-subscribers.json': subscribers => {
      const original = subscribers.find(row => row.confirmed && row.approved && row.email && !row.phone && !row.webhook);
      const { approved, ...unverified } = original;
      subscribers.push({ ...unverified, id: 'missing-approval', email: 'unverified@example.test' });
    },
  });
  assert.equal(read.data.subscribers.length, 1);
  assert.ok(read.accounting.some(row => row.sourceId === 'missing-approval' && row.outcome === 'skipped' && /approval/iu.test(row.reason)));
});

test('the Instatus record limit counts each maintenance update once across list and detail responses', async () => {
  const windows = Array.from({ length: 25 }, (_, i) => ({
    id: 'window-' + i,
    name: 'Window ' + i,
    status: 'COMPLETED',
    start: '2026-01-01T00:00:00Z',
    duration: 60,
    updates: Array.from({ length: 100 }, (_, j) => ({
      id: 'update-' + j, started: '2026-01-01T00:00:00Z', message: 'Window update ' + j, status: 'INPROGRESS',
    })),
  }));
  const source = files.filter(file => !file.name.startsWith('instatus-maintenance') && file.name !== 'instatus-summary.json');
  const json = (name, value) => ({ name, text: JSON.stringify(value) });
  source.push(json('instatus-maintenances.json', windows), ...windows.map(window => json(
    'instatus-maintenance-' + window.id + '.json', { ...window, components: [{ id: 'c0000000001' }] },
  )));
  const options = { pageId: 'synthpage01', publicAccessAcknowledged: true };
  const read = await readInstatusResponses(source, options);
  assert.equal(read.data.maintenance.length, windows.length);
  assert.equal(read.data.maintenance.reduce((sum, row) => sum + row.incident_updates.length, 0), 2500);
  const overLimit = source.map(file => {
    if (!file.name.startsWith('instatus-maintenance-')) return file;
    const detail = JSON.parse(file.text);
    detail.updates.push(...detail.updates.map(update => ({ ...update, id: 'extra-' + update.id })));
    return json(file.name, detail);
  });
  await assert.rejects(readInstatusResponses(overLimit, options), /limit/iu);
});
