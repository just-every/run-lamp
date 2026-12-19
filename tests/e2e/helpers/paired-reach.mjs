import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { accessToken } from '../../../modules/agent-door/conformance/crypto.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { postmarkSecret } from './mail-provider-fixtures.mjs';
import { eventually, openStatusJourney } from './status-journey.mjs';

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
  const client = await pairBusiness(j, { MAIL_PROVIDER: 'postmark', POSTMARK_WEBHOOK_SECRET: postmarkSecret });
  const read = { token: await accessToken(client, { scope: 'lamp:read' }) };
  const tool = 'lamp.incidents.reach';
  const publish = async (action, input) => {
    const draft = await client.tool('lamp.incidents.draft', { ...input, affected_audience: 'Visitors', idempotency_key: randomUUID() });
    assert.equal(draft.result?.isError, false, errorCode(draft));
    const args = { ...draft.result.structuredContent, channels: ['email'], idempotency_key: randomUUID() };
    const name = `lamp.incidents.${action}`;
    const held = await client.tool(name, args);
    assert.equal(held.result?.resultType, 'input_required', errorCode(held));
    assert.equal((await client.decideApproval(held)).body.approval?.state, 'executed');
    const replay = await client.tool(name, args);
    assert.equal(replay.result?.isError, false, errorCode(replay));
    return replay.result.structuredContent;
  };
  const first = await publish('declare', { title: 'Checkout outage', component_ids: [component.id],
    body: 'Checkout is unavailable.', next_update_at: new Date(Date.now() + 3600000).toISOString() });
  const { id, revision } = first;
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
  const last = await publish('resolve', { id, revision, body: 'Checkout is working.', lifecycle: 'Resolved' });
  await eventually(() => operator(last), row => row.committed === 4 && row.providerAccepted === 2 && row.failed === 2, 'resolution excludes unsubscribed reader');
  await receipt(attempts.filter(row => row.To === deliveredTo)[1]);
  const resolved = await reach(last);
  await j.visible('/', 'Checkout is working.');
  await client.reopen();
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

  t.diagnostic(`Paired reads ${[accepted, declared, resolved, retried, reconciled].map(answer => errorCode(answer) ?? answer.status).join(', ')}. One attempt for the opted-out reader across both publications and queue replay.`);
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
