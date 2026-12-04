import assert from 'node:assert/strict';
import { eventually } from './status-journey.mjs';

// Let the real scheduler claim the same deliveries after changing the sender.
// Age only the synthetic attempt and its outbox deadline to avoid a two-minute wait.
export async function frozenRelayRetry({ receiver, install, api, maintenanceInput, calls, reader, setBusy }) {
  setBusy(true);
  const rows = [];
  for (const historical of [false, true]) {
    const { maintenance } = await api('/api/app/maintenance', { ...maintenanceInput, title: 'Recorder retry ' + historical }, 201);
    await receiver.tick();
    const read = async () => (await receiver.database()).prepare(
      'SELECT id,outcome,mail_payload_json AS payload,notification_event_id AS event FROM notification_deliveries WHERE maintenance_id=?'
    ).bind(maintenance.id).first();
    const row = await eventually(read, value => value?.payload && value.outcome === 'queued', 'relay refusal froze the queued notice');
    const db = await receiver.database();
    const attempt = await eventually(() => db.prepare(
      'SELECT error,provider_message_id AS receipt FROM notification_delivery_attempts WHERE delivery_id=?'
    ).bind(row.id).first(), value => Boolean(value?.error), '429 recorded against the queued delivery');
    assert.equal(attempt.receipt, null);
    assert.ok(calls.some(call => call.url.endsWith('/subscribers/send') && call.body.to === reader && call.body.subject.includes('Recorder retry ' + historical)));
    if (historical) {
      const { relayIdentity, relayFrozenAt, ...message } = JSON.parse(row.payload);
      assert.ok(relayIdentity && relayFrozenAt);
      // This is the exact flat shape stored by the previous release.
      await db.prepare('UPDATE notification_deliveries SET mail_payload_json=? WHERE id=?')
        .bind(JSON.stringify({ ...message, frozenAt: relayFrozenAt }), row.id).run();
    }
    rows.push(row);
  }
  setBusy(false);
  const direct = { ...install, bindings: { ...install.bindings, MAIL_PROVIDER: 'resend', MAIL_RECIPIENTS: 'any',
    MAIL_PROVIDER_API_KEY: 'synthetic-direct-recorder', MAIL_FROM_ADDRESS: 'direct@example.test' } };
  await receiver.use(direct, direct);
  const db = await receiver.database();
  const past = new Date(Date.now() - 180_000).toISOString();
  for (const row of rows) {
    await db.prepare('UPDATE notification_delivery_attempts SET attempted_at=? WHERE delivery_id=?').bind(past, row.id).run();
    await db.prepare("UPDATE notification_outbox SET available_at=? WHERE kind='delivery-dispatch' AND aggregate_id=?").bind(past, row.event).run();
  }
  const before = calls.length;
  await receiver.tick();
  for (const row of rows) {
    await eventually(() => db.prepare('SELECT outcome FROM notification_deliveries WHERE id=?').bind(row.id).first('outcome'),
      outcome => outcome === 'suppressed', 'the incompatible retry is terminally suppressed');
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM notification_delivery_attempts WHERE delivery_id=? AND provider_message_id IS NOT NULL')
      .bind(row.id).first('n'), 0);
  }
  assert.deepEqual(calls.slice(before), [], 'no subscriber data left the installation during either retry');
  return { relay429: 2, suppressed: 2, directSubmissions: 0, providerReceipts: 0 };
}
