import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { incidentSubscriberFiles } from './helpers/incident-subscriber-import-flow.mjs';
import { csvMoveInFlow } from './helpers/csv-move-in-flow.mjs';
import { openStatusJourney } from './helpers/status-journey.mjs';
import { moveInDoor, notificationActivity, assertNoNewNotifications } from '../helpers/import-notifications.mjs';

const relayOrigin = 'https://carry.example.test';
const counts = (carried = 0, already_confirmed = 0, skipped_invalid = 0, skipped_left = 0, skipped_duplicate = 0) =>
  ({ carried, already_confirmed, skipped_invalid, skipped_left, skipped_duplicate });
const refusal = (status, code, headers) => Response.json({ code, message: 'private diagnostic from relay' }, { status, headers });

function saved(source) {
  const directory = `tests/fixtures/${source}/${source === 'sorry' ? 'authenticated' : 'small'}`;
  return readdirSync(directory).map(name => ({ name, text: readFileSync(`${directory}/${name}`, 'utf8') }));
}

function statuspageFiles(size) {
  const files = saved('statuspage').filter(file => ['page.json', 'page-access-groups.json', 'components.json'].includes(file.name));
  const subscribers = Array.from({ length: size }, (_, i) => ({
    id: `source-${i}`, mode: 'email', email: `carry-${i}@example.test`, components: [],
  }));
  subscribers.push({ id: 'quarantined', mode: 'email', email: 'quarantined@example.test', quarantined_at: '2026-01-03T00:00:00Z' });
  files.push({ name: 'subscribers.json', text: JSON.stringify(subscribers) });
  return files;
}

