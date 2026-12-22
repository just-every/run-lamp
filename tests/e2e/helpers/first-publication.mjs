import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { accessToken, autonomousPolicy } from '../../../modules/agent-door/conformance/crypto.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { assertNoNewNotificationWork, undoNotificationInventory } from '../../helpers/import-notifications.mjs';
import { eventually, openStatusJourney } from './status-journey.mjs';

const write = args => ({ ...args, idempotency_key: randomUUID() });

// An agent takes a new component and its incidents to the public page and back
// off it. Customers read when the problem began, never when a draft was saved.
export async function firstPublication(t, pairBusiness) {
  const j = await openStatusJourney({ builtWorker: true });
  t.after(() => j.close());
  const client = await pairBusiness(j);
  client.seq = client.revision = 1;
  const grant = { token: await accessToken(client, { scope: 'lamp:read lamp:draft lamp:publish' }) };
  let calls = 0;
  const call = (name, args, access = grant) => { calls++; return client.tool('lamp.' + name, args, access); };
  const run = async (name, args) => {
    const answer = await call(name, args);
    assert.equal(answer.result?.isError, false, name + ' ' + errorCode(answer));
    return answer.result.structuredContent;
  };
  const gone = text => eventually(async () => (await Promise.all(['/', '/history', '/feed.atom'].map(path => j.publicText(path)))).join(''),
    body => !body.includes(text), `${text} leaves the page, history and feed`);
  const before = await undoNotificationInventory(j);
  const sent = () => [j.messages, j.webhookRequests, j.channelRequests].map(list => list.length);
  const alreadySent = sent();
  const next_update_at = new Date(Date.now() + 3600_000).toISOString();
  const notice = { body: 'Some searches fail.', affected_audience: 'Shoppers', next_update_at };

  // Showing a component is a public act: scope, revision and company approval apply.
  const search = await run('components.prepare', write({ name: 'Trial Search' }));
  assert.equal(search.internal, true);
  assert.match(search.note, /lamp\.components\.edit/);
  const show = write({ id: search.id, revision: search.revision, internal: false });
  const drafter = { token: await accessToken(client, { scope: 'lamp:read lamp:draft' }) };
  assert.equal(errorCode(await call('components.edit', show, drafter)), 'insufficient_scope');
  const held = await call('components.edit', show);
  assert.equal(held.decision?.disposition, 'approval', errorCode(held));
  assert.ok(!(await j.publicText('/')).includes('Trial Search'));
  assert.equal((await client.decideApproval(held)).body.approval?.state, 'executed');
  let shown = await run('components.edit', show);
  assert.equal(shown.internal, false);
  await j.visible('/', 'Trial Search');
  assert.equal(errorCode(await call('components.edit', write({ ...show, internal: true }))), 'revision_conflict');
  await client.adopt(autonomousPolicy());

  // A notice nobody can see says so, and appears once its component is shown.
  const queue = await run('components.prepare', write({ name: 'Trial Queue' }));
  const unseen = await run('incidents.draft', write({ ...notice, title: 'Queue is slow', component_ids: [queue.id] }));
  const declared = await run('incidents.declare', write({ ...unseen, channels: 'page_only' }));
  assert.match(declared.note, /cannot see this incident/);
  await j.tick(Date.now());
  assert.ok(!(await j.publicText('/')).includes('Queue is slow'));
  // Once a company governs publication elsewhere, only an edit nobody can see goes through here.
  await j.db.prepare('INSERT INTO lamp_publication_policy_floor VALUES (1)').run();
  const kept = await run('components.edit', write({ id: queue.id, revision: queue.revision, description: 'Orders waiting to be packed' }));
  assert.equal(errorCode(await call('components.edit', write({ id: queue.id, revision: kept.revision, internal: false }))), 'revision_conflict');
  await j.db.prepare('DELETE FROM lamp_publication_policy_floor').run();
  const queueShown = await run('components.edit', write({ id: queue.id, revision: kept.revision, internal: false }));
  await j.visible('/', 'Queue is slow');
  await run('components.edit', write({ id: queue.id, revision: queueShown.revision, internal: true }));
  await gone('Queue is slow');
  await assertNoNewNotificationWork(j, before, 'showing and hiding');

  const down = [{ id: search.id, state: 'Major outage' }];
  const publishThenResolve = async (title, start) => {
    const draft = await run('incidents.draft', write({ ...notice, title, components: down, ...start }));
    await wait(1100);
    const { id, revision } = await run('incidents.declare', write({ ...draft, channels: 'page_only' }));
    const update = await run('incidents.draft', write({ id, revision, ...notice, body: 'A fix is going out.', lifecycle: 'Monitoring' }));
    const updated = await run('incidents.update', write({ ...update, channels: 'page_only' }));
    const closing = await run('incidents.draft', write({ id, revision: updated.revision, body: 'Search works again.', lifecycle: 'Resolved' }));
    await run('incidents.resolve', write({ ...closing, channels: 'page_only' }));
    const read = await run('incidents.inspect', { id });
    const listed = (await run('incidents.list', {})).incidents.find(row => row.id === id);
    await j.visible('/incidents/' + read.reference, 'Search works again.');
    const { data } = JSON.parse(await j.publicText('/api/public/v1/incidents'));
    const native = data.find(row => row.id === id);
    const [{ changed_at }] = (await j.db.prepare("SELECT changed_at FROM component_state_history WHERE cause_id=? AND new_state='Major outage' ORDER BY changed_at").bind(id).all()).results;
    for (const [reader, value] of Object.entries({ list: listed.opened_at, api: native.openedAt ?? native.opened_at, uptime: changed_at })) {
      assert.equal(value, read.opened_at, `${title}: ${reader} uses the same start`);
    }
    assert.ok((await j.publicText('/incidents/' + read.reference)).includes(read.opened_at), 'the public page carries that start');
    assert.ok((await j.publicText('/history')).includes(read.opened_at), 'history carries that start');
    return read;
  };
  // Nobody knows the start: it is the first publication, not the older draft.
  const unknown = await publishThenResolve('Search is failing', {});
  assert.equal(unknown.opened_at, unknown.updates[0].published_at);
  // The agent knows the start: every reader gets it, while the update keeps its own time.
  const opened_at = new Date(Date.now() - 20 * 60_000).toISOString();
  const future = await call('incidents.draft', write({ ...notice, title: 'Later', components: down, opened_at: next_update_at }));
  assert.equal(future.result.isError, true);
  const known = await publishThenResolve('Search was failing', { opened_at });
  assert.equal(known.opened_at, opened_at);
  assert.ok(known.updates[0].published_at > opened_at);

  // A person's first notice says it is already over: both figures count the time it lasted, and only that.
  const reports = await j.component('Trial Reports');
  const over = await j.incident('Reports were down', [reports], { openedAt: new Date(Date.now() - 30 * 60_000).toISOString() });
  await j.save(over.id, { lifecycle: 'Resolved', nextUpdateAt: null });
  await j.publish(over.id);
  const { openedAt, resolvedAt } = await j.read(over.id);
  assert.equal(openedAt, over.openedAt);
  const spent = await run('components.uptime', { window: { component_id: reports.id, from: new Date(Date.now() - 3600_000).toISOString(), to: new Date(Date.now() + 1000).toISOString() } });
  assert.deepEqual(spent.states.map(row => [row.state, row.from, row.to, row.cause.id]), [['Major outage', openedAt, resolvedAt, over.id]]);
  assert.equal((await run('components.list', {})).components.find(row => row.id === reports.id).state, 'Operational');

  // Hiding the component takes both incidents with it, and tells nobody.
  const published = await undoNotificationInventory(j);
  shown = (await run('components.list', {})).components.find(row => row.id === search.id);
  const hidden = await run('components.edit', write({ id: search.id, revision: shown.revision, internal: true }));
  assert.equal(hidden.internal, true);
  for (const text of ['Trial Search', 'Search is failing', 'Search was failing']) await gone(text);
  await assertNoNewNotificationWork(j, published, 'taking trial work off the page');
  assert.deepEqual(sent(), alreadySent, 'the whole trial sent no mail or post');
  t.diagnostic(`An agent showed, published, updated, resolved and hid trial work in ${calls} calls. Unknown and known starts agree across the page, history, API, agent reads and uptime.`);
}
