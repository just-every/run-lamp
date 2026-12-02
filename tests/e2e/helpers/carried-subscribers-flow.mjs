import assert from 'node:assert/strict';

/** A move-in carries the source's email subscribers across as subscribed: no confirmation mail, nothing sent at
 * import, and their next update reaches them with a working unsubscribe link. */
export async function carriedSubscribersFlow({ runtime, api, source, priorIds, notify = false }) {
  const carried = (await api('/api/app/subscribers?limit=100')).body.subscribers.filter(row => !priorIds.has(row.id) && row.channel === 'email');
  assert.ok(carried.length, `${source} carries email subscribers`);
  assert.ok(carried.every(row => row.state === 'active'), `${source} subscribers arrive subscribed`);
  const addresses = new Set(carried.map(row => row.destination));
  await runtime.tick(Date.now());
  assert.equal(runtime.messages.filter(message => message.to.some(to => addresses.has(to))).length, 0, `${source} import mails no carried subscriber, and asks none to confirm`);
  if (!notify) return;
  // The first update after the move reaches a carried subscriber, with a link that ends the subscription in one step.
  const component = (await api('/api/app/components')).body.components[0];
  const created = await api('/api/app/incidents', { title: `${source} carried subscribers hear this`, components: [{ componentId: component.id, state: 'Degraded performance', relationship: 'Primary' }] });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const incident = created.body.incident.id;
  const draft = await api(`/api/app/incidents/${incident}/draft`, { lifecycle: 'Investigating', affectedAudience: 'Customers', customerImpact: 'Requests are slow.', whatStillWorks: '', details: 'Looking into it.', nextUpdateAt: new Date(Date.now() + 3_600_000).toISOString() }, undefined, 'PUT');
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.equal((await api(`/api/app/incidents/${incident}/publish`, { channels: ['email'] })).status, 200);
  for (let pass = 0; pass < 5 && !runtime.messages.some(message => message.to.some(to => addresses.has(to))); pass++) await runtime.tick(Date.now());
  const mail = runtime.messages.find(message => message.to.some(to => addresses.has(to)));
  assert.ok(mail, `a carried ${source} subscriber gets the next update`);
  assert.doesNotMatch(mail.text, /confirm-subscription/u, 'the update asks nobody to confirm');
  const link = mail.text.match(/https?:\/\/\S+\/unsubscribe\/[^\s]+/u)?.[0];
  assert.ok(link, 'every carried subscriber gets an unsubscribe link');
  const left = await runtime.raw(link, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'text/html' }, body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' }).toString() });
  assert.ok(left.status < 400, `the unsubscribe link works (${left.status})`);
  const recipient = carried.find(row => mail.to.includes(row.destination));
  const after = (await api('/api/app/subscribers?limit=100')).body.subscribers.find(row => row.id === recipient.id);
  assert.notEqual(after?.state, 'active', 'the carried subscriber has left after one click');
}
