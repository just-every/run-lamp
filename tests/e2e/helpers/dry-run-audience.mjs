import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { accessToken } from '../../../modules/agent-door/conformance/crypto.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { assertNoNewNotificationWork, importedRecordInventory, moveInDoor, undoNotificationInventory } from '../../helpers/import-notifications.mjs';
import { incidentSubscriberFiles } from './incident-subscriber-import-flow.mjs';
import { pairBusiness } from './pair-business.mjs';
import { smsBindings } from './sms-subscriber-flow.mjs';
import { openStatusJourney } from './status-journey.mjs';

const read = async (j, id = 'latest') => (await j.json(`/api/app/dry-runs/${id}`)).report;
const count = (channel, count) => ({ channel, count });
const at = minute => `2026-01-11T09:${minute}:00.000Z`;
const period = { from: at('00'), to: '2026-01-11T10:00:00.000Z' };

// One fictional destination follows both the page and the imported incident.
// Pausing lets us inspect exactly what the native publisher queued without sending it.
async function quietCorrection(j, run) {
  const folder = 'tests/fixtures/statuspage/small';
  const files = incidentSubscriberFiles(readdirSync(folder).map(name => ({ name, text: readFileSync(`${folder}/${name}`, 'utf8') })));
  const move = moveInDoor((path, body, headers) => j.api(path, { method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body) }));
  const plan = await move.preview({ files });
  assert.equal(plan.status, 200, plan.body.error);
  assert.equal((await move.apply(plan.body)).body.job.state, 'completed');
  await move.waitForPublication();
  const prior = await run({});
  assert.equal(prior.scope.paused, false);
  const subscribers = (await j.json('/api/app/subscribers')).subscribers;
  const direct = subscribers.find(row => row.incident), page = subscribers.find(row => !row.incident);
  assert.equal(direct.destination, page.destination);
  const { id, components } = await j.read(direct.incident.id);
  await j.json('/api/app/subscriber-silence', 'PATCH', { silent: true });
  await j.save(id, { customerImpact: 'The API is slow.' });
  const first = (await j.publish(id, { channels: ['email'] })).update;
  await j.save(id, { customerImpact: 'Only searches are slow.' });
  await j.json(`/api/app/incidents/${id}/draft/correction`, 'POST', { updateId: first.id });
  const correction = (await j.publish(id, { channels: [] })).update;
  assert.equal((await j.read(id)).updates.find(row => row.id === correction.id).correctsUpdateId, first.id);
  const queued = async update => (await j.json(`/api/app/deliveries?incidentUpdateId=${update.id}`)).deliveries.map(row => [row.subscriberId, row.outcome]);
  assert.deepEqual(await queued(first), [[page.id, 'queued']], 'one matching destination gets one page copy');
  assert.deepEqual(await queued(correction), [[direct.id, 'queued']], 'a quiet correction still selects the incident follow');
  await j.json('/api/app/status-pages', 'POST', {
    path: 'staff', kind: 'staff', pageName: 'Operators', tagline: 'Internal', accentColor: '#75499b',
    timezone: 'UTC', componentIds: [components[0].componentId], footerCreditEnabled: true,
  }, 201);
  const staff = await j.incident('Staff only', [{ id: components[0].componentId }]);
  await j.save(staff.id, { customerImpact: 'Private progress' });
  const offPage = (await j.publish(staff.id, { pagePaths: ['staff'] })).update;
  assert.equal((await j.read(staff.id)).updates[0].id, offPage.id);
  await j.visible('/', correction.customerImpact);
  assert.ok(!(await j.publicText('/')).includes(offPage.customerImpact));
  assert.deepEqual(await read(j), prior, 'native edits and a pause do not revise a saved replay');
  return { prior, first, correction, offPage };
}

async function oldReport(j, report) {
  const { scope, ...legacy } = structuredClone(report);
  const stale = randomUUID();
  legacy.id = '01J00000000000000000000731';
  legacy.answer.url = `${j.appOrigin}/app/dry-run?run=${legacy.id}`;
  legacy.answer.examples[0].url = `${legacy.answer.url}#case-1`;
  legacy.answer.headline = stale;
  legacy.answer.measures[0].label = stale;
  legacy.answer.examples[0].note = stale;
  legacy.answer.not_compared = [stale];
  legacy.cases[0].notes = [stale];
  for (const row of legacy.cases[0].rows) {
    row.old.notified = true;
    row.missed = [count('sms', 1)];
    row.extra = [];
  }
  const bucket = await j.runtime.getR2Bucket('SNAPSHOTS'), bytes = JSON.stringify(legacy);
  for (const id of [legacy.id, 'latest']) await bucket.put(`dry-runs/${id}.json`, bytes);
  const saved = await read(j, legacy.id);
  assert.deepEqual(await read(j), saved);
  assert.ok(!JSON.stringify(saved).includes(stale), 'old conclusions are unavailable on both read paths');
  assert.equal(saved.scope, null);
  assert.equal(saved.cases[0].better, 'unknown');
  assert.deepEqual(saved.cases[0].rows, report.cases[0].rows);
  for (const id of [legacy.id, 'latest']) assert.equal(await (await bucket.get(`dry-runs/${id}.json`)).text(), bytes);
  return saved;
}

