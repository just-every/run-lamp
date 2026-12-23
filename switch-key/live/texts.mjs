// What happens when the owner connects Twilio after the month: which texts go out, and how old they are.
export async function laterTexts(lamp, history) {
  const people = new Map(history.subscribers.map(row => [row.address, row.id]));
  const before = lamp.sent.length, at = lamp.now + 60_000;
  await lamp.restart({ bindings: { TWILIO_ACCOUNT_SID: 'AC' + '0'.repeat(32), TWILIO_AUTH_TOKEN: 'synthetic-lamp-twilio-1', TWILIO_FROM_NUMBER: '+12025550199' } });
  lamp.during = 'Twilio connected';
  for (let step = 0; step < 5; step++) await lamp.minute(at + step * 60_000);
  return { texts_sent_after_connecting_twilio: lamp.sent.slice(before).filter(row => row.channel === 'sms').map(row => ({ to: row.to.map(number => people.get(number) ?? number), text: row.text.replace(/https?:\/\/\S+/g, '<link>') })) };
}
