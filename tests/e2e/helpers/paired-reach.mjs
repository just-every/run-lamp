import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { accessToken, autonomousPolicy } from '../../../modules/agent-door/conformance/crypto.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { pairedIntake } from './paired-intake.mjs';
import { postmarkSecret } from './mail-provider-fixtures.mjs';
import { eventually, openStatusJourney } from './status-journey.mjs';

const refusal = answer => JSON.parse(answer.result.content[0].text);

export async function pairedReach(t, pairBusiness, addSubscriber) {
  const addresses = ['delivered', 'failed', 'uncertain', 'pending', 'retry'].map(name => `synthetic-lamp-${name}@example.test`);
  const [deliveredTo, failedTo, uncertainTo, , retryTo] = addresses;
  const attempts = [];
  const j = await openStatusJourney({ builtWorker: true, async providerEdge(request) {
    if (request.url !== 'https://api.postmarkapp.com/email') return;
    const message = await request.json();
    const MessageID = randomUUID();
    if (addresses.includes(message.To)) attempts.push({ To: message.To, Metadata: message.Metadata, MessageID });
    if (message.To === failedTo) return new Response(null, { status: 422 });
    if (message.To === uncertainTo) return Response.json({}); // No usable receipt. Resending risks a duplicate.
    if (message.To === retryTo) return new Response(null, { status: 429 });
    return Response.json({ ErrorCode: 0, MessageID });
  } });
  t.after(() => j.close());
  const component = await j.component('Checkout');
  for (const email of addresses) await addSubscriber(j, component, email);
  const { client, id, read, inspect, intake, waiting, alert, recover } = await pairedIntake(j, component, pairBusiness);
  const bindings = { MAIL_PROVIDER: 'postmark', POSTMARK_WEBHOOK_SECRET: postmarkSecret };
  await client.reopen(bindings);
  const tool = 'lamp.incidents.reach';
  const publish = async (action, input, wait) => {
    const scoped = { token: await accessToken(client, { scope: 'lamp:read lamp:draft' }) };
    const save = () => client.tool('lamp.incidents.draft', { id, ...input, affected_audience: 'Visitors', idempotency_key: randomUUID() }, scoped);
    const draft = await save();
    assert.equal(draft.result?.isError, false, errorCode(draft));
    assert.equal(draft.result.structuredContent.id, id);
    assert.notEqual(draft.result.structuredContent.revision, input.revision);
    assert.deepEqual((await waiting()).drafts.map(row => [row.id, row.revision]), [[id, draft.result.structuredContent.revision]], 'a saved draft keeps its place');
    assert.equal(errorCode(await save()), 'revision_conflict', 'a new write with the old revision cannot overwrite the draft');
    if (input.title) assert.equal((await j.read(id)).title, input.title);
    const args = { ...draft.result.structuredContent, channels: ['email'], idempotency_key: randomUUID() };
    const name = `lamp.incidents.${action}`;
    assert.equal(errorCode(await client.tool(name, args, scoped)), 'insufficient_scope');
    await wait?.(name, args);
    const held = await client.tool(name, args);
    assert.equal(held.result?.resultType, 'input_required', errorCode(held));
    assert.equal(held.decision.disposition, 'approval');
    const pending = await client.tool('lamp.incidents.inspect', { id }, read);
    if (action === 'declare') {
      assert.equal(errorCode(pending), 'incident_not_found', 'edited intake is private');
      assert.ok(!(await j.publicText('/')).includes('Checkout outage'));
      assert.equal(attempts.length, 0);
    } else {
      assert.equal(pending.result.structuredContent.revision, null);
      assert.equal(pending.result.structuredContent.updates.length, 1);
      assert.doesNotMatch(JSON.stringify(pending.body), /Checkout is working/);
    }
    const approved = await client.decideApproval(held);
    assert.equal(approved.body.approval?.state, 'executed', approved.body.approval?.code);
    const replay = await client.tool(name, args);
    assert.equal(replay.result?.isError, false, errorCode(replay));
    return replay.result.structuredContent;
  };
  // An alert opened this draft, so it is explained rather than discarded.
  const discarded = await client.tool('lamp.incidents.discard', { id, revision: intake.revision, idempotency_key: randomUUID() });
  assert.equal(errorCode(discarded), 'incident_opened_by_alert');
  assert.ok(refusal(discarded).reason);
  const declaration = await publish('declare', { revision: intake.revision, title: 'Checkout is unavailable',
    body: 'Checkout is unavailable.', next_update_at: new Date(Date.now() + 3600000).toISOString() });
  assert.deepEqual(declaration.components.map(row => row.state), ['Major outage']);
  await j.visible('/', 'Checkout is unavailable');
  assert.ok(!(await j.publicText('/')).includes('Checkout outage'), 'the alert title stays private');
  const active = await inspect();
  assert.equal(active.state, 'active');
  assert.equal(active.revision, declaration.revision);
  assert.equal(active.reference, intake.reference);
  assert.deepEqual(active.updates.map(row => row.body), ['Checkout is unavailable.']);
  const first = { update_id: active.updates[0].id };
  assert.equal(first.update_id, declaration.update_id);
  const operator = async ({ update_id }) => (await j.json(`/api/app/incidents/${id}/reach?updateId=${update_id}`)).updates[0].channels[0];
  const reach = ({ update_id }) => client.tool(tool, { id, update_id }, read);
  const original = await eventually(() => operator(first), row => attempts.length === 5 && row.providerAccepted === 2 && row.failed === 2, 'accepted and unsuccessful submissions');
  assert.equal(original.delivered, 0);
  const accepted = await reach(first);
  const receipt = async ({ MessageID, Metadata }) => {
    const response = await j.raw(`${j.publicOrigin}/api/intake/mail-events/postmark`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Basic ${btoa(`lamp:${postmarkSecret}`)}` },
      body: JSON.stringify({ RecordType: 'Delivery', MessageID, Metadata }),
    });
    assert.equal(response.status, 200);
  };
  const delivered = attempts.find(row => row.To === deliveredTo);
  await receipt(delivered);
  const declared = await reach(first);
  await receipt(delivered);
  assert.equal((await operator(first)).delivered, 1);
  const confirmation = j.messages.find(mail => mail.to.includes(retryTo) && mail.text.includes('/confirm-subscription/'));
  const unsubscribe = confirmation.text.match(/https?:\/\/\S+\/unsubscribe\/\S+/)[0];
  const stopped = await j.raw(unsubscribe, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: j.publicOrigin }, body: 'List-Unsubscribe=One-Click' });
  assert.equal(stopped.status, 200);
  await stopped.body?.cancel();
  const early = async (name, args) => {
    const held = client.adoptedPolicy.document;
    await client.adopt(autonomousPolicy(), { seq: 2, revision: 2 });
    const attempt = async access => refusal(await client.tool(name, { ...args, idempotency_key: randomUUID() }, access));
    const failing = await attempt();
    assert.equal(failing.code, 'incident_recovery_required');
    assert.equal(failing.can_close_at, null);
    assert.deepEqual(failing.waiting.map(row => [row.monitor_id, row.state]), [['private-checkout-monitor', 'firing']]);
    // The same monitor fails again. Its new draft points to the open notice, which stays open for it.
    const again = await alert(false, false, 'private-second');
    const repeat = await client.tool('lamp.incidents.inspect', { id: again }, read);
    assert.deepEqual(repeat.result.structuredContent.open_public_incidents, [{ id, reference: intake.reference }]);
    await recover();
    const relapsed = await attempt();
    assert.equal(relapsed.can_close_at, null);
    assert.deepEqual(relapsed.waiting.map(row => [row.monitor_id, row.state]).sort(),
      [['private-checkout-monitor', 'firing'], ['private-checkout-monitor', 'holding']]);
    assert.equal(await alert(true, false, 'private-second'), again);
    const holding = await attempt();
    assert.equal(holding.hold_minutes, 5);
    assert.deepEqual(holding.waiting.map(row => row.state), ['holding', 'holding']);
    assert.equal(Date.parse(holding.can_close_at) - Math.max(...holding.waiting.map(row => Date.parse(row.recovered_at))), 300000);
    assert.doesNotMatch(JSON.stringify(holding), /private-correlation|@example/);
    const blind = await attempt({ token: await accessToken(client, { scope: 'lamp:publish' }) });
    assert.equal(blind.can_close_at, holding.can_close_at);
    assert.equal(blind.waiting, undefined, 'monitor details need lamp:read');
    await client.adopt(held, { seq: 3, revision: 3 });
    // Keep the signed policy and calls on the same clock as the native five-minute recovery check.
    client.now = Date.now() + 301000;
    assert.equal((await j.raw('/test/clock', { method: 'PUT', body: JSON.stringify({ now: client.now }) })).status, 204);
  };
  const resolution = await publish('resolve', { revision: active.revision, body: 'Checkout is working.', lifecycle: 'Resolved' }, early);
  assert.equal((await waiting()).total, 0, 'nothing is left to publish');
  const closed = await inspect({ limit: 1 });
  assert.equal(closed.state, 'resolved');
  assert.equal(closed.lifecycle, 'Resolved');
  assert.equal(closed.revision, resolution.revision);
  assert.deepEqual(closed.updates, active.updates);
  assert.ok(closed.next_cursor);
  const mismatched = await client.tool('lamp.incidents.inspect', {
    id, cursor: { ...closed.next_cursor, incident_id: component.id },
  }, read);
  assert.equal(errorCode(mismatched), 'invalid_arguments');
  assert.equal(mismatched.result?.structuredContent, undefined);
  const end = await inspect({ cursor: closed.next_cursor, limit: 1 });
  assert.equal(end.next_cursor, null);
  assert.deepEqual(end.updates.map(row => row.body), ['Checkout is working.']);
  assert.equal(end.updates[0].published_at, closed.resolved_at);
  const last = { update_id: end.updates[0].id };
  assert.equal(last.update_id, resolution.update_id);
  assert.notEqual(last.update_id, first.update_id);
  await eventually(() => operator(last), row => row.committed === 4 && row.providerAccepted === 2 && row.failed === 2, 'resolution excludes unsubscribed reader');
  await receipt(attempts.filter(row => row.To === deliveredTo)[1]);
  const resolved = await reach(last);
  await j.visible('/', 'Checkout is working.');
  // Followers hear the end once: a repeat stops at either door, before anyone is asked to approve it.
  const repeated = await client.tool('lamp.incidents.draft', { id, revision: closed.revision, body: 'Checkout is  working.', lifecycle: 'Resolved', idempotency_key: randomUUID() });
  assert.equal(repeated.result?.isError, false, errorCode(repeated));
  const again = refusal(await client.tool('lamp.incidents.resolve', { ...repeated.result.structuredContent, channels: ['email'], idempotency_key: randomUUID() }));
  assert.deepEqual([again.code, again.resolved_at], ['incident_already_resolved', closed.resolved_at]);
  assert.match((await j.publish(id, { channels: ['email'] }, 409)).error, /already resolved.*nobody was written to again/);
  await client.reopen(bindings);
  client.now = undefined;
  await receipt(delivered);
  // Pass the 429 retry deadline, then replay the original queue job over reopened storage.
  const now = Date.now() + 125000;
  assert.equal((await j.raw('/test/clock', { method: 'PUT', body: JSON.stringify({ now }) })).status, 204);
  const retry = await (await j.runtime.getWorker()).queue('lamp-follow-ups-jobs', [
    { id: randomUUID(), timestamp: new Date(now), attempts: 2, body: { type: 'delivery-dispatch', eventId: first.update_id } },
  ]);
  assert.equal(retry.outcome, 'ok');
  await j.tick(now);
  assert.equal((await j.raw('/test/clock', { method: 'PUT', body: JSON.stringify({ now: Date.now() }) })).status, 204);
  const retried = await reach(first);
  const late = attempts.find(row => row.To === uncertainTo);
  await receipt(late);
  await receipt(late);
  const reconciled = await reach(first);
  assert.deepEqual(addresses.map(email => attempts.filter(row => row.To === email).length), [2, 2, 2, 2, 1], 'no further attempts for the unsubscribed reader');

  const history = await inspect();
  assert.deepEqual(history.updates.map(row => row.id), [first.update_id, last.update_id]);
  await client.stop();
  for (const denied of [await client.tool('lamp.incidents.inspect', { id }, read), await reach(first), await reach(last)]) {
    assert.equal(denied.status, 401);
    assert.equal(denied.result?.structuredContent, undefined);
  }
  t.diagnostic(`Signed intake → approved declaration → approved resolution. Paired reads ${[accepted, declared, resolved, retried, reconciled].map(answer => errorCode(answer) ?? answer.status).join(', ')}. One attempt for the opted-out reader across both publications and queue replay.`);
  const expected = ({ update_id }, { committed, delivered, pending, suppressed = 0, uncertain = 1 }) => ({ id, update_id, channels: [
    { channel: 'email', coverage: 'known', committed, provider_accepted: 2,
      delivered, pending, uncertain, failed: 1, bounced: 0, complained: 0, suppressed },
    { channel: 'webhook', coverage: 'known', committed: 0, provider_accepted: 0,
      delivered: 0, pending: 0, uncertain: 0, failed: 0, bounced: 0, complained: 0, suppressed: 0 },
  ] });
  for (const [answer, counts] of [
    [accepted, expected(first, { committed: 5, delivered: 0, pending: 3 })],
    [declared, expected(first, { committed: 5, delivered: 1, pending: 2 })],
    [resolved, expected(last, { committed: 4, delivered: 1, pending: 1 })],
    [retried, expected(first, { committed: 5, delivered: 1, pending: 1, suppressed: 1 })],
    [reconciled, expected(first, { committed: 5, delivered: 2, pending: 1, suppressed: 1, uncertain: 0 })],
  ]) {
    assert.equal(answer.result?.isError, false, errorCode(answer));
    assert.deepEqual(answer.result.structuredContent, counts);
    assert.doesNotMatch(JSON.stringify(answer.result), /@example|postmark-|unsubscribe|subscriber_id|destination/i);
  }
}