async function openCarry({ configured = true, clock = false, builtWorker = false } = {}) {
  const key = randomUUID(), calls = [];
  let answer;
  const runtime = await openStatusJourney({
    ...(builtWorker ? { builtWorker: true, pageHost: 'localhost' } : {}),
    ...(clock ? { workerEntry: 'tests/e2e/helpers/automation-clock-worker.ts' } : {}),
    extraBindings: configured ? { MAIL_RELAY_URL: relayOrigin + '/api/managed-mail/send', MAIL_API_KEY: key } : {},
    async providerEdge(request) {
      if (new URL(request.url).origin !== relayOrigin) return;
      const body = await request.json();
      calls.push({ path: new URL(request.url).pathname, verb: request.method,
        authorized: request.headers.get('Authorization') === `Bearer ${key}`, body });
      return answer ? answer(body) : refusal(503, 'unexpected_call');
    },
  });
  let completed;
  async function send(path, body, headers) {
    const response = await runtime.api(path, { headers, ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) });
    if (path === '/api/operator/import/apply' && response.body?.job?.state === 'completed') completed = response.body;
    return response;
  }
  const door = moveInDoor(send);
  const local = async () => (await runtime.db.prepare(`SELECT s.id,s.destination,s.state,i.destination AS incident_email
    FROM subscribers s LEFT JOIN incident_subscriptions i ON i.subscriber_id=s.id ORDER BY s.id`).all()).results;
  const quiet = await notificationActivity(runtime), sentAtStart = runtime.messages.length;
  async function apply(source, files, expectedSource = source, relayCalled = configured) {
    const previous = new Set((await local()).map(row => row.id)), start = calls.length;
    const reviewed = await door.preview({ source, files, pageId: 'synthpage01', publicAccessAcknowledged: true });
    assert.equal(reviewed.status, 200, reviewed.body.error);
    assert.equal(calls.length, start, 'dry run never calls the carry door');
    const applied = await door.apply(reviewed.body);
    assert.equal(applied.status, 200, applied.body.error);
    assert.equal(applied.body.job.state, 'completed');
    assert.equal(completed.job.id, applied.body.job.id);
    assert.deepEqual(completed.subscriberCarry, applied.body.report.subscriberCarry, 'the final apply response and the saved report agree');
    const moved = (await local()).filter(row => !previous.has(row.id));
    assert.ok(moved.length > 0 && moved.every(row => row.state === 'active'), 'all carried rows arrive active');
    const requests = calls.slice(start);
    if (relayCalled) {
      assert.ok(requests.length > 0, 'applying an active import calls the configured relay');
      for (const { path, verb, authorized, body } of requests) {
        assert.equal(path, '/api/managed-mail/subscribers/carry');
        assert.equal(verb, 'POST');
        assert.ok(authorized, 'request bears the configured sender credential');
        assert.deepEqual(Object.keys(body).sort(), ['emails', 'list', 'source']);
        assert.equal(body.list, 'updates');
        assert.equal(body.source, expectedSource);
        assert.ok(body.emails.length > 0 && body.emails.length <= 1000);
      }
      assert.deepEqual(requests.flatMap(request => request.body.emails).sort(), moved.map(row => row.incident_email ?? row.destination).sort(),
        'only email addresses that came across active in this move reach the relay');
    } else assert.equal(requests.length, 0, 'no relay call');
    return { result: applied.body, reviewed: reviewed.body, moved };
  }
  async function report(result, t) {
    const start = calls.length, fresh = await door.read(result.job.id);
    assert.equal(fresh.status, 200);
    const value = fresh.body.report.subscriberCarry;
    assert.deepEqual(value, result.report.subscriberCarry, 'Move in retains the exact outcome across reads');
    assert.equal(calls.length, start, 'opening the saved report never retries a call');
    assert.ok(value && value.message.trim(), 'saved report names the outcome');
    const serialized = JSON.stringify(value);
    assert.ok(!serialized.includes(key) && !serialized.includes('@') && !serialized.includes('private diagnostic'), 'report contains only safe status and counts');
    t.diagnostic(`${value.message} | ${JSON.stringify(value.counts)} | remaining ${value.remaining}`);
    return value;
  }
  async function close() {
    try {
      await assertNoNewNotifications(runtime, quiet);
      assert.equal(runtime.messages.length, sentAtStart, 'carry and retry send no mail');
    } finally { await runtime.close(); }
  }
  return { runtime, door, apply, report, local, calls, close,
    answer(response) { answer = response; },
    retry(id) { return send(`/api/app/statuspage-import/jobs/${id}/retry-carry`, {}); },
  };
}

test('MOVE-013 — Move in carries locally with no mail relay configured', async t => {
  const flow = await openCarry({ configured: false });
  try {
    const { result, moved } = await flow.apply('statuspage', statuspageFiles(2));
    const report = await flow.report(result, t);
    assert.equal(report.message, 'No mail relay was configured for this move. 2 subscribers were carried in Lamp only.');
    assert.equal(moved.length, 2);
    assert.equal(report.retryable, false);
  } finally { await flow.close(); }
});

