import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { moveInDoor, notificationInventory } from '../../helpers/import-notifications.mjs';
import { openStatusJourney } from './status-journey.mjs';

const fixture = new URL('../../fixtures/statuspage/small/', import.meta.url);

/** An undo keeps what was edited in Lamp. Once the owner has deleted it here too, a later copy of the page comes in whole. */
export async function keptThenDeletedFlow() {
  const site = await openStatusJourney({ builtWorker: true });
  const moveIn = moveInDoor((path, body, headers) => site.api(path, body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) }));
  const rows = async sql => (await site.db.prepare(sql).all()).results;
  const files = await Promise.all((await readdir(fixture)).sort().map(async name => ({ name, text: await readFile(new URL(name, fixture), 'utf8') })));
  const input = { source: 'statuspage', files, pageId: JSON.parse(files.find(file => file.name === 'page.json').text).id, publicAccessAcknowledged: true };
  const bring = async (copy = input) => {
    const review = await moveIn.preview(copy);
    assert.equal(review.status, 200, JSON.stringify(review.body));
    const applied = await moveIn.apply(review.body);
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    assert.equal(applied.body.job.state, 'completed');
    return applied.body;
  };
  const undo = async done => {
    const undone = await moveIn.undo(done.door);
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    return undone.body.undo.dispositions.filter(row => row.disposition === 'retained');
  };
  const live = async () => ({
    components: (await rows('SELECT name FROM components ORDER BY name')).map(row => row.name),
    incidents: (await rows('SELECT title FROM incidents WHERE deleted_at IS NULL ORDER BY title')).map(row => row.title),
    subscribers: (await rows("SELECT destination,state FROM subscribers WHERE destination NOT LIKE 'deleted:%' ORDER BY destination")).map(row => `${row.destination} ${row.state}`),
  });
  try {
    const quiet = await notificationInventory(site);
    const first = await bring();
    const whole = await live();
    assert.ok(whole.components.length > 1 && whole.incidents.length > 1);

    // The owner edits a component and an incident in Lamp, so the undo keeps both.
    const component = (await rows('SELECT * FROM components ORDER BY name LIMIT 1'))[0];
    const incident = (await rows('SELECT * FROM incidents ORDER BY title LIMIT 1'))[0];
    await site.json(`/api/app/components/${component.id}`, 'PUT', { name: `${component.name} (Lamp)`, groupId: component.group_id, description: '', internal: false, displayOrder: 0, note: '' });
    await site.json(`/api/app/incidents/${incident.id}/report`, 'PUT', { summary: 'Written in Lamp', timeline: 'Timeline', cause: 'Cause', remediation: 'Actions' });
    const kept = await undo(first);
    for (const id of [component.id, incident.id]) assert.ok(kept.some(row => row.targetId === id), 'the undo keeps what was edited here');

    // Kept records still stop a copy that names them: it would bring them in a second time.
    const refused = await moveIn.preview(input);
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /stayed in Lamp when their import was undone/u);

    // The owner deletes them here, one after the other. What is still here goes on stopping the copy, by name.
    await site.json(`/api/app/incidents/${incident.id}`, 'DELETE', { reason: 'Moving in again' });
    const stillRefused = await moveIn.preview(input);
    assert.equal(stillRefused.status, 400);
    assert.doesNotMatch(stillRefused.body.error, new RegExp(incident.title, 'u'));
    assert.match(stillRefused.body.error, new RegExp(component.name, 'u'));
    assert.deepEqual([...new Set(kept.map(row => row.targetKind))].sort(), ['component', 'incident']);
    for (const row of kept.filter(row => row.targetKind === 'component')) await site.json(`/api/app/components/${row.targetId}`, 'DELETE', undefined, 204);
    assert.deepEqual(await live(), { components: [], incidents: [], subscribers: [] });

    // Nothing of them is left to come in twice, so the whole page comes in, and stays in step with the next copy.
    const second = await bring();
    assert.deepEqual(await live(), whole, 'the later copy brings the whole page, each record once');
    const deleted = (await rows(`SELECT deletion_reason FROM incidents WHERE id='${incident.id}'`))[0];
    assert.equal(deleted.deletion_reason, 'Moving in again', 'the deleted incident stays deleted, with its reason');
    const renamed = { ...input, files: files.map(file => file.name === 'components.json' ? { ...file, text: file.text.replaceAll(component.name, `${component.name} EU`) } : file) };
    const third = await bring(renamed);
    assert.deepEqual((await live()).components, whole.components.map(name => name === component.name ? `${name} EU` : name).sort(), 'a catch-up changes the same record');
    assert.deepEqual(await notificationInventory(site), quiet, 'nobody hears of it');
    await undo(third);
    assert.deepEqual(await live(), whole);
    await undo(second);
    assert.deepEqual(await live(), { components: [], incidents: [], subscribers: [] }, 'and it can be undone again');
  } finally { await site.close(); }
}
