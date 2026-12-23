import assert from 'node:assert/strict';
import { openStatusJourney } from './status-journey.mjs';
import { moveInDoor } from '../../helpers/import-notifications.mjs';
import { company } from '../../fixtures/statuspage/holmgard/make.mjs';

/** The first update and the first change after a move go to the people Statuspage would have told, once each. */
export async function openWorkFlow(t) {
  const made = company(new Date().toISOString());
  const runtime = await openStatusJourney({ builtWorker: true, workerEntry: 'tests/e2e/helpers/automation-clock-worker.ts' });
  t.after(() => runtime.close());
  const move = moveInDoor((path, body, headers) => runtime.api(path, {
    method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
  }));
  const live = made.incidents.find(row => row.id === made.live), next = made.scheduled.find(row => row.id === made.next);
  const [vps] = live.components, [database] = next.components;
  const person = (id, name, components, created_at = '2026-01-10T09:00:00Z') => ({ id, mode: 'email', email: `${name}@kund.example.com`, components: components.map(row => row.id), created_at, quarantined_at: null, purge_at: null });
  const files = [...Object.entries(made.files).filter(([name]) => !/^(?:incident-)?subscribers/.test(name)), ...Object.entries({
    // One address, two current records: the choices combine and each message arrives once.
    'subscribers.json': [person('s1', 'both', [vps]), person('s2', 'both', [database], '2026-02-10T09:00:00Z'),
      person('s300', 'back', [vps, database], '2026-03-10T09:00:00Z')],
    'subscribers-unconfirmed.json': [person('s4', 'never', [vps, database])],
    'subscribers-unsubscribed.json': [person('s5', 'gone', [vps, database]), person('s6', 'back', [vps], '2025-03-10T09:00:00Z')],
  })].map(([name, value]) => ({ name, text: JSON.stringify(value) }));
  const conflict = structuredClone(files);
  conflict.push({ name: 'subscribers-quarantined.json', text: JSON.stringify(['both', 'back'].map((name, n) => person(`q${n}`, name, []))) });
  const refused = await move.preview({ files: conflict });
  assert.equal(refused.status, 400);
  for (const id of ['q0', 'q1']) assert.match(JSON.stringify(refused.body), new RegExp(`Subscriber records ${id} and `), 'one refusal names every conflicting address');

  const review = await move.preview({ files });
  assert.equal(review.status, 200, review.body.error);
  const applied = await move.apply(review.body);
  assert.equal(applied.body.job?.state, 'completed', applied.body.error);
  const sent = async () => (await runtime.db.prepare(`SELECT s.destination,count(*) AS n FROM notification_deliveries d JOIN subscribers s ON s.id=d.subscriber_id
    GROUP BY s.destination ORDER BY s.destination`).all()).results.map(row => [row.destination, row.n]);
  assert.deepEqual(await sent(), [], 'the import sends nothing');
  await move.waitForPublication();
  const oldest = made.incidents.toSorted((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).find(row => row.id !== 'hgi000000202');
  for (const [path, target] of [[`/incidents/${oldest.id}`, 'incidents'], [new URL(oldest.shortlink).pathname, 'incidents'], [`/incidents/${made.live}`, 'incidents'], [`/incidents/${made.next}`, 'maintenance']]) {
    const answer = await runtime.publicResponse(path);
    assert.equal(answer.status, 301, path);
    assert.match(answer.headers.get('location'), new RegExp(`^/${target}/`));
  }

  const { id } = await runtime.db.prepare('SELECT id FROM incidents WHERE statuspage_id=?').bind(made.live).first();
  await runtime.save(id);
  await runtime.publish(id, { channels: ['email'] });
  assert.deepEqual(await sent(), [['back@kund.example.com', 1], ['both@kund.example.com', 1]], 'the first live update reaches the carried audience');
  const window = await runtime.db.prepare('SELECT id,starts_at,ends_at FROM maintenance WHERE statuspage_id=?').bind(made.next).first();
  const dayBefore = Date.parse(window.starts_at) - 24 * 3_600_000;
  for (const [now, count] of [[dayBefore - 60_000, 1], [dayBefore, 2], [dayBefore + 60_000, 2]]) {
    await runtime.json('/test/clock', 'PUT', { now }, 204);
    await runtime.tick(now);
    assert.deepEqual(await sent(), [['back@kund.example.com', count], ['both@kund.example.com', count]], 'planned work brought in from the old page is reminded about once, a day before its start');
  }
  const later = value => new Date(Date.parse(value) + 3_600_000).toISOString();
  await runtime.json(`/api/app/maintenance/${window.id}/window`, 'PUT', { startsAt: later(window.starts_at), endsAt: later(window.ends_at) });
  assert.deepEqual(await sent(), [['back@kund.example.com', 3], ['both@kund.example.com', 3]], 'the changed window reaches the people Statuspage told about it');

  // Mails Statuspage sent before the move end in <page>/?unsubscribe=<record ID>.
  const follow = async (path, init) => {
    let at = new URL(path, runtime.publicOrigin), answer = await runtime.raw(at.href, init);
    while (answer.status >= 300 && answer.status < 400) answer = await runtime.raw((at = new URL(answer.headers.get('location'), at)).href);
    return { status: answer.status, path: at.pathname, text: await answer.text() };
  };
  const state = async name => (await runtime.db.prepare('SELECT state FROM subscribers WHERE destination=?').bind(`${name}@kund.example.com`).first()).state;
  const opened = await follow('/?unsubscribe=s300');
  assert.equal(opened.status, 200, opened.text);
  assert.match(opened.path, /^\/unsubscribe\/[^/]+$/);
  assert.match(opened.text, /<button type="submit">Unsubscribe<\/button>/);
  assert.equal(await state('back'), 'active', 'opening the link changes nothing until the person presses the button');
  const left = await follow(opened.path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html', Origin: runtime.publicOrigin }, body: 'action=unsubscribe' });
  assert.equal(left.status, 200, left.text);
  assert.deepEqual([await state('back'), await state('both')], ['deactivated', 'active']);
  const again = await follow('/?unsubscribe=s300');
  assert.equal(again.status, 404);
  assert.match(again.text, /nothing has changed/);
}
