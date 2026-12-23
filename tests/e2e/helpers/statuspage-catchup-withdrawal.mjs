import assert from 'node:assert/strict';
import { openStatusJourney } from './status-journey.mjs';
import { moveInDoor } from '../../helpers/import-notifications.mjs';
import { company } from '../../fixtures/statuspage/holmgard/make.mjs';

/** Statuspage names somebody who stops following an open incident nowhere: they only go missing from its list. */
export async function followerLeavesFlow(t) {
  const made = company(new Date().toISOString());
  const runtime = await openStatusJourney();
  t.after(() => runtime.close());
  const move = moveInDoor((path, body, headers) => runtime.api(path, {
    method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
  }));
  const follower = (id, row) => ({ id, incident_id: made.live, created_at: '2026-01-10T09:00:00Z', quarantined_at: null, purge_at: null, ...row });
  const mail = (id, name) => follower(id, { mode: 'email', email: `${name}@kund.example.com` });
  const stays = mail('f1', 'stays'), leaves = mail('f2', 'leaves');
  const hook = follower('f3', { mode: 'webhook', endpoint: 'https://hooks.kund.example.com/status', email: 'ops@kund.example.com' });
  const name = `incident-subscribers-${made.live}.json`;
  const files = Object.entries(made.files).filter(([file]) => !/^(?:incident-)?subscribers/.test(file)).map(([file, value]) => ({ name: file, text: JSON.stringify(value) }));
  const capture = followers => followers ? [...files, { name, text: JSON.stringify(followers) }] : files;
  const bring = async followers => {
    const review = await move.preview({ files: capture(followers) });
    assert.equal(review.status, 200, review.body.error);
    const applied = await move.apply(review.body);
    assert.equal(applied.body.job?.state, 'completed', applied.body.error);
    return review.body;
  };
  const active = async () => (await runtime.db.prepare("SELECT coalesce(f.destination,s.destination) AS address FROM subscribers s LEFT JOIN incident_subscriptions f ON f.subscriber_id=s.id WHERE s.state='active' ORDER BY address").all()).results.map(row => row.address);
  const [stayer, leaver, endpoint] = [stays.email, leaves.email, hook.endpoint];

  await bring([stays, leaves, hook]);
  assert.deepEqual(await active(), [endpoint, leaver, stayer]);
  await bring(null);
  assert.deepEqual(await active(), [endpoint, leaver, stayer], 'files without the list say nothing about who left');
  const review = await bring([stays]);
  assert.deepEqual(review.report.items.filter(item => item.subscriberState === 'deactivated').map(item => item.sourceId).toSorted(), ['f2', 'f3'].map(id => `incident:${made.live}:${id}`));
  assert.deepEqual(await active(), [stayer]);
  const again = await move.preview({ files: capture([stays]) });
  assert.equal(again.status, 200, again.body.error);
  assert.equal(again.body.report.counts.subscriber.rejected, 0);
  await bring([stays, mail('f4', 'leaves')]);
  assert.deepEqual(await active(), [leaver, stayer], 'somebody who follows again under a new record gets the news again');

  const { results: plans } = await runtime.db.prepare("SELECT d.id AS planId,d.fingerprint,d.namespace FROM ik_door_plans d JOIN ik_jobs j ON j.id=d.job_id WHERE j.state='completed' ORDER BY j.rowid DESC").all();
  for (const plan of plans) { const undone = await move.undo(plan); assert.equal(undone.status, 200, JSON.stringify(undone.body)); }
  for (const table of ['incidents', 'components', 'component_groups', 'subscribers']) {
    assert.equal((await runtime.db.prepare(`SELECT count(*) AS n FROM ${table}`).first()).n, 0, `${table}: an undo of everything leaves nothing`);
  }
  await bring([stays]);
  assert.deepEqual(await active(), [stayer]);

  const { id } = await runtime.db.prepare("SELECT id FROM subscribers WHERE state='active'").first();
  assert.ok((await runtime.api(`/api/app/subscribers/${id}`, { method: 'DELETE' })).status < 300);
  const refused = await move.preview({ files: capture(null) });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /can no longer catch up with this source/);
  assert.doesNotMatch(refused.body.error, /Undo that import first|only new saved responses/, 'no advice that leads into the next refusal');
}
