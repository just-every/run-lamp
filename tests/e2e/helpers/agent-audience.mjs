import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { accessToken } from '../../../modules/agent-door/conformance/crypto.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { postmarkSecret } from './mail-provider-fixtures.mjs';
import { submitPublicSubscription } from './public-subscribe-request.mjs';
import { eventually, openStatusJourney } from './status-journey.mjs';

const address = name => `synthetic-lamp-${name}@example.test`;
const some = row => Object.fromEntries(Object.entries(row).filter(([, value]) => value));
const colleague = '01J00000000000000000000092';

/** An agent tells its owner who heard about maintenance and how the audience changed, from its tools alone. */
export async function agentAudience(t, pairBusiness) {
  const mails = [];
  const j = await openStatusJourney({ builtWorker: true, async providerEdge(request) {
    if (request.url !== 'https://api.postmarkapp.com/email') return;
    const message = await request.json(), MessageID = randomUUID();
    mails.push({ to: message.To, text: message.TextBody, Metadata: message.Metadata, MessageID });
    return Response.json({ ErrorCode: 0, MessageID });
  } });
  t.after(() => j.close());
  const client = await pairBusiness(j);
  await client.reopen({ MAIL_PROVIDER: 'postmark', POSTMARK_WEBHOOK_SECRET: postmarkSecret });
  const component = await j.component('Checkout');
  const post = async (path, body, headers = {}) => {
    const response = await j.raw(j.publicOrigin + path, { method: 'POST', headers, body });
    assert.equal(response.status, 200, `${path}: ${await response.text()}`);
  };
  const join = async (name, confirm = true) => {
    const seen = mails.length;
    const started = await submitPublicSubscription(j.raw, `${j.publicOrigin}/subscribe`, {
      method: 'POST', headers: { 'CF-Connecting-IP': `192.0.2.${seen + 1}` }, body: new URLSearchParams({ email: address(name), componentId: component.id }),
    });
    assert.equal(started.status, 202);
    const mail = await eventually(() => mails.slice(seen).find(row => row.to === address(name)), Boolean, `${name} is asked to confirm`);
    if (confirm) assert.equal((await j.raw(mail.text.match(/https?:\/\/\S+\/confirm-subscription\/\S+/)[0])).status, 200);
    return () => post(new URL(mail.text.match(/https?:\/\/\S+\/unsubscribe\/\S+/)[0]).pathname, 'List-Unsubscribe=One-Click',
      { 'Content-Type': 'application/x-www-form-urlencoded', Origin: j.publicOrigin });
  };
  const receipt = (mail, event) => post('/api/intake/mail-events/postmark',
    JSON.stringify({ MessageID: mail.MessageID, Metadata: mail.Metadata, ...event }),
    { 'Content-Type': 'application/json', Authorization: `Basic ${btoa(`lamp:${postmarkSecret}`)}` });
  // Everything an agent reads is an aggregate.
  const read = async (name, args) => client.tool(name, args, { token: await accessToken(client, { scope: 'lamp:read' }) });
  const facts = async (name, args) => {
    const answer = await read(name, args);
    assert.equal(answer.result?.isError, false, errorCode(answer));
    assert.doesNotMatch(JSON.stringify(answer.result), /@example|Synthetic colleague|unsubscribe\/|postmark|subscriber_id|destination/i);
    return answer.result.structuredContent;
  };

  const from = new Date().toISOString().slice(0, 10), to = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const leaves = await join('leaves');
  for (const name of ['reads', 'bounces', 'erased']) await join(name);
  const abandons = await join('never-confirms', false);

  const notified = async (action, names) => {
    const seen = mails.length, result = await action();
    return { result, mail: await eventually(() => mails.slice(seen), rows => rows.length === names.length, `the notice reaches ${names}`) };
  };
  const start = Date.now() - 60_000, iso = value => new Date(value).toISOString();
  const schedule = title => j.json('/api/app/maintenance', 'POST', {
    title, affectedAudience: 'Shoppers', customerImpact: 'Payments pause.', startsAt: iso(start), endsAt: iso(start + 3_600_000),
    componentIds: [component.id], autoStart: false, autoComplete: false,
  }, 201);
  const all = ['leaves', 'reads', 'bounces', 'erased'];
  const planned = await notified(() => schedule('Database upgrade'), all);
  const { id } = planned.result.maintenance;
  const mailTo = (notice, name) => notice.mail.find(row => row.to === address(name));
  await receipt(mailTo(planned, 'reads'), { RecordType: 'Delivery' });
  await receipt(mailTo(planned, 'reads'), { RecordType: 'Delivery' });
  await receipt(mailTo(planned, 'bounces'), { RecordType: 'Bounce', ID: 'synthetic-bounce', Type: 'HardBounce' });
  await notified(() => j.json(`/api/app/maintenance/${id}/start`, 'POST', {}), ['leaves', 'reads', 'erased']);
  await leaves();
  await abandons();
  const people = (await j.json('/api/app/subscribers')).subscribers;
  await j.json(`/api/app/subscribers/${people.find(row => row.destination === address('erased')).id}`, 'DELETE', undefined, 204);
  await notified(() => j.json(`/api/app/maintenance/${id}/window`, 'PUT', { startsAt: iso(start), endsAt: iso(start + 7_200_000) }), ['reads']);

  const reach = await facts('lamp.maintenance.reach', { id });
  assert.deepEqual(reach.notices.map(row => [row.kind, row.extension, row.coverage]),
    [['scheduled', false, 'known'], ['started', false, 'known'], ['rescheduled', true, 'known']]);
  const email = reach.notices.map(row => some(row.channels.find(channel => channel.channel === 'email')));
  assert.deepEqual(email, [
    { channel: 'email', committed: 4, provider_accepted: 4, delivered: 1, bounced: 1, pending: 2 },
    { channel: 'email', committed: 3, provider_accepted: 3, pending: 3 },
    { channel: 'email', committed: 1, provider_accepted: 1, pending: 1 },
  ], 'acceptance never counts as delivery, and an erased reader stays counted without a name');
  assert.deepEqual(reach.notices[0].channels.find(row => row.channel === 'slack'), {
    channel: 'slack', committed: 0, provider_accepted: 0, delivered: null, failed: 0, uncertain: 0, pending: 0, bounced: null, complained: null, suppressed: 0,
  }, 'chat has no delivery receipt to count');

  const changed = async () => (await facts('lamp.subscribers.changes', { from, to })).channels.find(row => row.channel === 'email');
  const expected = {
    channel: 'email', opening: 0, joined: 5, left: 4, closing: 1, confirmed: 4, no_confirmation_record: 0,
    left_by: { unsubscribed: 2, bounced: 1, complained: 0, deactivated: 0, follow_ended: 0, erased: 1, expired_unconfirmed: 0, unrecorded: 0 },
  };
  assert.deepEqual(await changed(), expected);
  const counts = await facts('lamp.subscribers.counts', {});
  assert.equal(counts.counts.filter(row => row.state !== 'deactivated').reduce((sum, row) => sum + row.count, 0), expected.closing);
  // Who stopped and how, by ID. Somebody erased is no longer there to name.
  const idOf = name => people.find(row => row.destination === address(name)).id;
  const first = await facts('lamp.subscribers.stopped', { limit: 2 }), rest = await facts('lamp.subscribers.stopped', { limit: 2, after: first.next });
  const stops = [...first.stops, ...rest.stops];
  assert.deepEqual(stops.map(row => [row.id, row.channel, row.cause]).toSorted(), [[idOf('leaves'), 'email', 'unsubscribed'],
    [idOf('never-confirms'), 'email', 'unsubscribed'], [idOf('bounces'), 'email', 'bounced']].toSorted());
  assert.deepEqual([stops.map(row => row.stopped_at), rest.next], [stops.map(row => row.stopped_at).toSorted().toReversed(), null]);
  await join('leaves');
  assert.ok(!(await facts('lamp.subscribers.stopped', {})).stops.some(row => row.id === idOf('leaves')), 'whoever subscribes again is off the list');
  assert.deepEqual(await changed(), { ...expected, joined: 6, closing: 2, confirmed: 5, left_by: { ...expected.left_by, unsubscribed: 1, unrecorded: 1 } },
    'a returning reader overwrites why they left, so that cause is unknown');
  const earlier = await facts('lamp.subscribers.changes', { from: '2026-01-01', to: '2026-01-08' });
  assert.equal(earlier.counted_from, null);
  assert.deepEqual(some(earlier.channels[0]), { channel: 'email' }, 'days before tracking are unknown, never zero');

  // A page restored from its data file keeps its notices, not who they reached.
  await j.db.prepare(`INSERT INTO maintenance_notices(id,maintenance_id,kind,body,published_at,created_at,updated_at)
    VALUES('01J00000000000000000000093',?1,'reminder','Restored wording',?2,?2,?2)`).bind(id, '2026-01-01T00:00:00.000Z').run();
  const [restored] = (await facts('lamp.maintenance.reach', { id })).notices;
  assert.deepEqual([restored.coverage, some(restored.channels[0])], ['unknown', { channel: 'email' }]);
  await j.db.prepare('UPDATE maintenance SET public_hidden=1 WHERE id=?').bind(id).run();
  assert.equal(errorCode(await read('lamp.maintenance.reach', { id })), 'not_found');

  // A colleague's draft holds the public revision. The agent learns why without reading it.
  const incident = await j.incident('Checkout is slow', [component]);
  const wording = { affectedAudience: 'Shoppers', customerImpact: 'Payments are slow.', whatStillWorks: '', details: '' };
  await j.save(incident.id, wording);
  await j.publish(incident.id);
  await j.save(incident.id, { ...wording, customerImpact: 'A private sentence.' });
  const waiting = async () => (await facts('lamp.incidents.inspect', { id: incident.id })).pending_draft;
  assert.deepEqual(some(await waiting()), { author: 'your_operator', agent_may_replace: true, reason: (await waiting()).reason });
  await j.execute(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES('${colleague}','${address('colleague')}','Synthetic colleague','admin','active',1)`);
  await j.db.prepare('UPDATE incident_drafts SET author_operator_id=? WHERE incident_id=?').bind(colleague, incident.id).run();
  const inspected = await facts('lamp.incidents.inspect', { id: incident.id }), draft = inspected.pending_draft;
  assert.equal(inspected.revision, null);
  assert.deepEqual([draft.author, draft.agent_may_replace, draft.scheduled_publish_at], ['another_operator', false, null]);
  assert.equal(draft.revision, `${(await j.read(incident.id)).draft.id}:1`);
  assert.ok(draft.reason);
  assert.doesNotMatch(JSON.stringify(inspected), /private sentence/);
  const replacing = await client.tool('lamp.incidents.draft', { id: incident.id, revision: draft.revision, body: 'Overwritten.', idempotency_key: randomUUID() });
  assert.equal(errorCode(replacing), 'incident_not_found', 'knowing the revision does not let an agent replace a person’s draft');

  await client.stop();
  for (const [name, args] of [['lamp.maintenance.reach', { id }], ['lamp.subscribers.changes', { from, to }]]) assert.equal((await read(name, args)).status, 401);
}
