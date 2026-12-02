import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveInDoor, notificationInventory } from '../helpers/import-notifications.mjs';
import { openStatusJourney } from './helpers/status-journey.mjs';

test('Instatus preserves the resolution instant and manually controlled maintenance state independently of publication and schedule times', async () => {
  const runtime = await openStatusJourney();
  try {
    const moveIn = moveInDoor((path, body, headers) => runtime.api(path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : {}));
    const started = '2026-05-01T08:00:00.000Z';
    const resolved = '2026-05-01T08:30:00.000Z';
    const announced = '2026-05-01T08:45:00.000Z';
    const incident = { id: 'inc', name: 'Card processing delay', status: 'RESOLVED', started, resolved,
      components: [{ id: 'cards', status: 'PARTIALOUTAGE' }], updates: [
        { id: 'first', status: 'INVESTIGATING', started, message: 'Some payments are delayed.' },
        { id: 'last', status: 'RESOLVED', started: announced, message: 'We confirmed service was restored at 08:30.' },
      ] };
    const manual = ['NOTSTARTEDYET', 'INPROGRESS'].map(status => ({
      id: status, name: status, status, start: started, duration: 30,
      autoStart: false, autoEnd: false, updates: [], components: [{ id: 'cards' }],
    }));
    const files = Object.entries({
      pages: [{ id: 'payments', name: 'Payments', subdomain: 'payments' }],
      components: [{ id: 'cards', name: 'Card processing', status: 'OPERATIONAL' }],
      incidents: [incident], maintenances: manual, subscribers: [], 'audience-groups': [],
      ...Object.fromEntries(manual.map(row => ['maintenance-' + row.id, row])),
    }).map(([name, value]) => ({ name: 'instatus-' + name + '.json', text: JSON.stringify(value) }));
    const review = await moveIn.preview({ source: 'instatus', pageId: 'payments', publicAccessAcknowledged: true, files });
    assert.equal(review.status, 200, JSON.stringify(review.body));
    const before = await notificationInventory(runtime);
    const applied = await moveIn.apply(review.body);
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    await runtime.json('/api/app/maintenance');
    await runtime.tick(Date.now());
    const { results: events } = await runtime.db.prepare("SELECT changed_at,state FROM component_claim_events WHERE cause_type='incident' ORDER BY changed_at").all();
    const { results: messages } = await runtime.db.prepare('SELECT published_at FROM incident_updates ORDER BY published_at').all();
    const { results: windows } = await runtime.db.prepare('SELECT title,state,completed_at FROM maintenance ORDER BY title').all();
    assert.deepEqual({ events, messages, windows }, {
      events: [{ changed_at: started, state: 'Partially unavailable' }, { changed_at: resolved, state: null }],
      messages: [{ published_at: started }, { published_at: announced }],
      windows: [
        { title: 'INPROGRESS', state: 'In progress', completed_at: null },
        { title: 'NOTSTARTEDYET', state: 'Scheduled', completed_at: null },
      ],
    });
    assert.deepEqual(await notificationInventory(runtime), before);
  } finally { await runtime.close(); }
});
