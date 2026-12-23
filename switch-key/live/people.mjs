// Subscribers who come and go during the month, through Lamp's own public form and links.
import { submitPublicSubscription } from '../../tests/e2e/helpers/public-subscribe-request.mjs';

const same = (mail, address) => mail.channel === 'email' && mail.to.some(to => to.toLowerCase() === address.toLowerCase());

export async function join(lamp, person, component) {
  const before = lamp.sent.length, start = lamp.now;
  const form = new URLSearchParams({ email: person.address });
  for (const id of person.components) form.append('componentId', component.get(id));
  const answer = await submitPublicSubscription(lamp.raw, lamp.publicOrigin + '/subscribe', { method: 'POST', body: form }, { waitForChallenge: wait => lamp.setClock(start + wait) });
  if (answer.status !== 202) throw new Error(`${person.id} could not subscribe: ${await answer.text()}`);
  let mail;
  for (let round = 0; round < 100 && !mail; round++) {
    await lamp.settle();
    mail = lamp.sent.slice(before).find(row => same(row, person.address));
  }
  await lamp.keepAlive();
  const confirmed = await lamp.raw(mail.text.match(/https?:\/\/\S+\/confirm-subscription\/\S+/)[0]);
  if (confirmed.status !== 200) throw new Error(`${person.id} could not confirm: ${await confirmed.text()}`);
}

/** One click on the unsubscribe button of the last notice they got. */
export async function leave(lamp, person) {
  const mail = lamp.sent.findLast(row => same(row, person.address) && row.headers?.['List-Unsubscribe']);
  const link = mail.headers['List-Unsubscribe'].match(/<(https:[^>]+)>/)[1];
  const answer = await lamp.raw(link, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
  if (answer.status !== 200) throw new Error(`${person.id} could not leave: ${await answer.text()}`);
}