test('MOVE-013 — owner can reconcile the platform carry counts, permission, source and suspension from Move in', { timeout: 180_000 }, async t => {
  const flow = await openCarry({ builtWorker: true });
  try {
    const accepted = counts(2, 1, 1, 1, 1);
    flow.answer(() => Response.json(accepted));
    const files = incidentSubscriberFiles(saved('statuspage'));
    const pageList = files.find(file => file.name === 'subscribers.json');
    const base = JSON.parse(pageList.text);
    pageList.text = JSON.stringify([...base, ...Array.from({ length: 4 }, (_, i) => ({
      id: `also-${i}`, mode: 'email', email: `also-${i}@example.test`, components: [],
    }))]);
    const first = await flow.apply('statuspage', files);
    const follower = first.moved.find(row => row.incident_email);
    assert.equal(follower?.incident_email, 'synthetic-lamp-import-follower@example.test');
    assert.match(follower.destination, /^incident:/, 'the incident follower has a private native routing identity');
    const posted = flow.calls.flatMap(call => call.body.emails);
    assert.equal(posted.filter(email => email === follower.incident_email).length, 2, 'the page and incident subscription sharing an email both have source evidence');
    assert.ok(!posted.includes(follower.destination));
    const success = await flow.report(first.result, t);
    assert.deepEqual(success.counts, accepted);
    assert.equal(success.remaining, 0);
    const completeCalls = flow.calls.length;
    const replayed = await flow.door.door('statuspage', 'apply', { planId: first.reviewed.planId, reviewedFingerprint: first.reviewed.fingerprint });
    assert.equal(replayed.status, 200);
    assert.equal(replayed.body.job.id, first.result.job.id);
    assert.deepEqual(replayed.body.subscriberCarry, success);
    assert.equal(flow.calls.length, completeCalls, 'replaying a completed carry never submits again');

    flow.answer(() => refusal(403, 'agent_action_not_granted'));
    const denied = await flow.apply('betterstack', saved('betterstack'), 'better-stack');
    const permission = await flow.report(denied.result, t);
    assert.equal(permission.code, 'agent_action_not_granted');
    assert.match(permission.message, /tick [“"]Move data in[”"].*retry/i);
    assert.ok(!permission.message.includes('\n'));
    assert.deepEqual(permission.counts, counts());
    assert.equal(permission.remaining, denied.moved.length);
    assert.equal(permission.retryable, true);

    const beforeRetry = await flow.local();
    const failures = [permission.message];
    for (const [answer, code, wording] of [
      [() => refusal(503, 'private_relay_error'), 'relay_http_error', /503/],
      [() => Response.json(counts()), 'carry_counts_invalid', /invalid.*counts/i],
    ]) {
      flow.answer(answer);
      const response = await flow.retry(denied.result.job.id);
      assert.equal(response.status, 200, response.body.error);
      const failed = await flow.report(response.body, t);
      assert.equal(failed.code, code);
      assert.match(failed.message, wording);
      failures.push(failed.message);
      assert.equal(failed.remaining, denied.moved.length);
      assert.deepEqual(failed.counts, counts());
    }
    const beforeCalls = flow.calls.length;
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    flow.answer(async body => {
      entered.resolve();
      await release.promise;
      return Response.json(counts(body.emails.length));
    });
    const pending = flow.retry(denied.result.job.id);
    try {
      await Promise.race([entered.promise, pending.then(() => assert.fail('The retry returned before reaching the relay.'))]);
      const concurrent = await flow.retry(denied.result.job.id);
      assert.equal(concurrent.status, 200, concurrent.body.error);
      assert.match(concurrent.body.report.subscriberCarry.message, /in progress/i);
      assert.equal(flow.calls.length, beforeCalls + 1, 'two simultaneous retries share one outbound batch');
    } finally { release.resolve(); }
    const retried = await pending;
    assert.equal(retried.status, 200, retried.body.error);
    const granted = await flow.report(retried.body, t);
    assert.deepEqual(granted.failures, failures.map(message => ({ message, remaining: denied.moved.length })));
    assert.deepEqual(granted.counts, counts(denied.moved.length));
    assert.equal(granted.remaining, 0);
    assert.equal(flow.calls.length, beforeCalls + 1);
    assert.deepEqual(flow.calls.at(-1).body, flow.calls.at(-2).body);
    assert.deepEqual(await flow.local(), beforeRetry);

    for (const [source, status, code, wording] of [
      ['instatus', 400, 'subscriber_carry_source_invalid', /source.*400|400.*source/i],
      ['sorry', 403, 'business_mail_carried_suspended', /suspended.*403|403.*suspended/i],
    ]) {
      flow.answer(() => refusal(status, code));
      const { result, moved } = await flow.apply(source, saved(source));
      const failure = await flow.report(result, t);
      assert.equal(failure.code, code);
      assert.match(failure.message, wording);
      assert.deepEqual(failure.counts, counts());
      assert.equal(failure.remaining, moved.length);
    }
    await csvMoveInFlow(flow, t);
    assert.ok((await flow.local()).every(row => row.state === 'active'), 'no relay response marks anyone gone or left');
  } finally { await flow.close(); }
});

