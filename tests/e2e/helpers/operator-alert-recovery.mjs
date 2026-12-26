import assert from 'node:assert/strict';
import { openStatusJourney, eventually } from './status-journey.mjs';

const teams = 'https://synthetic-lamp.webhook.office.com/maintenance';
const followUps = '/api/app/overview/follow-ups';
const minute = 60_000;

// Optional prior is the dist directory of a built 1.11.119 worktree. The
// scheduled Worker, including its D1 and provider adapters, owns all writes.
export async function alertJourney({ prior, rollback, provider = 'postmark', status = 504, interrupt = false, expire = false, secondary = false } = {}) {
  const requests = [], posts = [], accepted = new Map();
  const bindings = { MAIL_PROVIDER: provider };
  if (secondary) Object.assign(bindings, { MAIL_SECONDARY_PROVIDER: 'postmark', MAIL_SECONDARY_API_KEY: crypto.randomUUID() });
  const keyed = provider === 'resend';
  const lost = status === 504;
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  const j = await openStatusJourney({ builtWorker: true, providerEdge: async request => {
    if (request.url === teams) {
      posts.push(await request.text());
      return new Response(null, { status: posts.length === 1 ? status : 202 });
    }
    if (!['https://api.postmarkapp.com/email', 'https://api.resend.com/emails'].includes(request.url)) return;
    const body = await request.clone().text();
    const message = JSON.parse(body);
    if (!/maintenance start is due/i.test(message.Subject ?? message.subject)) return;
    const to = message.To ?? message.to[0], text = message.TextBody ?? message.text;
    const key = request.headers.get('Idempotency-Key');
    const first = !requests.some(r => r.to === to && r.text === text);
    const position = new Set(requests.map(r => r.to)).size;
    requests.push({ to, text, key, body });
    const initial = text === requests[0].text && first;
    if (initial && position === 2) return new Response(null, { status: 429 });
    if (initial && position === 1 && !lost) return new Response(null, { status });
    // Count actual HTTP requests separately from the provider's acceptances.
    const identity = key ?? requests.length;
    if (!accepted.has(identity)) accepted.set(identity, 'synthetic-receipt-' + requests.length);
    if (initial && position === 1) {
      if (interrupt) await barrier;
      return new Response(null, { status });
    }
    return Response.json(key ? { id: accepted.get(identity) } : { ErrorCode: 0, MessageID: accepted.get(identity) });
  } });
  try {
    if (prior) await j.restart({ dist: prior });
    const recipients = [(await j.json('/api/app/session')).operator.email];
    for (const name of ['Bryn', 'Cal', 'Dia']) {
      const email = name.toLowerCase() + '@example.test';
      await j.json('/api/app/operators/invite', 'POST', { email, displayName: name }, 202);
      await j.signIn(email);
      await j.signIn();
      recipients.push(email);
    }
    const component = await j.component('Synthetic maintenance service');
    const start = Date.now() + 60 * minute;
    const schedule = async (at, title) => (await j.json('/api/app/maintenance', 'POST', {
      title, affectedAudience: 'Synthetic readers', customerImpact: 'Replies may pause.',
      componentIds: [component.id], startsAt: new Date(at).toISOString(), endsAt: new Date(at + 10 * minute).toISOString(),
      autoStart: false, autoComplete: false,
    }, 201)).maintenance;
    const work = await schedule(start, 'Synthetic index update');
    const delay = expire ? 24 * 60 * minute : 6 * minute;
    const laterAt = start + delay + 30 * minute;
    const next = await schedule(laterAt, 'Synthetic catalog update');
    await j.json('/api/app/channels', 'POST', { kind: 'teams', name: 'Maintenance team', url: teams, componentIds: [], operatorAlerts: true }, 201);
    const run = async now => {
      assert.equal((await j.raw('/test/clock', { method: 'PUT', body: JSON.stringify({ now }) })).status, 204);
      await j.tick(now);
    };
    const row = () => j.db.prepare(`SELECT attempts,last_error,locked_at,failed_at,completed_at FROM notification_outbox
      WHERE kind='operator-alert' AND aggregate_id LIKE ?`).bind('maintenance-start-due/' + work.id + '/%').first();
    const counts = id => recipients.map(to => requests.filter(r => r.to === to && r.text.includes(id)).length);
    await j.restart({ bindings });
    if (secondary) await j.json('/api/app/mail-settings', 'PATCH', { secondaryProvider: 'postmark' });
    const tick = run(start).catch(error => error);
    if (interrupt) await eventually(() => requests.length, n => n === 2, 'second request reached the provider');
    else assert.equal(await tick, undefined);
    const first = counts(work.id), before = await row();
    assert.deepEqual(first, prior || interrupt ? [1, 1, 0, 0] : [1, 1, 1, 1]);
    if (interrupt) assert.ok(before.locked_at, 'restart with a live claim and no provider answer');
    if (prior && !interrupt && !keyed) assert.equal(before.last_error, 'Postmark rejected mail with ' + status + '.');
    await j.restart({ bindings, dist: 'dist' });
    release();
    await tick;
    await run(start + minute);
    assert.deepEqual(counts(work.id), first, 'neither the retry nor an expired lease is due yet');
    if (!prior && !rollback && !expire) {
      const pause = async paused => assert.equal((await j.raw('/test/effects', { method: 'PUT', body: JSON.stringify({ paused }) })).status, 204);
      await pause(true);
      await run(start + delay);
      assert.deepEqual(counts(work.id), first, 'paused effects keep even due retries silent');
      assert.deepEqual(await row(), before);
      await pause(false);
    }
    if (rollback) {
      // 1.11.119 ignores the new checkpoints and stops at the uncertain
      // ledger entry. The 429 still needs work when the fix returns.
      await j.restart({ bindings, dist: rollback });
      await run(start + delay);
      assert.deepEqual(counts(work.id), first);
      assert.match((await row()).last_error, /unconfirmed/);
      await j.restart({ bindings, dist: 'dist' });
    } else await run(start + delay);
    await run(start + delay + 6 * minute);
    const ambiguous = prior && !interrupt && lost && !keyed;
    const uncertain = expire || (lost && !keyed);
    // Older direct Resend had no local acceptance checkpoint. Its same-key
    // reconciliation can repeat an HTTP request but cannot add an acceptance.
    const expected = ambiguous ? first : [prior && keyed ? 2 : 1, !lost || (keyed && !expire) ? 2 : 1, 2, 1];
    assert.deepEqual(counts(work.id), expected);
    const after = await row();
    assert.equal(Boolean(after.failed_at), uncertain);
    assert.equal(Boolean(after.completed_at), !uncertain);
    if (ambiguous) {
      assert.equal(after.last_error, before.last_error);
      assert.equal(after.attempts, before.attempts, 'no invented attempt');
    }
    if (secondary) assert.deepEqual(requests.filter(r => !r.key).map(r => r.to), [recipients[2]], 'only a clear 429 permits failover');
    if (keyed) {
      for (const entry of requests) {
        if (!entry.key && secondary) continue;
        assert.ok(entry.key);
        assert.equal(entry.body, requests.find(r => r.to === entry.to).body);
        assert.ok(entry.key === requests.find(r => r.to === entry.to).key, 'same key for the same recipient and alert');
      }
    }
    if (expire) await j.signIn(undefined, { fresh: true });
    const rows = (await j.json(followUps)).followUps;
    const alert = rows.find(r => r.title === 'Operator alert dispatch');
    if (uncertain) {
      assert.match(alert.failure.message, ambiguous ? /operators may have been missed/i : /may have arrived/i);
      assert.match(alert.stopCondition, /attempts have stopped/i);
      assert.doesNotMatch(JSON.stringify(alert), /@example\.test|maintenance-start-due|rejected mail with/i);
    } else assert.equal(alert, undefined);
    if (!interrupt) {
      assert.equal(posts.length, lost ? 1 : 2);
      if (lost) assert.ok(rows.some(r => r.title.includes('Maintenance team') && /did not confirm/.test(r.failure?.message)));
    }
    await run(laterAt);
    assert.deepEqual(counts(next.id), [1, 1, 1, 1], 'the next alert reaches every operator');
    assert.deepEqual(counts(work.id), expected);
    assert.equal(accepted.size, ambiguous ? 6 : 8, 'one acceptance per attempted recipient and obligation');
    if (!interrupt) assert.ok(posts.at(-1).includes(next.id));
    if (prior) {
      await j.restart({ bindings, dist: prior });
      await run(laterAt + 60 * minute);
      assert.deepEqual(counts(work.id), expected, 'rollback leaves terminal work alone');
      assert.deepEqual(counts(next.id), [1, 1, 1, 1]);
      assert.deepEqual(await row(), after);
    }
    return { provider, status, interrupt, expire, secondary, first, resumed: counts(work.id), later: counts(next.id), accepted: accepted.size, uncertain };
  } finally { release(); await j.close(); }
}

// Run from the candidate checkout after building both revisions.
if (import.meta.main) {
  const prior = process.argv[2];
  assert.ok(prior, 'Pass the 1.11.119 worktree dist directory');
  for (const options of [
    {}, { interrupt: true }, { prior }, { prior, interrupt: true }, { prior, status: 503 }, { rollback: prior },
    { provider: 'resend' }, { provider: 'resend', secondary: true }, { prior, provider: 'resend' }, { provider: 'resend', expire: true },
  ]) {
    const scenario = options.prior ? 'upgrade' : options.rollback ? 'pending rollback' : 'current';
    console.log(scenario, JSON.stringify(await alertJourney(options)));
  }
}
