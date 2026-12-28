import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { openStatusJourney } from './status-journey.mjs';
import { historyTime } from './history-assertions.mjs';

// In Brisbane the incident crosses from January into February, entirely within one UTC day.
const opened = '2031-01-31T13:48:00.000Z';
const followUp = '2031-01-31T14:04:00.000Z';
const resolved = '2031-01-31T14:18:00.000Z';
const title = 'Delayed parcel scans';
const partial = 'Partially unavailable';
const operational = 'Operational';

async function seedHistory(db) {
  const { id: author } = await db.prepare('SELECT id FROM operators LIMIT 1').first();
  const sql = (statement, ...values) => db.prepare(statement).bind(...values);
  const state = (component, at, before, after, cause) => sql(`INSERT INTO component_state_history
    (id,component_id,previous_state,new_state,cause_type,cause_id,changed_at,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?)`, component + at, component, before, after, cause ? 'incident' : 'standing-claim', cause ?? null, at, at, at);
  const start = '2031-01-01T00:00:00.000Z';
  await db.batch([
    db.prepare("UPDATE page_settings SET timezone='Australia/Brisbane',history_min_incident_minutes=5"),
    ...['Parcels', 'Search'].flatMap((name, index) => [
      sql('INSERT INTO components(id,name,display_order,created_at,updated_at) VALUES(?,?,?,?,?)', name, name, index, start, start),
      state(name, start, operational, operational),
    ]),
    sql(`INSERT INTO maintenance(id,reference,title,state,starts_at,ends_at,completed_at,created_by_operator_id,created_at,updated_at)
      VALUES('work','SCH-9000','Index rebuild','Completed',?,?,?,?,?,?)`, '2031-01-31T13:30:00.000Z', opened, opened, author, start, opened),
    sql(`INSERT INTO maintenance_components(id,maintenance_id,component_id,component_name,created_at,updated_at)
      VALUES('link','work','Search','Search',?,?)`, start, start),
  ]);
  const incident = (id, name, component, from, to, follow) => [
    sql(`INSERT INTO incidents(id,reference,title,lifecycle,opened_at,resolved_at,created_by_operator_id,created_at,updated_at)
      VALUES(?,?,?,'Resolved',?,?,?,?,?)`, id, id, name, from, to, author, from, to),
    sql(`INSERT INTO incident_components(id,incident_id,component_id,component_name,state,published_at,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?)`, id, id, component, component, partial, from, from, to),
    ...[['Investigating', from], ['Monitoring', follow], ['Resolved', to]].filter(([, at]) => at).map(([lifecycle, at]) =>
      sql(`INSERT INTO incident_updates(id,incident_id,lifecycle,affected_audience,customer_impact,details,next_update_at,published_at,author_operator_id,created_at,updated_at)
        VALUES(?,?,?,'Readers',?,?,?,?,?,?,?)`, id + lifecycle, id, lifecycle, name, lifecycle + ' ' + name, at === to ? null : to, at, author, at, at)),
    state(component, from, operational, partial, id), state(component, to, partial, operational, id),
  ];
  await db.batch(incident('INC-9000', title, 'Parcels', opened, resolved, followUp));
  return async () => {
    const at = minutes => new Date(Date.parse('2031-02-01T00:00:00Z') + minutes * 60000).toISOString();
    for (let i = 0; i < 50; i++) {
      const minutes = i === 49 ? 7 : 1;
      await db.batch(incident(`INC-${9001 + i}`, `Search delay ${i}`, 'Search', at(i * 10), at(i * 10 + minutes)));
    }
  };
}

async function checkIncident(page) {
  assert.equal(new URL(page.url()).pathname, '/incidents/INC-9000');
  assert.equal(await page.locator('h1').innerText(), title);
  assert.equal(await page.locator('.incident-meta').innerText(), 'Affecting Parcels');
  assert.equal(await page.locator('.incident-resolution').innerText(), 'Duration: 30 min');
  assert.deepEqual(await page.locator('.update-head strong').allTextContents(), ['Resolved', 'Monitoring', 'Investigating']);
  assert.deepEqual(await page.locator('.update-head time').evaluateAll(times => times.map(t => [t.dateTime, t.textContent])),
    [resolved, followUp, opened].map(instant => [instant, historyTime(instant)]));
}