test('MOVE-013 — a quota between batches retains progress and honours Retry-After across Worker restarts', { timeout: 600_000 }, async t => {
  const flow = await openCarry({ clock: true });
  try {
    const start = Date.now() + 60_000, delay = 3_600;
    const clock = async now => {
      const response = await flow.runtime.raw('/test/clock', { method: 'PUT', body: JSON.stringify({ now }) });
      assert.equal(response.status, 204);
    };
    await clock(start);
    flow.answer(body => flow.calls.length === 1 ? Response.json(counts(body.emails.length)) : refusal(429, 'subscriber_carry_limit', { 'Retry-After': String(delay) }));
    const size = 1003;
    const { result, moved } = await flow.apply('statuspage', statuspageFiles(size));
    assert.equal(moved.length, size);
    assert.deepEqual(flow.calls.map(call => call.body.emails.length), [1000, 3]);
    const limited = await flow.report(result, t);
    assert.equal(limited.code, 'subscriber_carry_limit');
    assert.deepEqual(limited.counts, counts(1000));
    assert.equal(limited.remaining, 3);
    assert.equal(limited.retryAt, new Date(start + delay * 1_000).toISOString());
    assert.match(limited.message, /429/);
    assert.ok(limited.message.includes(limited.retryAt));

    const next = await flow.apply('csv', [{ name: 'subscribers.csv', text: 'email\nother-move@example.test\nleaving@example.test\n' }], 'csv', false);
    const nextLimit = await flow.report(next.result, t);
    assert.equal(nextLimit.code, 'subscriber_carry_limit');
    assert.deepEqual(nextLimit.counts, counts());
    assert.equal(nextLimit.remaining, 2);
    assert.equal(nextLimit.retryAt, limited.retryAt, 'the known Business quota also holds a second move from a different source');
    // Record a local opt-out while this second import is waiting for the Business quota.
    const optedOut = next.moved.find(row => row.destination === 'leaving@example.test');
    const stopped = await flow.runtime.db.prepare("UPDATE subscribers SET state='deactivated',deactivation_reason='unsubscribed' WHERE id=? RETURNING id,state")
      .bind(optedOut.id).first();
    assert.deepEqual(stopped, { id: optedOut.id, state: 'deactivated' });
    const beforeRetry = await flow.local();
    assert.ok(beforeRetry.every(row => row.state === (row.id === optedOut.id ? 'deactivated' : 'active')));
    await flow.runtime.restart();
    await clock(start + delay * 1_000 - 1);
    await flow.retry(result.job.id);
    assert.equal(flow.calls.length, 2, 'before Retry-After, including after restart, no request leaves Lamp');
    assert.deepEqual((await flow.door.read(result.job.id)).body.report.subscriberCarry, limited);
    await clock(start + delay * 1_000);
    flow.answer(() => Response.json(counts(2, 1)));
    const resumed = await flow.retry(result.job.id);
    assert.equal(resumed.status, 200, resumed.body.error);
    assert.deepEqual(flow.calls[2].body, flow.calls[1].body, 'only the three unaccounted addresses are resubmitted');
    const done = await flow.report(resumed.body, t);
    assert.deepEqual(done.counts, counts(1002, 1));
    assert.equal(done.remaining, 0);
    flow.answer(body => Response.json(counts(body.emails.length)));
    const nextDone = await flow.retry(next.result.job.id);
    assert.equal(nextDone.status, 200, nextDone.body.error);
    assert.deepEqual(flow.calls[3].body, { list: 'updates', source: 'csv', emails: ['other-move@example.test'] });
    assert.deepEqual((await flow.report(nextDone.body, t)).counts, counts(1));
    assert.deepEqual(await flow.local(), beforeRetry);
  } finally { await flow.close(); }
});
