import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Hono } from 'hono';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { visibleText } from '../helpers/visible-text.mjs';

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('wrangler'))('esbuild');
const prior = 'bb3658b109a9df26b3b13c951905dcdaa573708b';
const endpoint = '/api/app/overview/follow-ups';
const names = ['Ari', 'Bryn', 'Cal', 'Dia'];
const recipients = names.map(name => name.toLowerCase() + '@example.test');

// Run both dispatchers against the same migrated SQLite database. Only the
// D1 interface and fetch are substituted. No Worker build or network needed.
function database(sqlite) {
  for (const dir of ['migrations/core', 'migrations/ext']) for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(dir + '/' + file, 'utf8'));
  }
  return {
    prepare(sql) {
      const statement = sqlite.prepare(sql);
      const bind = (...args) => ({
        async all() { return { results: statement.all(...args) }; },
        async raw() { return statement.all(...args).map(Object.values); },
        async first() { return statement.get(...args) ?? null; },
        async run() { return { meta: statement.run(...args) }; },
      });
      return { bind, ...bind() };
    },
    batch: statements => Promise.all(statements.map(s => s.all())),
  };
}

async function load(revision) {
  const { outputFiles } = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      export { createDeliveriesService } from './src/core/features/deliveries/service';
      export { createDeliveryRepository } from './src/core/features/deliveries/repository';
      export { createMailSendRepository } from './src/core/platform/mail/repository';
      export { PostmarkMailSender } from './src/core/platform/mail/postmark';
      ${revision ? '' : `
        export { registerFollowUpRoutes } from './src/core/features/overview/follow-ups/routes';
        export { FollowUps } from './src/core/features/overview/ui/follow-ups';
        export { AppDataContext } from './src/core/app/client/ui/api';
        export { PageTimezoneContext } from './src/core/app/client/ui/timezone';
      `}` },
    platform: 'node', format: 'cjs', bundle: true, packages: 'external', write: false,
    plugins: revision ? [{ name: 'previous-dispatch', setup(builder) {
      builder.onLoad({ filter: /\/src\/core\/(features\/deliveries|platform\/mail|shared)\/[^/]+\.ts$/ }, args => ({
        contents: execFileSync('git', ['show', revision + ':' + relative(process.cwd(), args.path)], { encoding: 'utf8' }), loader: 'ts',
      }));
    } }] : [],
  });
  const evaluate = new Function('module', 'require', 'fetch', outputFiles[0].text);
  return (DB, fetch) => {
    const module = { exports: {} };
    evaluate(module, specifier => specifier === 'cloudflare:workers' ? { env: { DB } } : require(specifier), fetch);
    return module.exports;
  };
}

const current = await load();
const previous = await load(prior);

function addOperators(sqlite) {
  for (const [i, name] of names.entries()) {
    sqlite.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES (?,?,?,'member','active',0)")
      .run('operator-' + i, recipients[i], name);
  }
}

async function readOverview(app, DB, lamp) {
  const response = await app.request(endpoint, {}, { DB });
  assert.equal(response.status, 200);
  const data = await response.json();
  const html = renderToStaticMarkup(createElement(lamp.PageTimezoneContext.Provider, { value: 'UTC' },
    createElement(lamp.AppDataContext.Provider, { value: { [endpoint]: { data } } }, createElement(lamp.FollowUps))));
  assert.doesNotMatch(JSON.stringify(data) + html, /@|private-|rejected mail with|Retry notification|resend/i);
  return { followUps: data.followUps, text: visibleText(html) };
}

for (const upgrade of [false, true]) for (const interrupt of [false, true]) for (const middle of [[429, 504], [504, 429]]) {
  test(`Operator follow-up after ${upgrade ? 'upgrade' : 'fresh dispatch'} with B/C ${middle}, ${interrupt ? 'interrupted' : 'scheduled retry'}`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T12:00:00Z') });
    const sqlite = new DatabaseSync(':memory:');
    t.after(() => sqlite.close());
    const DB = database(sqlite);
    addOperators(sqlite);
    const calls = [], accepted = [];
    const mailEdge = async (_, { body }) => {
      const { To } = JSON.parse(body);
      const status = calls.includes(To) ? 200 : [200, ...middle, 200][recipients.indexOf(To)];
      calls.push(To);
      if (status !== 429) accepted.push(To);
      return status === 200 ? Response.json({ ErrorCode: 0, MessageID: 'private-receipt-' + calls.length }) : new Response(null, { status });
    };
    const lamp = current(DB, mailEdge);
    const origin = 'https://lamp.example.test';
    function deliveries(version, stopBeforeSettlement = false) {
      const sends = version.createMailSendRepository(DB);
      const configuration = { fromAddress: 'desk@example.test', apiKey: 'unused' };
      const repository = version.createDeliveryRepository(DB, { provider: 'postmark', receipts: [] });
      if (stopBeforeSettlement) repository.retryOutbox = async () => { throw new Error('simulated interruption'); };
      return version.createDeliveriesService(repository, {
        sends, mail: new version.PostmarkMailSender(configuration, sends), fromAddress: configuration.fromAddress, appOrigin: origin,
      });
    }
    const first = deliveries(upgrade ? previous(DB, mailEdge) : lamp, interrupt);
    await first.queueOperatorAlert({ eventId: 'private-event', title: 'private-subject', text: 'private-body', recipients });
    if (interrupt) await assert.rejects(first.dispatchDue(origin), /simulated interruption/);
    else await first.dispatchDue(origin);
    assert.deepEqual(calls, recipients);
    const outbox = () => sqlite.prepare('SELECT * FROM notification_outbox').get();
    assert.equal(outbox().attempts, interrupt ? 0 : 1);
    assert.equal(Boolean(outbox().locked_at), interrupt);
    if (interrupt) assert.equal(outbox().last_error, null);
    else if (upgrade) assert.equal(outbox().last_error, `Postmark rejected mail with ${middle[0]}.`);
    assert.equal(Boolean(JSON.parse(outbox().payload_json).alertProgress), !upgrade);
    const app = new Hono();
    lamp.registerFollowUpRoutes(app, async () => false);
    async function overview() {
      const { followUps, text } = await readOverview(app, DB, lamp);
      assert.equal(followUps.length, 1);
      return { row: followUps[0], text };
    }
    if (!interrupt) {
      const pending = await overview();
      assert.deepEqual(pending.row.operatorMail.map(r => r.status),
        ['accepted', ...middle.map(code => upgrade ? 'unknown' : code === 504 ? 'uncertain' : 'retry'), 'accepted']);
    }
    // Let the claim expire or the retry come due, then restart on the candidate.
    t.mock.timers.tick(6 * 60_000);
    await deliveries(lamp).dispatchDue(origin);
    const stopped = outbox();
    assert.ok(stopped.failed_at);
    assert.deepEqual(calls, upgrade ? recipients : [...recipients, recipients[1 + middle.indexOf(429)]]);
    assert.deepEqual(accepted.sort(), recipients.filter((_, i) => !upgrade || i !== 1 + middle.indexOf(429)));
    if (upgrade && interrupt) assert.equal(stopped.last_error, null);
    const { row, text } = await overview();
    t.diagnostic(text);
    assert.match(text, /Automatic attempts have stopped/);
    assert.deepEqual(outbox(), stopped);
    assert.deepEqual(await overview(), { row, text });
    const middleStates = middle.map(code => upgrade ? 'unknown' : code === 504 ? 'uncertain' : 'accepted');
    const states = ['accepted', ...middleStates, 'accepted'];
    assert.deepEqual(row.operatorMail, names.map((displayName, i) => ({ displayName, status: states[i] })));
    for (const [i, name] of names.entries()) {
      const result = { accepted: 'Provider accepted', uncertain: 'Acceptance unconfirmed', unknown: 'No individual result' }[states[i]];
      assert.ok(text.includes(name + ' — ' + result + (states[i] === 'accepted' ? '' : '. Check manually')));
    }
    assert.match(text, /does not confirm delivery/i);

    // A changed roster cannot reassign old outcomes or expose a destination.
    sqlite.exec(`UPDATE oa_operators SET status='inactive' WHERE display_name='Bryn';
      UPDATE oa_operators SET display_name=email WHERE display_name='Cal';
      INSERT INTO oa_operators(id,email,display_name,role,status,created_at)
        VALUES ('new','new@example.test','New operator','member','active',0)`);
    const changed = await overview();
    assert.deepEqual(changed.row.operatorMail.map(r => r.displayName), ['Ari', null, null, 'Dia']);
    assert.deepEqual(changed.row.operatorMail.map(r => r.status), states);
    assert.doesNotMatch(changed.text, /Bryn|Cal|New operator/);
  });
}

test('Only aligned checkpoints identify results without a provider claim', async t => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const DB = database(sqlite);
  const app = new Hono();
  current(DB, assert.fail).registerFollowUpRoutes(app, async () => false);
  const now = new Date().toISOString();
  const insert = sqlite.prepare(`INSERT INTO notification_outbox
    (id,kind,aggregate_id,payload_json,available_at,failed_at,last_error,created_at,updated_at)
    VALUES (?,'operator-alert',?,?,?,?,?,?,?)`);
  const payload = JSON.stringify({ recipients, alertProgress: { from: 'desk@example.test', outcomes: ['accepted', 'retry', 'uncertain', 'suppressed'] } });
  insert.run('current', 'alert', payload, now, now, null, now, now);
  insert.run('waiting', 'waiting', JSON.stringify({ recipients, alertProgress: {
    from: 'desk@example.test', outcomes: ['pending', 'failed', 'retry', 'suppressed'],
  } }), now, null, 'Operator mail is waiting for another attempt.', now, now);
  insert.run('short', 'short', JSON.stringify({ ...JSON.parse(payload), recipients: recipients.slice(1) }), now, now, null, now, now);
  insert.run('rollback', 'rollback', payload, now, now, 'Postmark rejected mail with 429.', now, now);
  insert.run('notice', 'webhook-deactivated/test', payload, now, now, null, now, now);
  insert.run('broken', 'broken', '{', now, now, null, now, now);
  const response = await app.request(endpoint, {}, { DB });
  assert.equal(response.status, 200);
  const { followUps } = await response.json();
  const results = id => followUps.find(row => row.id === 'notification-dispatch:' + id).operatorMail?.map(r => r.status);
  assert.deepEqual(results('current'), ['accepted', 'stopped', 'uncertain', 'suppressed']);
  assert.deepEqual(results('waiting'), ['pending', 'failed', 'retry', 'suppressed']);
  assert.deepEqual(results('short'), Array(3).fill('unknown'));
  assert.deepEqual(results('rollback'), Array(4).fill('unknown'));
  assert.equal(results('notice'), undefined);
  assert.deepEqual(results('broken'), []);
  assert.doesNotMatch(JSON.stringify(followUps), /@|rejected mail with/i);
});

test('Conflicting provider claims stay with one recipient of one open dispatch', async t => {
  const sqlite = new DatabaseSync(':memory:');
  t.after(() => sqlite.close());
  const DB = database(sqlite);
  addOperators(sqlite);
  const app = new Hono();
  const lamp = current(DB, assert.fail);
  lamp.registerFollowUpRoutes(app, async () => false);
  const now = '2026-12-26T12:00:00Z';
  // Legacy alerts have no checkpoints. Both envelopes address the same people.
  for (const id of ['A', 'B']) {
    sqlite.prepare(`INSERT INTO notification_outbox
      (id,kind,aggregate_id,payload_json,available_at,failed_at,created_at,updated_at)
      VALUES (?,'operator-alert',?,?,?,?,?,?)`).run(id, id, JSON.stringify({ recipients }), now, now, now, now);
  }
  const key = (id, index) => createHash('sha256').update(`operator-alert/${id}/${recipients[index]}`).digest('hex');
  function claim(id, index, provider, state) {
    sqlite.prepare(`INSERT INTO mail_send_ledger (id,envelope_hash,state,provider_receipt,created_at,updated_at)
      VALUES (?,'private-envelope',?,?,?,?)`).run(provider + '-' + key(id, index), state,
      state === 'accepted' ? 'private-receipt' : null, now, now);
  }
  claim('A', 0, 'postmark', 'accepted');
  claim('A', 0, 'ses', 'uncertain');
  claim('A', 1, 'mailgun', 'rejected');
  claim('A', 2, 'rer', 'accepted');
  claim('A', 3, 'ses', 'uncertain');
  claim('B', 0, 'sendgrid', 'accepted');
  claim('B', 2, 'postmark', 'sending');
  sqlite.prepare(`INSERT INTO mail_provider_routes
    (message_key,envelope_hash,configuration_hash,primary_provider,secondary_provider,selected_provider,
     state,accepting_provider,provider_message_id,created_at,updated_at)
    VALUES (?,'private-envelope','private-config','postmark','resend','resend','accepted','resend','private-route',?,?)`)
    .run(key('B', 1), now, now);

  const changes = () => sqlite.prepare('SELECT total_changes() AS n').get().n;
  const before = changes();
  const both = await readOverview(app, DB, lamp);
  assert.equal(changes(), before);
  sqlite.prepare("UPDATE notification_outbox SET completed_at=? WHERE id='A'").run(now);
  const alone = await readOverview(app, DB, lamp);
  const states = ({ followUps }) => Object.fromEntries(followUps.map(row =>
    [row.id, row.operatorMail.map(result => result.status)]));
  t.diagnostic(JSON.stringify({ both: states(both), alone: states(alone) }));
  const b = ['accepted', 'accepted', 'uncertain', 'unknown'];
  assert.deepEqual(states(alone), { 'notification-dispatch:B': b });
  assert.deepEqual(states(both), {
    'notification-dispatch:A': ['unknown', 'rejected', 'accepted', 'uncertain'],
    'notification-dispatch:B': b,
  });
  assert.deepEqual(both.followUps.find(row => row.id === 'notification-dispatch:B'), alone.followUps[0]);
  assert.match(both.text, /Ari — No individual result. Check manually Bryn — Provider refused. Check manually Cal — Provider accepted/);
  assert.match(both.text, /Ari — Provider accepted Bryn — Provider accepted Cal — Acceptance unconfirmed/);
  assert.match(both.text, /does not confirm delivery to an inbox/);
});
