import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { accessToken, autonomousPolicy, seconds, signJws } from '../../../modules/agent-door/conformance/crypto.mjs';
import { APPROVAL, errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { assertNoNewNotificationWork, undoNotificationInventory } from '../../helpers/import-notifications.mjs';
import { eventually, openStatusJourney } from './status-journey.mjs';
import { textCustomers } from './text-customers.mjs';

const write = args => ({ ...args, idempotency_key: randomUUID() });
const page = draft => write({ ...draft, channels: 'page_only' });
const scope = 'lamp:read lamp:draft lamp:publish';

// An existing incident follow is independent of ordinary channel selection.
async function follow(db, id) {
  const now = new Date(Date.now() - 1000).toISOString();
  const reader = randomUUID();
  await db.batch([
    db.prepare("INSERT INTO subscribers(id,channel,destination,state,selection_mode,token_hash,created_at,updated_at) VALUES(?,'email',?,'active','all',?,?,?)")
      .bind(reader, 'incident:' + id + ':email:' + reader, randomUUID(), now, now),
    db.prepare("INSERT INTO incident_subscriptions(subscriber_id,incident_id,destination,include_report,created_at) VALUES(?,?,'synthetic-reader@example.test',0,?)")
      .bind(reader, id, now),
  ]);
  return () => db.prepare('UPDATE incident_subscriptions SET ended_at=? WHERE subscriber_id=?').bind(new Date().toISOString(), reader).run();
}

// A visitor's page follows the states an approver saw: slow, back, then closed.
async function publishedStates({ j, client, call, run, component_id, next_update_at, approval }) {
  const { id: search_id } = await j.component('Search');
  const sent = j.messages.length;
  const shows = async (checkout, search) => {
    const expected = { [component_id]: checkout, [search_id]: search };
    await eventually(async () => {
      const { data } = JSON.parse(await j.publicText('/api/public/v1/components'));
      return Object.fromEntries(data.map(row => [row.id, row.state]));
    }, states => Object.entries(expected).every(([id, state]) => states[id] === state), 'published states reach the page');
  };
  const first = { title: 'Checkout is slow', body: 'Payments take longer', affected_audience: 'Shoppers', next_update_at };
  const slow = { id: component_id, state: 'Degraded performance' };
  for (const [change, code] of [
    [{ components: [{ ...slow, id: '01ARZ3NDEKTSV4RRFFQ69G5FAV' }] }, 'component_not_found'],
    [{ components: [{ ...slow, state: 'Under maintenance' }] }, 'invalid_arguments'],
    [{ components: [slow], lifecycle: 'Resolved' }, 'invalid_arguments'],
    [{}, 'invalid_arguments'],
  ]) assert.equal(errorCode(await call('incidents.draft', write({ ...first, ...change }))), code);
  const { id, revision } = await run('incidents.draft', write({ ...first, components: [slow] }));
  await client.adopt(approval);
  // An approval covers the states it showed. A different saved state must not publish.
  const claim = state => j.db.prepare('UPDATE incident_components SET state=? WHERE incident_id=?').bind(state, id).run();
  const stale = await call('incidents.declare', page({ id, revision }));
  const { summary } = (await client.personJson('/agents/api/approvals/' + stale.result._meta[APPROVAL].id)).approval;
  assert.ok(summary.items.some(item => item.includes(component_id) && item.endsWith(slow.state)), 'the approver sees the state');
  await claim('Major outage');
  assert.equal((await client.decideApproval(stale)).body.approval?.state, 'refused');
  assert.equal((await j.read(id)).updates.length, 0);
  await claim(slow.state);
  const declaration = page({ id, revision });
  assert.equal((await client.decideApproval(await call('incidents.declare', declaration))).body.approval?.state, 'executed');
  const declared = await run('incidents.declare', declaration);
  assert.deepEqual(declared.components.map(row => [row.id, row.state]), [[component_id, slow.state]]);
  assert.ok(declared.note, 'the agent learns that the state lasts');
  await shows(slow.state, 'Operational');

  await client.adopt(autonomousPolicy());
  const published = { id, revision: declared.revision, next_update_at };
  assert.equal(errorCode(await call('incidents.draft', write({ ...published, body: 'Renamed', title: 'Renamed in public' }))), 'incident_title_published');
  // Leaving the states out keeps them. A later draft keeps the ones already staged.
  let draft = await run('incidents.draft', write({ ...published, body: 'Still slow', lifecycle: 'Identified' }));
  let update = await run('incidents.update', page(draft));
  assert.deepEqual(update.components.map(row => row.state), [slow.state]);
  await shows(slow.state, 'Operational');
  draft = await run('incidents.draft', write({ ...published, revision: update.revision, body: 'Search is affected',
    lifecycle: 'Monitoring', components: [{ id: search_id, state: 'Partially unavailable' }] }));
  draft = await run('incidents.draft', write({ ...published, revision: draft.revision, body: 'Checkout is back', components: [{ id: component_id, state: 'Operational' }] }));
  update = await run('incidents.update', page(draft));
  await shows('Operational', 'Partially unavailable');
  draft = await run('incidents.draft', write({ ...published, revision: update.revision, body: 'Search is back', lifecycle: 'Monitoring', components: [{ id: search_id, state: 'Operational' }] }));
  update = await run('incidents.update', page(draft));
  await shows('Operational', 'Operational');
  assert.ok(update.note, 'the agent learns that the all-time record still counts the open incident');
  draft = await run('incidents.draft', write({ id, revision: update.revision, body: 'All working', lifecycle: 'Resolved' }));
  const blind = { token: await accessToken(client, { scope: 'lamp:publish' }) };
  const resolved = await run('incidents.resolve', page(draft), blind);
  assert.deepEqual(Object.keys(resolved).sort(), ['id', 'revision', 'update_id'], 'component names and states need lamp:read');
  await shows('Operational', 'Operational');
  assert.equal(j.messages.length, sent);
}

// Ten minutes before a promised update Lamp saves its own reminder draft. The agent that
// published the notice must still be able to update and close it.
async function afterLampPreparesReminder({ j, call, run, component_id, next_update_at }) {
  const opened = await run('incidents.draft', write({ title: 'Payments fail', body: 'Payments fail', affected_audience: 'Shoppers',
    next_update_at, components: [{ id: component_id, state: 'Major outage' }] }));
  const { id, revision } = await run('incidents.declare', page(opened));
  await j.tick(Date.parse(next_update_at) - 10 * 60000);
  const { draft: prepared } = await j.read(id);
  assert.ok(prepared.agentPreparation);
  const seen = await run('incidents.inspect', { id });
  assert.equal(seen.revision, revision, 'the public revision still opens the next update');
  assert.ok(!JSON.stringify(seen).includes(prepared.details));
  assert.ok(!(await run('incidents.drafts', {})).drafts.some(row => row.id === id), "Lamp's reminder is not the agent's own draft");
  assert.equal(errorCode(await call('incidents.update', page({ id, revision }))), 'incident_draft_required', 'unseen wording is not published');
  // A colleague's review does not turn Lamp's words into the operator's.
  const reviewed = at => j.db.prepare('UPDATE incident_drafts SET reviewed_by_operator_id=author_operator_id,reviewed_at=?1,updated_at=COALESCE(?1,created_at) WHERE id=?2').bind(at, prepared.id).run();
  await reviewed(new Date(Date.parse(prepared.createdAt) + 1000).toISOString());
  assert.ok(!(await run('incidents.drafts', {})).drafts.some(row => row.id === id));
  const theirs = { id, revision: `${prepared.id}:1` };
  assert.equal(errorCode(await call('incidents.update', page(theirs))), 'revision_conflict', "no tool publishes Lamp's words");
  assert.equal(errorCode(await call('incidents.draft', write({ ...theirs, body: 'Replaced' }))), 'revision_conflict');
  await reviewed(null);
  const update = await run('incidents.update', page(await run('incidents.draft', write({ id, revision, body: 'Payments work',
    lifecycle: 'Monitoring', next_update_at, components: [{ id: component_id, state: 'Operational' }] }))));
  assert.equal((await run('incidents.inspect', { id })).updates.at(-1).details, '', 'Lamp wording stays private');
  // Wording a person saved over the preparation is theirs, and still protected.
  await j.save(id, { customerImpact: 'Reviewed by a person' });
  assert.equal(errorCode(await call('incidents.draft', write({ id, revision: update.revision, body: 'Closed' }))), 'revision_conflict');
}

// Ten minutes before a promised update Lamp prepares a private one. An agent that comes back on time publishes its own
// words, corrects them later without moving the end of the incident, and can then account for the time.
async function dueUpdate({ j, call, run, component_id }) {
  const soon = new Date(Date.now() + 300_000).toISOString();
  const down = { id: component_id, state: 'Major outage' };
  const from = new Date().toISOString();
  const { id, revision } = await run('incidents.draft', write({ title: 'Checkout is down', body: 'Nobody can pay', affected_audience: 'Shoppers', next_update_at: soon, components: [down] }));
  let live = await run('incidents.declare', page({ id, revision }));
  await j.tick(Date.now());
  const { draft: prepared } = await eventually(() => j.read(id), incident => incident.draft?.agentPreparation, 'Lamp prepares the due update');
  assert.equal(errorCode(await call('incidents.update', page({ id, revision: live.revision }))), 'incident_draft_required', 'an agent never publishes the prepared text');
  assert.equal((await run('incidents.inspect', { id })).revision, live.revision);
  // Correcting the update it cites leaves the prepared words alone and says that they rest on older ones.
  const [source] = (await j.read(id)).updates;
  const corrected = await j.api(`/api/app/incidents/${id}/updates/${source.id}`, { method: 'PATCH', headers: { 'If-Match': `"${source.updatedAt}"` }, body: JSON.stringify({ customerImpact: 'Card payments fail' }) });
  assert.equal(corrected.status, 200);
  const { draft: stale } = await j.read(id);
  assert.equal(prepared.agentPreparation.sourceChangedAt ?? null, null);
  assert.equal(stale.agentPreparation.sourceChangedAt, corrected.body.update.updatedAt);
  for (const field of ['id', 'customerImpact', 'details', 'updatedAt']) assert.equal(stale[field], prepared[field]);
  const next = { id, body: 'Send your orders again', lifecycle: 'Identified', next_update_at: soon };
  // Once a person has worked on the prepared text, it is theirs.
  const touched = at => j.db.prepare('UPDATE incident_drafts SET updated_at=? WHERE id=?').bind(at, prepared.id).run();
  await touched(new Date(Date.parse(prepared.createdAt) + 1000).toISOString());
  assert.equal(errorCode(await call('incidents.draft', write({ ...next, revision: live.revision }))), 'revision_conflict');
  await touched(prepared.createdAt);
  live = await run('incidents.update', page(await run('incidents.draft', write({ ...next, revision: live.revision }))));
  const wrong = live.update_id;
  assert.ok(!JSON.stringify((await j.read(id)).updates).includes('Still working on it'));
  live = await run('incidents.resolve', page(await run('incidents.draft', write({ id, revision: live.revision, body: 'Payments work', lifecycle: 'Resolved' }))));
  const { resolvedAt } = await j.read(id);
  const correction = { id, revision: live.revision, body: 'No order was lost. Do not send it again.', lifecycle: 'Resolved' };
  assert.equal(errorCode(await call('incidents.draft', write({ ...correction, corrects_update_id: id }))), 'corrected_update_not_found');
  live = await run('incidents.resolve', page(await run('incidents.draft', write({ ...correction, corrects_update_id: wrong }))));
  const { updates, resolved_at, reference } = await run('incidents.inspect', { id });
  assert.equal(updates.at(-1).corrects_update_id, wrong);
  assert.equal(resolved_at, resolvedAt, 'a correction does not lengthen the incident');
  live = await run('incidents.resolve', page(await run('incidents.draft', write({ id, revision: live.revision, body: 'Late orders were sent on. Nothing was lost.', lifecycle: 'Resolved' }))));
  assert.equal((await run('incidents.inspect', { id })).resolved_at, resolvedAt, 'news after the end does not lengthen the incident');
  await eventually(() => j.publicText('/incidents/' + reference), html => html.includes(`data-corrects-update-id="${wrong}"`), 'the page marks the wrong notice');
  const { uptime, downtime_minutes, states } = await run('components.uptime', { window: { component_id, from, to: new Date().toISOString() } });
  assert.deepEqual(states.map(row => [row.state, row.cause.id, row.to, row.counted_minutes]), [[down.state, id, resolvedAt, downtime_minutes]]);
  assert.match(uptime, /^\d+\.\d\d%$/);
}

// Work that overruns is not announced as completed until it is.
async function overrun({ j, call, run, component_id }) {
  const at = minutes => new Date(Date.now() + minutes * 60_000).toISOString();
  const ends_at = at(10), oldEnd = ends_at.slice(11, 16);
  const window = await run('maintenance.schedule', write({ title: `Database upgrade until ${oldEnd}`, affected_audience: 'Shoppers', customer_impact: 'Payments are paused',
    starts_at: at(-60), ends_at, component_ids: [component_id] }));
  const { id } = window;
  assert.equal(errorCode(await call('maintenance.complete', write({ id, revision: window.revision }))), 'maintenance_not_in_progress');
  await j.tick(Date.now());
  const current = async () => (await run('maintenance.list', {})).maintenance.find(row => row.id === id);
  const running = await eventually(current, row => row.state === 'In progress', 'the work starts');
  const extension = { id, revision: running.revision, ends_at: at(60) };
  assert.equal(errorCode(await call('maintenance.extend', write({ ...extension, ends_at: at(5) }))), 'maintenance_end_not_later');
  assert.equal(errorCode(await call('maintenance.extend', write({ ...extension, revision: window.revision }))), 'revision_conflict');
  const extended = await run('maintenance.extend', write({ ...extension, affected_audience: 'Shoppers', customer_impact: 'Payments stay paused for longer' }));
  assert.ok(extended.title_warning.includes(oldEnd), 'the agent learns that the title names the old end');
  await j.tick(Date.parse(running.ends_at) + 60_000);
  assert.equal((await current()).state, 'In progress', 'the old end no longer completes it');
  await j.visible('/', 'Payments stay paused for longer');
  assert.equal((await run('maintenance.complete', write({ id, revision: extended.revision }))).state, 'Completed');
  await eventually(async () => JSON.parse(await j.publicText('/api/public/v1/components')).data.find(row => row.id === component_id).state, state => state === 'Operational', 'the component is released');
}

// Work that begins ten minutes early is started once, by whoever is there first.
async function begunEarly({ j, call, run, component_id }) {
  const start = Date.now() + 600_000;
  const { id, revision, auto_start } = await run('maintenance.schedule', write({ title: 'Cache upgrade', affected_audience: 'Shoppers', customer_impact: 'Pages load slowly',
    starts_at: new Date(start).toISOString(), ends_at: new Date(start + 3600_000).toISOString(), component_ids: [component_id] }));
  assert.equal(auto_start, true);
  assert.equal(errorCode(await call('maintenance.start', write({ id, revision: 'an earlier revision' }))), 'revision_conflict');
  const started = await run('maintenance.start', write({ id, revision }));
  assert.equal(started.state, 'In progress');
  await eventually(async () => JSON.parse(await j.publicText('/api/public/v1/components')).data.find(row => row.id === component_id).state, state => state === 'Under maintenance', 'the page shows the work');
  assert.equal(errorCode(await call('maintenance.start', write({ id, revision: started.revision }))), 'maintenance_not_scheduled');
  await j.json(`/api/app/maintenance/${id}/start`, 'POST', {}, 409);
  await j.tick(start + 60_000);
  assert.equal((await run('maintenance.complete', write({ id, revision: started.revision }))).state, 'Completed', 'the planned start changes nothing');
  const { notices } = (await j.json('/api/app/maintenance')).maintenance.find(row => row.id === id);
  assert.deepEqual(notices.map(row => row.kind).sort(), ['completed', 'scheduled', 'started']);
}

export async function delegatedIncident(t, pairBusiness) {
  const j = await openStatusJourney({ builtWorker: true });
  t.after(() => j.close());
  const member = { id: randomUUID(), email: 'synthetic-reader@example.test', name: 'On call', role: 'member', invite: 1 };
  const client = await pairBusiness(j, [member]);
  client.seq = client.revision = 1;
  await j.signIn(member.email);
  const operator = (await j.json('/api/app/session')).operator;
  await j.signIn();
  const role = role => j.json('/api/app/operators/' + operator.id + '/role', 'POST', { role });
  const second = { token: await accessToken({ ...client, agentId: randomUUID(), consent: randomUUID(),
    person: { sub: member.id, email: member.email } }, { scope }) };
  const read = { token: await accessToken(client, { scope: 'lamp:read' }) };
  const grant = { token: await accessToken(client, { scope }) };
  const listed = await client.mcp('tools/list', {}, grant);
  const call = (name, args, access = grant) => {
    assert.ok(listed.result.tools.some(tool => tool.name === 'lamp.' + name), name);
    return client.tool('lamp.' + name, args, access);
  };
  const run = async (name, args, access) => {
    const result = await call(name, args, access);
    assert.equal(result.result?.isError, false, name + ' ' + errorCode(result));
    return result.result.structuredContent;
  };
  const before = await undoNotificationInventory(j);
  const jti = randomUUID(), exp = seconds() + 300;
  const short = { token: await accessToken(client, { scope, jti, exp }) };
  await run('components.list', {}, short);
  const { issuer, installationId, privateKey, kid } = client.signer;
  const iat = seconds();
  const revocation = await signJws(privateKey, kid, 'rer-agent-access-revocation+jwt', {
    iss: issuer, aud: j.appOrigin, installation_id: installationId, business: client.business,
    token_id: jti, token_exp: exp, iat, exp: iat + 300,
  });
  const revoked = await j.raw('/api/rer/agent-access/revoke', { method: 'POST',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revocation }) });
  assert.equal(revoked.status, 200);
  await revoked.body?.cancel();
  const { id: component_id } = await j.component('Checkout API');
  const monitor = { monitor_id: 'checkout-us', component_id };
  const join = await run('alerts.connect_uptime', write({
    key: randomUUID().replaceAll('-', '').padEnd(43, 'x'), monitor_mappings: [monitor],
  }));
  assert.deepEqual((await run('alerts.uptime_monitors', { component_id }, read)).mappings,
    [{ source_id: join.source_id, monitor_id: monitor.monitor_id }]);
  const window = { component_id, from: '2026-12-18T10:00:00Z', to: '2026-12-18T11:00:00Z' };
  assert.deepEqual((await run('incidents.list', { window }, read)).incidents, []);
  assert.deepEqual((await run('maintenance.list', { window }, read)).maintenance, []);

  const title = 'Checkout disruption', next_update_at = new Date(Date.now() + 3600000).toISOString();
  const draft = await run('incidents.draft', write({ title, component_ids: [component_id],
    body: 'Private placeholder', affected_audience: 'Shoppers', next_update_at }));
  const { id } = draft;
  const edit = { ...draft, body: 'Checkout is slow' };
  assert.equal((await call('incidents.draft', write(edit), short)).status, 401);
  assert.equal(errorCode(await call('incidents.draft', write(edit), read)), 'insufficient_scope');
  await role('communicator');
  for (const [tool, args] of [['read', { id }], ['draft', write(edit)], ['declare', page(draft)]]) {
    const denied = await call('incidents.' + tool, args, second);
    assert.equal(errorCode(denied), 'incident_not_found');
    assert.ok(!JSON.stringify(denied.body).includes('Private placeholder'));
  }
  await role('viewer');
  const heldPolicy = client.adoptedPolicy.document;
  const blocked = autonomousPolicy();
  blocked.rules.push({ id: 'hold-publication', class: 'external', do: 'blocked' });
  await client.adopt(blocked);
  assert.equal(errorCode(await call('incidents.declare', page(draft))), 'policy_blocked');
  assert.equal((await run('incidents.read', { id })).body, 'Private placeholder');
  const noDraft = autonomousPolicy();
  noDraft.rules.push({ id: 'block-draft', class: 'standard', do: 'blocked' });
  await client.adopt(noDraft);
  assert.equal(errorCode(await call('incidents.draft', write(edit))), 'policy_blocked');
  assert.equal((await j.read(id)).draft.customerImpact, 'Private placeholder');
  const review = { ...heldPolicy, reviewers: ['sponsor'], rules: [
    ...heldPolicy.rules, { id: 'review-work', class: 'standard', do: 'review' },
  ] };
  await client.adopt(review);
  const saved = await run('incidents.draft', write(edit));
  assert.ok((await client.personJson('/agents/api/reviews')).reviews.some(row => row.tool === 'lamp.incidents.draft' && row.state === 'open'));
  const pending = await call('incidents.declare', page(saved));
  assert.equal(pending.decision?.disposition, 'approval');
  assert.ok(!(await j.publicText('/')).includes(title));
  await client.adopt(blocked);
  assert.equal((await client.decideApproval(pending)).body.approval?.state, 'refused', 'a rule that now forbids it stands above an earlier request');
  await client.adopt(heldPolicy);
  assert.equal((await j.read(id)).updates.length, 0);
  const declaration = page(saved);
  const held = await call('incidents.declare', declaration);
  assert.equal((await client.decideApproval(held)).body.approval?.state, 'executed');
  const first = await run('incidents.declare', declaration);
  await j.visible('/', title);
  assert.ok(!(await j.publicText('/')).includes('Private placeholder'));
  const visible = await run('incidents.inspect', { id }, second);
  assert.equal(visible.revision, null);
  assert.deepEqual(visible.updates.map(row => row.id), [first.update_id]);
  assert.equal(errorCode(await call('incidents.draft', write({ id, revision: first.revision, body: 'Denied' }), second)), 'insufficient_scope');

  await client.adopt(autonomousPolicy());
  for (const [action, lifecycle, body] of [['update', 'Monitoring', 'Checkout is improving'], ['resolve', 'Resolved', 'Checkout recovered']]) {
    const { revision } = await run('incidents.inspect', { id });
    const update = await run('incidents.draft', write({ id, revision, body, lifecycle, next_update_at }));
    const history = await run('incidents.inspect', { id });
    assert.equal(history.revision, null);
    assert.ok(!JSON.stringify(history).includes(body));
    const name = 'incidents.' + action;
    if (action === 'update') {
      const end = await follow(j.db, id);
      assert.equal(errorCode(await call(name, page(update))), 'publication_delivery_unsupported');
      assert.equal((await j.read(id)).updates.length, 1);
      assert.equal((await j.read(id)).draft.customerImpact, body);
      await end();
    }
    const args = page(update);
    const published = await run(name, args);
    assert.deepEqual(await run(name, args), published);
    const reach = await run('incidents.reach', { id, update_id: published.update_id });
    assert.deepEqual(reach.channels.map(c => [c.committed, c.delivered]), [[0, 0], [0, 0]]);
  }
  const final = await run('incidents.inspect', { id });
  assert.equal(final.state, 'resolved');
  assert.deepEqual(final.updates.map(u => u.body), [edit.body, 'Checkout is improving', 'Checkout recovered']);
  await j.visible('/incidents/' + final.reference, 'Checkout recovered');
  await assertNoNewNotificationWork(j, before, 'page-only incident');
  await publishedStates({ j, client, call, run, component_id, next_update_at, approval: heldPolicy });
  await afterLampPreparesReminder({ j, call, run, component_id, next_update_at });
  await dueUpdate({ j, call, run, component_id });
  await overrun({ j, call, run, component_id });
  await begunEarly({ j, call, run, component_id });
  await textCustomers({ j, call, run, write, component_id, next_update_at });
  await client.adopt(autonomousPolicy(), { revoked: { agents: [], consents: [client.consent] } });
  assert.equal((await call('incidents.draft', write(edit))).status, 401);
  await run('incidents.inspect', { id }, second);
  await client.stop();
  assert.equal((await call('incidents.inspect', { id }, second)).status, 401);
  t.diagnostic('Signed Business policy, author-only edit, stale approval refused, approved declaration, follower rollback, autonomous update and resolution, zero delivery work, a due update beside Lamp’s prepared one, a linked correction, extended and completed maintenance, uptime figures, token revocation, revoked consent and Stop.');
}