async function browserReads(j, original, latest, legacy) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const separator = j.cookie.indexOf('=');
    await context.addCookies([{ name: j.cookie.slice(0, separator), value: j.cookie.slice(separator + 1), url: j.appOrigin }]);
    const page = await context.newPage();
    await page.goto(original.answer.examples[0].url);
    for (const report of [original, latest, legacy]) {
      if (report === legacy) await page.goto(`${legacy.answer.url}#case-1`);
      const article = page.locator('#case-1');
      await article.waitFor();
      assert.equal(await page.locator('#dry-run-result').textContent(), report.answer.headline);
      assert.deepEqual(await article.locator('tbody tr td:first-child time').evaluateAll(nodes => nodes.map(node => node.dateTime)), report.cases[0].rows.map(row => row.old.at));
      assert.deepEqual(await article.locator('tbody tr td:last-child span:nth-of-type(2)').evaluateAll(nodes => nodes.map(node => parseInt(node.textContent, 10))),
        report.cases[0].rows.map(row => row.lamp.messages));
      if (report === latest) {
        const [recorded, omitted] = await article.locator('tbody tr td:first-child').allInnerTexts();
        assert.match(recorded, /sms\s+0\b/i);
        assert.match(omitted, /sms/i);
        assert.doesNotMatch(omitted, /sms\s*\d/i);
      }
      assert.deepEqual(await page.locator('.dry-run-measures tbody tr').evaluateAll(rows => rows.map(row => [...row.cells].map(cell => cell.textContent))),
        report.answer.measures.map(row => [row.label, row.old, row.new]));
      assert.deepEqual(await page.locator('[aria-labelledby="dry-run-limits"] li').allTextContents(), report.answer.not_compared);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.doesNotMatch(await article.innerText(), /\d+%|@example\.test/);
      const link = page.locator('[aria-labelledby="dry-run-result"] a');
      assert.equal(await link.evaluate(node => node.href), report === latest ? latest.answer.url : `${j.appOrigin}/app/dry-run`);
      if (report === original) await link.click();
    }
  } finally { await browser.close(); }
}

