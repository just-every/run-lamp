import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';

/** An agent cannot send a paid text. It says who that leaves out, and a person includes them from Lamp. */
export async function textCustomers({ j, call, run, write, component_id, next_update_at }) {
  const joined = new Date(Date.now() - 60_000).toISOString();
  for (const [index, minimumImpact] of [null, 'Partially unavailable'].entries()) {
    await j.db.prepare(`INSERT INTO subscribers(id,channel,sms_kind,destination,state,selection_mode,token_hash,event_kinds_json,minimum_impact,preferences_set,created_at,updated_at)
      VALUES(?,'webhook',1,?,'active','all',?,'["incidents","maintenance"]',?,1,?,?)`).bind(randomUUID(), `+1202555010${index}`, randomUUID(), minimumImpact, joined, joined).run();
  }
  const texts = async event => (await j.db.prepare('SELECT count(*) AS count FROM sms_deliveries WHERE event_id=?').bind(event).first()).count;

  const draft = await run('incidents.draft', write({ title: 'Sign-in is slow', body: 'Sign-in takes longer', affected_audience: 'Shoppers', next_update_at,
    components: [{ id: component_id, state: 'Degraded performance' }] }));
  const { id } = draft;
  const declared = await run('incidents.declare', write({ ...draft, channels: ['email'] }));
  assert.equal(declared.text_customers_not_told, 1, 'only those who chose to hear of an incident this small count');
  assert.ok(declared.text_customers_note);
  assert.equal(await texts(declared.update_id), 0);
  const untold = async () => (await j.json(`/api/app/incidents/${id}/reach`)).textCustomersNotTold;
  assert.equal(await untold(), 1, 'the owner sees the same number beside the incident');
  const send = (updateId, status) => j.json(`/api/app/incidents/${id}/texts`, 'POST', { updateId }, status);
  await send(declared.update_id, 200);
  assert.equal(await texts(declared.update_id), 1, 'a person texts them the notice they missed');
  await send(declared.update_id, 409);
  assert.equal(await texts(declared.update_id), 1);
  assert.equal(await untold(), 0);

  const at = hours => new Date(Date.now() + hours * 3_600_000).toISOString();
  const planned = await run('maintenance.schedule', write({ title: 'Mail upgrade', affected_audience: 'Shoppers', customer_impact: 'Mail is late',
    starts_at: at(2), ends_at: at(3), component_ids: [component_id] }));
  assert.equal(planned.text_customers_not_told, 2);
  assert.ok(planned.text_customers_note);
  const window = async () => (await j.json('/api/app/maintenance')).maintenance.find(row => row.id === planned.id);
  const { textCustomersLeftOut, notices: [notice] } = await window();
  assert.equal(textCustomersLeftOut, 2);
  await j.json(`/api/app/maintenance/${planned.id}/texts`, 'POST', {});
  assert.equal(await texts(notice.id), 2, 'a person sends them the notice they missed');
  assert.equal((await window()).textCustomersLeftOut, 0);
  await j.json(`/api/app/maintenance/${planned.id}/texts`, 'POST', {}, 409);
  assert.equal(await texts(notice.id), 2);
  assert.equal(errorCode(await call('maintenance.cancel', write({ id: planned.id, revision: planned.revision }))), 'paid_channel_requires_operator', 'later notices to them are a person\'s too');
}
