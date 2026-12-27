import assert from 'node:assert/strict';
import { openStatusJourney, eventually } from './status-journey.mjs';

const teams = 'https://synthetic-lamp.webhook.office.com/maintenance';
const followUps = '/api/app/overview/follow-ups';
const minute = 60_000;

// Optional prior is the dist directory of the earlier build. The
// scheduled Worker, including its D1 and provider adapters, owns all writes.
export async function alertJourney({ prior, rollback, provider = 'postmark', status = 504, interrupt = false, expire = false, secondary = false,
  replies = [200, status, 429, 200], stopEarly = false, retryBeforeUpgrade = false, resume, changeTo, interruptRecovery = false } = {}) {
  const requests = [], posts = [], accepted = new Map();
  const bindings = { MAIL_PROVIDER: provider };
  const keyed = provider === 'resend';
  const secondaryProvider = keyed ? 'postmark' : 'resend';
  if (secondary) Object.assign(bindings, { MAIL_SECONDARY_PROVIDER: secondaryProvider, MAIL_SECONDARY_API_KEY: crypto.randomUUID() });
  const lost = status === 504;
  const pauseAt = prior && !stopEarly ? 4 : 2;
  let release;
  const barrier = new Promise(resolve => { release = resolve; });
  const j = await openStatusJourney({ builtWorker: true, providerEdge: async request => {
    if (request.url === teams) {
      posts.push(await request.text());
      // Teams only retries a rate limit with a valid delay.
      if (posts.length === 1 && status === 429) return new Response(null, { status, headers: { 'Retry-After': '120' } });
      return new Response(null, { status: posts.length === 1 ? status : 202 });
    }
    const transport = {
      'https://api.postmarkapp.com/email': 'postmark',
      'https://api.resend.com/emails': 'resend',
      'https://api.sendgrid.com/v3/mail/send': 'sendgrid',
    }[request.url];
    if (!transport) return;
    const body = await request.clone().text();
    const message = JSON.parse(body);
    if (!/maintenance start is due/i.test(message.Subject ?? message.subject)) return;
    const to = message.To ?? message.to?.[0] ?? message.personalizations[0].to[0].email;
    const text = message.TextBody ?? message.text ?? message.content.find(part => part.type === 'text/plain').value;
    const key = request.headers.get('Idempotency-Key');
    const first = !requests.some(r => r.to === to && r.text === text);
    const position = new Set(requests.map(r => r.to)).size;
    requests.push({ to, text, key, body, transport });
    const initial = text === requests[0].text && first;
    // On a second .120 pass the refused address succeeds, while a new
    // refusal hides the lost answer for the only address still missing.
    const code = initial ? replies[position] : retryBeforeUpgrade && requests.length === 6 ? 429 : 200;
    if (code === 429 || code === 503) return new Response(null, { status: code });
    // Count actual HTTP requests separately from the provider's acceptances.
    const identity = key ?? requests.length;
    if (!accepted.has(identity)) accepted.set(identity, { to, id: 'synthetic-receipt-' + requests.length });
    if (initial && interrupt && position + 1 === pauseAt) await barrier;
    if (interruptRecovery && requests.length === 5) await barrier;
    if (code === 504) return new Response(null, { status: code });
    const { id } = accepted.get(identity);
    if (transport === 'sendgrid') return new Response(null, { status: 202, headers: { 'x-message-id': id } });
    return Response.json(key ? { id } : { ErrorCode: 0, MessageID: id });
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
    const row = () => j.db.prepare(`SELECT attempts,last_error,locked_at,failed_at,completed_at,available_at,
      json_type(payload_json,'$.alertProgress') AS progress FROM notification_outbox
      WHERE kind='operator-alert' AND aggregate_id LIKE ?`).bind('maintenance-start-due/' + work.id + '/%').first();
    const claims = async () => (await j.db.prepare("SELECT state,provider_receipt FROM mail_send_ledger ORDER BY id").all()).results;
    const acceptances = () => recipients.map(to => [...accepted.values()].filter(r => r.to === to).length);
    const counts = id => recipients.map(to => requests.filter(r => r.to === to && r.text.includes(id)).length);
    await j.restart({ bindings });
    if (secondary) await j.json('/api/app/mail-settings', 'PATCH', { secondaryProvider });
    const tick = run(start).catch(error => error);
    if (interrupt) await eventually(() => requests.length, n => n === pauseAt, 'request reached the provider');
    else assert.equal(await tick, undefined);
    if (retryBeforeUpgrade) {
      await run(start + 2 * minute);
      assert.equal(posts.length, 2, '1.11.120 also retried Teams before the upgrade');
    }
    const first = counts(work.id), before = await row();
    const initial = acceptances(), ledger = await claims();
    if (retryBeforeUpgrade) {
      assert.deepEqual(first, [1, 2, 2, 1]);
      assert.deepEqual(initial, [1, 1, 1, 1]);
    } else {
      assert.deepEqual(first, stopEarly || (interrupt && !prior) ? [1, 1, 0, 0] : [1, 1, 1, 1]);
      assert.deepEqual(initial, first.map((count, i) => [200, 504].includes(replies[i]) ? count : 0));
    }
    if (interrupt) assert.ok(before.locked_at, 'restart with a live claim and no provider answer');
    if (prior) {
      assert.equal(before.progress, null);
      assert.equal(before.attempts, interrupt ? 0 : retryBeforeUpgrade ? 2 : 1);
      if (interrupt) assert.equal(before.last_error, null);
      else if (provider === 'sendgrid') assert.equal(before.last_error, 'SendGrid rate limit rejected the request.');
      else if (!keyed) assert.equal(before.last_error, 'Postmark rejected mail with ' + replies.find(code => code !== 200) + '.');
      if (!keyed) assert.deepEqual(ledger.map(r => r.state).sort(), retryBeforeUpgrade
        ? ['accepted', 'accepted', 'accepted'] : replies.slice(0, requests.length)
        .flatMap((code, i) => interrupt && i + 1 === pauseAt ? ['sending'] : code === 200 ? ['accepted'] : []));
    }
    if (changeTo && !interruptRecovery) bindings.MAIL_PROVIDER = changeTo;
    await j.restart({ bindings, dist: 'dist' });
    if (!interruptRecovery) release();
    await tick;
    await run(start + (retryBeforeUpgrade ? 3 : 1) * minute);
    assert.deepEqual(counts(work.id), first, 'neither the retry nor an expired lease is due yet');
    if (!prior && !rollback && !expire) {
      const pause = async paused => assert.equal((await j.raw('/test/effects', { method: 'PUT', body: JSON.stringify({ paused }) })).status, 204);
      await pause(true);
      await run(start + delay);
      assert.deepEqual(counts(work.id), first, 'paused effects keep even due retries silent');
      assert.deepEqual(await row(), before);
      await pause(false);
    }
    if (interruptRecovery) {
      // Interrupt the first same-key replay. The remaining legacy gaps have
      // already been checkpointed but have not been reconciled yet.
      const recovery = run(start + delay).catch(error => error);
      await eventually(() => requests.length, n => n === 5, 'first same-key replay');
      assert.ok((await row()).locked_at);
      bindings.MAIL_PROVIDER = changeTo;
      await j.restart({ bindings });
      release();
      await recovery;
    } else if (rollback) {
      // 1.11.119 ignores the new checkpoints and stops at the uncertain
      // ledger entry. The 429 still needs work when the fix returns.
      await j.restart({ bindings, dist: rollback });
      await run(start + delay);
      assert.deepEqual(counts(work.id), first);
      assert.match((await row()).last_error, /unconfirmed/);
      await j.restart({ bindings, dist: 'dist' });
    } else await run(start + delay);
    await run(start + delay + 6 * minute);
    const ambiguous = Boolean(prior && !resume);
    const uncertain = prior ? ambiguous || interruptRecovery : expire || (lost && !keyed);
    // Older direct Resend had no local acceptance checkpoint. Its same-key
    // reconciliation can repeat an HTTP request but cannot add an acceptance.
    const expected = prior ? resume ?? first : [1, !lost || (keyed && !expire) ? 2 : 1, 2, 1];
    assert.deepEqual(counts(work.id), expected);
    const after = await row();
    assert.equal(Boolean(after.failed_at), uncertain);
    assert.equal(Boolean(after.completed_at), !uncertain);
    if (ambiguous) {
      assert.equal(after.last_error, before.last_error);
      assert.equal(after.available_at, before.available_at);
      assert.equal(after.progress, null);
      assert.deepEqual(await claims(), ledger);
      assert.deepEqual(acceptances(), initial);
      assert.equal(after.attempts, before.attempts, 'no invented attempt');
    }
    const acceptedByOperator = acceptances();
    assert.deepEqual(acceptedByOperator, ambiguous || interruptRecovery ? initial : [1, 1, 1, 1]);
    if (secondary) assert.deepEqual(requests.filter(r => Boolean(r.key) !== keyed).map(r => r.to),
      ambiguous ? [] : [recipients[replies.indexOf(429)]], 'only an identifiable 429 permits failover');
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
      // Name each operator's own result. Never show an acceptance the provider
      // did not give, nor invent a refusal when the evidence cannot tell.
      const results = alert.operatorMail.map(r => r.status);
      assert.deepEqual(alert.operatorMail.slice(1).map(r => r.displayName), ['Bryn', 'Cal', 'Dia']);
      results.forEach((state, i) => state === 'accepted' ? assert.equal(acceptedByOperator[i], 1) : assert.match(state, /^un(certain|known)$/));
      if (!prior && !expire) assert.deepEqual(results, replies.map(code => code === 504 ? 'uncertain' : 'accepted'));
    } else assert.equal(alert, undefined);
    if (!interrupt) {
      const unconfirmed = lost && !retryBeforeUpgrade;
      assert.equal(posts.length, unconfirmed ? 1 : 2);
      assert.equal(rows.some(r => r.title.includes('Maintenance team') && /did not confirm/.test(r.failure?.message)), unconfirmed);
    }
    await run(laterAt);
    assert.deepEqual(counts(next.id), [1, 1, 1, 1], 'the next alert reaches every operator');
    assert.deepEqual(counts(work.id), expected);
    assert.deepEqual(acceptances(), acceptedByOperator.map(n => n + 1), 'one new acceptance per operator');
    if (changeTo) assert.ok(requests.slice(-4).every(r => r.transport === changeTo), 'new alert uses the replacement provider');
    if (!interrupt) assert.ok(posts.at(-1).includes(next.id));
    if (prior) {
      await j.restart({ bindings, dist: prior });
      await run(laterAt + 60 * minute);
      assert.deepEqual(counts(work.id), expected, 'rollback leaves terminal work alone');
      assert.deepEqual(counts(next.id), [1, 1, 1, 1]);
      assert.deepEqual(await row(), after);
    }
    return { provider, changeTo, replies, interrupt, interruptRecovery, expire, secondary, first, resumed: counts(work.id),
      acceptedByOperator, missed: acceptedByOperator.filter(n => !n).length, later: counts(next.id), acceptedIncludingLater: accepted.size, uncertain };
  } finally { release(); await j.close(); }
}

// Run from the candidate checkout after building the previous releases.
if (import.meta.main) {
  const [, , previous, prior] = process.argv;
  assert.ok(previous, 'Pass the 1.11.119 worktree dist directory');
  const stopped = { prior: previous, stopEarly: true };
  for (const options of [
    {}, { interrupt: true }, stopped, { ...stopped, interrupt: true }, { ...stopped, status: 503 }, { rollback: previous },
    { prior: previous, replies: [200, 200, 200, 503], resume: [1, 1, 1, 2] },
    { provider: 'resend' }, { provider: 'resend', secondary: true }, { ...stopped, provider: 'resend', resume: [2, 2, 2, 1] },
    { provider: 'resend', expire: true },
  ]) console.log('1.11.119 / current', JSON.stringify(await alertJourney(options)));
  if (prior) {
    const mixed = { prior, replies: [200, 429, 504, 200] };
    const refusal = { prior, replies: [200, 429, 200, 200], resume: [1, 2, 1, 1] };
    for (const options of [
      mixed, { prior }, { ...mixed, interrupt: true }, { ...mixed, retryBeforeUpgrade: true },
      { ...mixed, changeTo: 'resend' },
      { ...mixed, provider: 'resend', changeTo: 'sendgrid' },
      // The same empty ledger is safe when SendGrid itself refused all four.
      { prior, provider: 'sendgrid', status: 429, replies: [429, 429, 429, 429], resume: [2, 2, 2, 2] },
      { ...mixed, provider: 'resend', interruptRecovery: true, changeTo: 'postmark', resume: [2, 1, 1, 1] },
      { prior, replies: [200, 429, 429, 200] },
      // Same surviving evidence as 1.11.119 stopping at the 503 above.
      { prior, replies: [200, 503, 504, 503] },
      refusal, { ...mixed, secondary: true }, { ...refusal, secondary: true },
      { ...mixed, provider: 'resend', resume: [2, 2, 2, 2] }, { ...mixed, provider: 'resend', expire: true },
    ]) console.log('1.11.120', JSON.stringify(await alertJourney(options)));
  }
}
