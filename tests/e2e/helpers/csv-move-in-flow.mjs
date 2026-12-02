import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { openFresh } from './operator-hydrated.mjs';

const csv = text => [{ name: 'subscribers.csv', text }];

export async function csvMoveInFlow(flow, t) {
  const start = flow.calls.length;
  const unsupported = await flow.door.preview({ source: 'csv', files: csv('email,components\nreader@example.test,API\n') });
  assert.equal(unsupported.status, 400);
  assert.match(unsupported.body.error, /component choices/);
  const plain = await flow.door.preview({ source: 'csv', files: csv('email\ncsv-reader@example.test\n') });
  assert.equal(plain.status, 200);
  assert.equal(plain.body.report.counts.subscriber.imported, 1);
  assert.equal(flow.calls.length, start, 'CSV previews never contact the relay');

  const text = [
    '\ufeffemail,state',
    '"CSV-Reader@Example.test",active',
    'csv-reader@example.test,confirmed',
    'csv-conflict@example.test,subscribed',
    'csv-conflict@example.test,left',
    'csv-pending@example.test,pending',
    'invalid,active',
  ].join('\r\n');
  const { runtime } = flow;
  const previous = new Set((await flow.local()).map(row => row.id));
  const browser = await chromium.launch({ executablePath: process.env.LAMP_CHROMIUM_PATH, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext();
    const split = runtime.cookie.indexOf('=');
    await context.addCookies([{ url: runtime.appOrigin, name: runtime.cookie.slice(0, split), value: runtime.cookie.slice(split + 1) }]);
    const page = await context.newPage();
    const visit = () => openFresh(page, runtime.appOrigin + '/app/move-in');
    await visit();
    await page.getByRole('combobox', { name: 'Source', exact: true }).selectOption('csv');
    await page.getByLabel('Subscriber list', { exact: true }).setInputFiles({ name: 'subscribers.csv', mimeType: 'text/csv', buffer: Buffer.from(text) });
    await page.getByRole('button', { name: 'Run dry run' }).click();
    await page.getByRole('heading', { name: 'Dry run', exact: true }).waitFor();
    assert.equal(flow.calls.length, start, 'reviewing the file creates no relay record');
    await page.getByLabel('I reviewed what changes, is skipped or is refused.').check();
    flow.answer(() => Response.json({ error: 'agent_action_not_granted' }, { status: 403 }));
    const [read] = await Promise.all([
      page.waitForResponse(r => /\/api\/app\/statuspage-import\/jobs\/[^/]+$/.test(new URL(r.url()).pathname) && r.request().method() === 'GET'),
      page.getByRole('button', { name: 'Import', exact: true }).click(),
    ]);
    assert.equal(read.status(), 200);
    const result = await read.json();
    assert.equal(result.job.state, 'completed');
    const moved = (await flow.local()).filter(row => !previous.has(row.id));
    assert.ok(moved.every(row => row.state === 'active'));
    assert.deepEqual(moved.map(row => row.destination), ['csv-reader@example.test']);
    assert.deepEqual(result.report.subscriberChannels, [{ channel: 'Email', read: 6, carried: 1, notCarried: 5 }]);
    const reasons = result.report.items.filter(row => row.outcome === 'skipped').map(row => row.reason);
    for (const reason of ['earlier in the file', 'Another row for this address', 'does not show a subscribed address', 'email address is invalid']) {
      assert.ok(reasons.some(row => row.includes(reason)), reason);
    }
    const permission = await flow.report(result, t);
    assert.equal(permission.code, 'agent_action_not_granted');
    assert.equal(permission.remaining, 1);
    assert.deepEqual(flow.calls.slice(start), [{ path: '/api/managed-mail/subscribers/carry', verb: 'POST', authorized: true,
      body: { list: 'updates', source: 'csv', emails: ['csv-reader@example.test'] } }]);

    // Fill the recent history while the owner is waiting for the carry grant.
    await runtime.db.prepare(`WITH RECURSIVE later(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM later WHERE n<30)
      INSERT INTO ik_jobs(id,destination,namespace,mapping_version,principal_id,fingerprint,operation_key,plan_json,state,total)
      SELECT 'later-'||n,'lamp','statuspage','1',o.id,'later-'||n,'later-'||n,'{}','completed',0
      FROM later CROSS JOIN oa_operators o WHERE o.role='owner' AND o.status='active'`).run();
    const history = async () => (await runtime.json('/api/app/statuspage-import/jobs')).jobs;
    const waiting = await history();
    assert.equal(waiting.filter(job => job.id.startsWith('later-')).length, 30);
    assert.ok(waiting.some(job => job.id === result.job.id), 'an outstanding carry stays reachable outside the 30 newest imports');
    await visit();
    await page.getByRole('listitem').filter({ hasText: result.job.id.slice(0, 12) }).getByRole('button', { name: 'View report' }).click();
    const card = page.getByRole('region', { name: 'Mail relay subscriber carry' });
    await card.getByText(permission.message, { exact: true }).waitFor();
    await card.getByText('Carried 0 · Already confirmed 0 · Skipped invalid 0 · Skipped previously unsubscribed 0 · Skipped duplicate 0 · Remaining 1', { exact: true }).waitFor();
    assert.equal(flow.calls.length, start + 1, 'reopening the refusal does not repeat the request');

    const counts = { carried: 1, already_confirmed: 0, skipped_invalid: 0, skipped_left: 0, skipped_duplicate: 0 };
    flow.answer(() => Response.json(counts));
    await card.getByRole('button', { name: 'Retry subscriber carry' }).click();
    await card.getByText('Carried 1 · Already confirmed 0 · Skipped invalid 0 · Skipped previously unsubscribed 0 · Skipped duplicate 0 · Remaining 0', { exact: true }).waitFor();
    await card.getByText(permission.message + ' Remaining 1.', { exact: true }).waitFor();
    const done = (await flow.door.read(result.job.id)).body.report.subscriberCarry;
    assert.deepEqual(done.counts, counts);
    assert.equal(done.remaining, 0);
    assert.ok(!(await history()).some(job => job.id === result.job.id), 'the older job leaves recent history once the carry is settled');
    assert.deepEqual(flow.calls.slice(start + 1), [flow.calls[start]], 'the owner retried exactly the refused batch');
  } finally { await browser.close(); }
}
