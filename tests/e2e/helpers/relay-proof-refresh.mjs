import assert from 'node:assert/strict';

export async function verifyRelayProofRefresh({ db, subscriberMailState, publicForm, tick, setOffline, submit }) {
  const ageObservation = minutes => db.prepare("UPDATE setup_readiness SET checked_at = ? WHERE step = 'relay-subscribers'")
    .bind(new Date(Date.now() - minutes * 60_000).toISOString()).run();
  // Pre-upgrade observations have no sender identity, even if their timestamp is recent.
  await db.prepare("UPDATE setup_readiness SET evidence_key = 'proved' WHERE step = 'relay-subscribers'").run();
  assert.equal(await subscriberMailState(), 'relay-unknown');
  await ageObservation(-60);
  assert.equal((await tick()).status, 204, 'a future timestamp cannot postpone checks indefinitely');
  assert.equal(await subscriberMailState(), 'relay-ready');

  await ageObservation(11);
  assert.equal(await subscriberMailState(), 'relay-unknown', 'proof expires even with the scheduler stopped');
  assert.equal((await submit()).status, 409);
  assert.equal((await tick()).status, 204);
  assert.equal(await subscriberMailState(), 'relay-ready');

  // A refresh is due after five minutes. Failure must invalidate even an otherwise usable observation.
  await ageObservation(6);
  assert.equal(await subscriberMailState(), 'relay-ready');
  setOffline(true);
  assert.equal((await tick()).status, 503, 'the scheduler reports the failed relay read');
  assert.equal(await subscriberMailState(), 'relay-unknown');
  assert.equal((await submit()).status, 409);
  assert.equal(await publicForm(), false, 'the failed check withdraws the signup form');

  await ageObservation(6);
  setOffline(false);
  assert.equal((await tick()).status, 204);
  assert.equal(await subscriberMailState(), 'relay-ready');
  assert.equal(await publicForm(), true);
}