/** MOVE-002. A count-only comparison has exactly the same inputs in two different histories. */
export async function dryRunAudience() {
  const j = await openStatusJourney({ builtWorker: true });
  try {
    const client = await pairBusiness(j);
    const auth = { token: await accessToken(client, { scope: 'lamp:read lamp:draft' }) };
    const call = async input => {
      const result = await client.tool('lamp.moving.dry_run', input, auth);
      assert.equal(result.result?.isError, false, errorCode(result));
      return result.result.structuredContent;
    };
    const run = async input => {
      const answer = await call({ period, idempotency_key: randomUUID(), ...input });
      const report = await read(j, new URL(answer.url).searchParams.get('run'));
      assert.deepEqual(report.answer, answer);
      assert.deepEqual(await read(j), report);
      assert.doesNotMatch(JSON.stringify(report), /\d+%|@example\.test|Private progress|Staff only|"(missed|extra)":/);
      return report;
    };
    const { prior, first, correction, offPage } = await quietCorrection(j, run);
    const before = await undoNotificationInventory(j), records = await importedRecordInventory(j);
    const imported = await run({});
    assert.deepEqual(imported.scope, { history: 'imported', subscriptions: 'current', paused: true, groupChannels: ['email'], disconnected: [] });
    assert.deepEqual(imported.cases, prior.cases, 'the retained import cannot reveal the live correction');
    assert.deepEqual(imported.cases.flatMap(item => item.rows.map(row => [row.old.at, row.old.estimated, row.lamp.reached])), [[at('00'), true, [count('email', 1)]]]);
    const absent = await run({ period: { from: first.publishedAt, to: new Date(Date.parse(offPage.publishedAt) + 1000).toISOString() } });
    assert.equal(absent.answer.cases, 0, 'neither a live correction nor an off-page update is in retained import history');
    assert.ok(absent.answer.not_compared.length);
    assert.ok(!JSON.stringify(absent).includes(correction.id));

    const pageGroups = [count('email', 1), { ...count('email', 1), until: at('20') }, { ...count('email', 1), since: at('20') }];
    const history = groups => ({ title: 'Public API delay', kind: 'incident', components: [{ name: 'Public API', state: 'Major outage' }],
      updates: groups.map((group, index) => ({ at: at(['00', '20', '45'][index]), status: ['Investigating', 'Identified', 'Resolved'][index], reached: [count('email', group.length)] })) });
    const event = history([['Ada', 'Bea'], ['Ada', 'Cy'], ['Ada', 'Cy']]);
    assert.deepEqual(event, history([['Ada', 'Bea'], ['Ada', 'Dax'], ['Ada', 'Dax']]));
    const request = { period, events: [event], subscribers: pageGroups, idempotency_key: randomUUID() };
    const outside = { ...event, title: 'Later incident', updates: [{ at: at('45'), status: 'Investigating' }] };
    const narrow = await run({ period: { from: at('20'), to: at('45') }, events: [event, outside], subscribers: pageGroups });
    assert.deepEqual(narrow.cases.map(item => item.rows.map(row => row.old.at)), [[at('00'), at('20'), at('45')]],
      'one included update brings in the whole event, while another event starting at the upper bound is out');
    const stable = await run({ events: [event], subscribers: [count('email', 2)] });
    const original = await run(request);
    assert.deepEqual(original.cases[0].rows, stable.cases[0].rows);
    assert.deepEqual(original.cases[0].rows.map(({ old, lamp }) => [old.at, old.reached, lamp.reached, lamp.messages]),
      event.updates.map(({ at, reached }) => [at, reached, reached, 2]));
    const emailNumbers = side => /email/i.test(side) ? side.match(/\d+/g)?.map(Number) ?? [] : [];
    const emailMeasures = run => run.answer.measures.filter(row => emailNumbers(row.new).length)
      .map(row => [emailNumbers(row.old), emailNumbers(row.new), row.better]);
    const repeated = [[[2], [2], null], [[6], [6], null]];
    assert.deepEqual(emailMeasures(stable), [...repeated, [[], [2], null]]);
    assert.deepEqual(emailMeasures(original), [...repeated, [[], [3], null]], 'the model can distinguish changing subscription groups but the old counts cannot');
    assert.ok(original.answer.measures.some(row => row.new === '6' && row.better === null));
    const legacy = await oldReport(j, original);
    const revised = structuredClone(event);
    revised.updates[0].reached = [count('email', 1), count('webhook', 1), count('sms', 0)];
    revised.updates[1].reached = [count('email', 1)];
    revised.updates[2] = { at: at('45'), status: 'Resolved', notified: false };
    const corrected = await run({ events: [revised], subscribers: [count('email', 1), count('webhook', 1), count('sms', 1)] });
    assert.deepEqual(corrected.scope.disconnected, ['sms']);
    const rows = corrected.cases[0].rows;
    assert.deepEqual(rows.map(row => row.old.reached), [...revised.updates.slice(0, 2).map(row => row.reached), []]);
    assert.deepEqual(rows[0].lamp.reached, [count('email', 1), count('webhook', 1)]);
    assert.deepEqual(rows[1].lamp.reached, [count('email', 1), count('webhook', 1)]);
    assert.deepEqual([rows[2].old.notified, rows[2].lamp.reached, rows[2].lamp.messages], [false, [], 0]);
    assert.equal(corrected.cases[0].better, original.cases[0].better, 'a channel missing from one old count cannot decide the page comparison');
    assert.notEqual(original.id, corrected.id);
    await client.reopen(smsBindings);
    assert.deepEqual(await call(request), original.answer, 'an agent retry retains its earlier report');
    for (const report of [prior, imported, absent, original, legacy, corrected]) assert.deepEqual(await read(j, report.id), report);
    assert.deepEqual(await read(j), corrected, 'reading or retrying an earlier run cannot replace latest');
    await browserReads(j, original, corrected, legacy);
    const sms = await run({ events: [{ ...event, updates: [event.updates[0]] }], subscribers: [count('email', 2), count('sms', 1)] });
    const [{ old, lamp }] = sms.cases[0].rows;
    assert.deepEqual(old.reached, [count('email', 2)], 'omitted SMS stays unreported even when configured');
    assert.deepEqual(lamp.reached, [count('email', 2), count('sms', 1)]);
    assert.equal(lamp.messages, 3);
    assert.equal(sms.answer.examples[0].better, original.answer.examples[0].better);
    assert.ok(sms.answer.measures.some(row => /sms/i.test(row.old) && !/sms\s*0/i.test(row.old) && /sms\s*1/i.test(row.new) && row.better === null));
    assert.deepEqual(await read(j, corrected.id), corrected, 'a changed connection cannot alter a saved run');
    await assertNoNewNotificationWork(j, before, 'replaying, reading and restarting');
    assert.deepEqual(await importedRecordInventory(j), records);
  } finally { await j.close(); }
}