export async function overnightHistoryFlow() {
  const j = await openStatusJourney({ pageHost: 'localhost', signInInitially: false, workerEntry: 'tests/e2e/helpers/automation-clock-worker.ts' });
  const advance = async instant => {
    const now = Date.parse(instant);
    assert.equal((await j.raw('/test/clock', { method: 'PUT', body: JSON.stringify({ now }) })).status, 204);
    await j.tick(now);
  };
  let browser;
  try {
    const addNewerIncidents = await seedHistory(j.db);
    await advance('2031-01-31T14:30:00Z');
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox'] });
    const pages = await Promise.all(['America/Los_Angeles', 'Pacific/Auckland'].map(timezoneId => browser.newPage({ timezoneId })));
    const entries = page => page.locator('.history-item h3 a').allTextContents();
    const history = page => page.locator('nav[aria-label="Status page"] a[href="/history"]').click();
    for (const page of pages) {
      await page.goto(j.publicOrigin);
      await history(page);
      assert.deepEqual(await entries(page), [title, 'Index rebuild']);
      assert.deepEqual(await page.locator('.history-month h2').allTextContents(), ['February 2031', 'January 2031']);
      await page.getByRole('link', { name: title }).click();
      await checkIncident(page);
    }

    // Fifty newer resolutions fill the incident window. Only one meets the five-minute minimum.
    // The older maintenance is still in the snapshot, but the overnight incident now needs the archive.
    await addNewerIncidents();
    await advance('2031-02-01T14:30:00Z');
    for (const page of pages) {
      await page.goto(j.publicOrigin);
      // January loses 12 minutes. February loses 18 plus the 49 short delays and one 7-minute delay.
      const months = await page.locator('.all-time [data-notices]').evaluateAll(marks => marks.map(mark => mark.getAttribute('aria-label').split(';')[0]));
      assert.deepEqual(months, ['Jan 2031: 99.97% up', 'Feb 2031: 94.96% up']);
      const days = page.locator('[data-mark-bar="Parcels"] [data-notices]');
      assert.equal(await days.count(), 2);
      const search = page.locator('[data-mark-bar="Search"] [data-notices]');
      assert.equal(await search.count(), 1);
      assert.match(await search.getAttribute('aria-label'), /56 weighted minutes lost.*1 notice: Search delay 49/s);
      for (const [index, date, minutes] of [[0, 'Jan 31', 12], [1, 'Feb 1', 18]]) {
        await days.nth(index).hover();
        const pop = page.locator('#mark-pop');
        assert.equal(await pop.locator('.mark-pop-period').innerText(), date + ', 2031 · Parcels');
        assert.ok((await pop.locator('.mark-pop-detail').innerText()).includes(minutes + ' weighted minutes lost · Worst state: Partly down'));
        assert.deepEqual(await pop.locator('dd').allTextContents(), [historyTime(opened), historyTime(resolved), '30 min', 'Partly down']);
        assert.equal(await pop.getByRole('link', { name: title }).getAttribute('href'), '/incidents/INC-9000');
      }
      await page.locator('#mark-pop a').click();
      await checkIncident(page);
      await history(page);
      const latest = await entries(page);
      const older = page.getByRole('link', { name: 'Older history' });
      await older.click();
      assert.deepEqual([...latest, ...await entries(page)], ['Search delay 49', title, 'Index rebuild']);
      assert.equal(await older.count(), 0);
      const record = page.locator('.history-month').filter({ hasText: 'February 2031' }).locator('.history-item').filter({ hasText: title });
      assert.equal(await record.locator('.incident-meta').innerText(), 'Opened ' + historyTime(opened) + ' · Resolved ' + historyTime(resolved) + ' · lasted 30 min · affected Parcels');
      await record.getByRole('link', { name: title }).click();
      await checkIncident(page);
    }

    // With even the seven-minute incident filtered out, the empty page still has to advance.
    await j.db.prepare('UPDATE page_settings SET history_min_incident_minutes=10').run();
    await advance('2031-02-01T14:40:00Z');
    const page = await browser.newPage({ javaScriptEnabled: false });
    await page.goto(j.publicOrigin);
    await history(page);
    assert.deepEqual(await entries(page), []);
    await page.getByRole('link', { name: 'Older history' }).click();
    assert.deepEqual(await entries(page), [title, 'Index rebuild']);
  } finally { await browser?.close(); await j.close(); }
}
