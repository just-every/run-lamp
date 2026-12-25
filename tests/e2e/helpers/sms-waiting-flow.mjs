import assert from 'node:assert/strict';
import { eventuallySubscriber } from './subscriber-management-fixture.mjs';

/** Texts that Twilio will not take yet wait for the next run. One that has
 * waited an hour is never sent, and the delivery log says why. */
export async function smsWaitingFlow({ api, post, runtime, db, flush, messages, provider, incident, phones }) {
  const publish = async impact => {
    const saved = await api(`/api/app/incidents/${incident.id}/draft`, { method: 'PUT', body: JSON.stringify({ lifecycle: 'Monitoring', affectedAudience: 'Synthetic readers', customerImpact: impact, whatStillWorks: '', details: '', nextUpdateAt: new Date(Date.now() + 3600000).toISOString() }) });
    assert.equal(saved.status, 200, saved.text);
    const published = await post(`/api/app/incidents/${incident.id}/publish`, { channels: ['sms'] });
    assert.equal(published.status, 200, published.text);
    return published.body.update.id;
  };
  const texts = impact => messages.filter(message => message.Body.includes(impact)).map(message => message.To).sort();
  const log = async updateId => (await api(`/api/app/deliveries?channel=sms&incidentUpdateId=${updateId}`)).body.deliveries;
  const waiting = async updateId => (await db.prepare("SELECT id FROM sms_deliveries WHERE incident_update_id=? AND outcome='queued' ORDER BY id").bind(updateId).all()).results;

  for (const status of [503, 429]) {
    const impact = `synthetic-lamp-busy-${status}`;
    provider.refusal = status;
    const updateId = await publish(impact);
    const refused = provider.refused;
    await (await runtime.getWorker()).scheduled({ cron: '* * * * *' });
    assert.ok(provider.refused > refused, 'the run did try the provider');
    const held = await eventuallySubscriber(() => waiting(updateId), rows => rows.length === phones.length, `HTTP ${status} keeps every text waiting`);
    assert.deepEqual(texts(impact), []);
    // The first text is now an hour old, as after a long outage or before Twilio was connected.
    await db.prepare('UPDATE sms_deliveries SET queued_at=? WHERE id=?').bind(new Date(Date.now() - 3_600_000).toISOString(), held[0].id).run();
    provider.refusal = null;
    await flush();
    await flush();
    const rows = await eventuallySubscriber(() => log(updateId), list => list.every(row => row.acceptingProvider === 'twilio' || row.outcome === 'suppressed'), 'the waiting texts settle');
    const stale = rows.find(row => row.id === held[0].id), fresh = rows.filter(row => row !== stale);
    assert.equal(stale.outcome, 'suppressed');
    assert.match(stale.latestError, /^Not sent: .*more than an hour/, 'the log tells the owner why the text was not sent');
    assert.ok(fresh.every(row => row.latestError === null));
    assert.deepEqual(texts(impact), fresh.map(row => row.destination).sort(), 'each fresh text arrives once after the outage');
  }

  // A plain server error may have come after the text went out, so it is not tried again.
  provider.refusal = 500;
  const updateId = await publish('synthetic-lamp-uncertain');
  await eventuallySubscriber(() => log(updateId), rows => rows.some(row => row.outcome === 'failed'), 'an uncertain answer is recorded as failed');
  provider.refusal = null;
  await flush();
  const settled = await eventuallySubscriber(() => log(updateId), rows => rows.every(row => row.acceptingProvider === 'twilio' || row.outcome === 'failed'), 'the other texts settle');
  assert.ok(settled.filter(row => row.outcome === 'failed').every(row => /may have been sent/.test(row.latestError)), 'the log says that the text may have arrived');
  assert.deepEqual(texts('synthetic-lamp-uncertain'), settled.filter(row => row.outcome !== 'failed').map(row => row.destination).sort(), 'an uncertain text is never sent a second time');
}
