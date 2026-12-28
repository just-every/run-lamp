import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { assertVisibleTime, expectedComponentLabels } from '../../helpers/public-meaning.mjs';
import { openStatusJourney, eventually } from './status-journey.mjs';
import { overnightHistoryFlow } from './overnight-history-flow.mjs';
import { historyLinks } from './history-assertions.mjs';

// Settings › Look "Shortest incident in History": a 3-minute resolved incident leaves History and the bars' details
// (and the front page's recent history) at 5 minutes, a 7-minute one stays, an open one always shows, and every figure, permalink and feed is unchanged.
export async function historyMinimumFlow() {
  await overnightHistoryFlow();
  const j = await openStatusJourney({ pageHost: 'localhost', workerEntry: 'tests/e2e/helpers/automation-clock-worker.ts' });
  let browser;
  const clock = async instant => {
    const response = await j.raw('/test/clock', { method: 'PUT', body: JSON.stringify({ now: Date.parse(instant) }) });
    assert.equal(response.status, 204, await response.text());
  };
  try {
    await clock('2031-06-06T00:00:00.000Z');
    await j.signIn(undefined, { fresh: true });
    const daily = await j.component('Synthetic Lamp daily record');
    await clock('2031-06-09T08:00:00.000Z');
    await j.signIn(undefined, { fresh: true });
    const component = await j.component('Synthetic Lamp minimum checkout');
    await clock('2031-06-10T12:00:00.000Z');
    await j.signIn(undefined, { fresh: true });
    const resolved = async (title, openedAt, minutes, affected = component) => {
      const incident = await j.incident(title, [affected], { openedAt });
      const resolvedAt = new Date(Date.parse(openedAt) + minutes * 60_000).toISOString();
      for (const [lifecycle, publishedAt] of [['Investigating', openedAt], ['Resolved', resolvedAt]]) {
        await j.save(incident.id, { lifecycle, details: `${title}: ${lifecycle}.`, nextUpdateAt: lifecycle === 'Resolved' ? null : '2031-06-10T13:00:00.000Z' });
        await j.publish(incident.id, { publishedAt });
      }
      return { title, openedAt, resolvedAt, reference: incident.reference, href: `/incidents/${incident.reference}` };
    };
    const spanning = await resolved('Synthetic Lamp overnight loss', '2031-06-06T23:48:00.000Z', 24, daily);
    const isolated = await resolved('Synthetic Lamp four-minute loss', '2031-06-08T09:00:00.000Z', 4, daily);
    const short = await resolved('Synthetic Lamp three-minute blip', '2031-06-09T09:00:00.000Z', 3);
    const long = await resolved('Synthetic Lamp seven-minute outage', '2031-06-09T10:00:00.000Z', 7);
    const open = await j.incident('Synthetic Lamp open control', [component]);
    await j.save(open.id, { details: 'Synthetic Lamp open control.', nextUpdateAt: '2031-06-10T13:00:00.000Z' });
    await j.publish(open.id);

    const notices = html => [...html.matchAll(/data-notices="([^"]*)"/g)].flatMap(match => JSON.parse(match[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&')).map(row => row[1]));
    const figures = html => ({
      uptime: [...html.matchAll(/<span class="uptime-number">([^<]*)<\/span>/g)].map(match => match[1]),
      allTime: [...html.matchAll(/<span class="reliability-value">([^<]*)<\/span>/g)].map(match => match[1]),
      marks: [...html.matchAll(/<span class="([^"]*)" role="listitem"/g)].map(match => match[1]),
    });
    const read = async () => ({
      history: await j.publicText('/history'), month: await j.publicText('/history/2031-06'), page: await j.publicText('/'),
      api: JSON.parse(await j.publicText('/api/public/v1/components')).data.map(row => [row.id, row.uptime.percentage]),
      incidents: JSON.parse(await j.publicText('/api/public/v1/incidents')).data.map(row => row.reference),
      feed: await j.publicText('/feed.atom'), permalink: await j.publicText(short.href),
    });

    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || '/usr/bin/chromium', headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    const bar = page.getByRole('list', { name: `90-day uptime record for ${daily.name}` });
    const pop = page.locator('#mark-pop');
    const dailyDetails = async filtered => {
      await page.goto(j.publicOrigin);
      const mark = bar.locator('[aria-label^="Jun 8, 2031:"]');
      const detail = '99.72% up · 4 weighted minutes lost · Worst state: Down';
      assert.ok((await mark.getAttribute('aria-label')).includes(detail));
      assert.equal(await mark.getAttribute('title'), await mark.getAttribute('aria-label'));
      await bar.locator('[tabindex="0"]').focus();
      await page.keyboard.press('ArrowLeft');
      assert.equal(await pop.locator('.mark-pop-detail').innerText(), 'No time lost');
      await page.keyboard.press('ArrowLeft');
      assert.ok(await mark.evaluate(node => node === document.activeElement));
      const check = async () => {
        assert.equal(await pop.locator('.mark-pop-detail').innerText(), detail);
        if (filtered) {
          assert.equal(await pop.locator('a').count(), 0);
          assert.equal(await mark.getAttribute('data-notices'), null);
          assert.equal(await pop.locator('.mark-pop-none').innerText(), 'No visible notices for this period.');
          for (const value of [isolated.title, isolated.reference]) assert.ok(!(await bar.innerHTML()).includes(value));
        } else {
          assert.equal(await pop.getByRole('link', { name: isolated.title }).getAttribute('href'), isolated.href);
        }
      };
      await check();
      await page.keyboard.press('Escape');
      await mark.hover();
      await check();
      const overnight = bar.locator('[aria-label^="Jun 6, 2031:"]');
      const spoken = await overnight.getAttribute('aria-label');
      assert.equal(await overnight.getAttribute('title'), spoken);
      await overnight.hover();
      assert.match(await pop.locator('.mark-pop-detail').innerText(), /99\.16% up · 12 weighted minutes lost/);
      assert.equal(await pop.getByRole('link', { name: spanning.title }).getAttribute('href'), spanning.href);
      // The day contains only half the incident. Read its full elapsed time separately from its peak.
      const facts = await pop.locator('.mark-pop-meta dd').allInnerTexts();
      const [opened, resolved, elapsed, peak] = facts;
      const zone = await page.locator('[data-timezone]').getAttribute('data-timezone');
      assertVisibleTime(opened, spanning.openedAt, zone);
      assertVisibleTime(resolved, spanning.resolvedAt, zone);
      const minutes = Number(elapsed.match(/^(\d+)\s*(?:m|min|minutes?)$/iu)?.[1]);
      assert.equal(minutes * 60_000, Date.parse(spanning.resolvedAt) - Date.parse(spanning.openedAt));
      assert.equal(peak, expectedComponentLabels['Major outage']);
      assert.ok(facts.every(value => spoken.includes(value)), 'the mark also gives the incident facts without script');
      await bar.locator('[aria-label^="Jun 5, 2031:"]').hover();
      assert.equal(await pop.locator('.mark-pop-detail').innerText(), 'No record yet');
      assert.equal(await pop.locator('.mark-pop-none, a').count(), 0);
    };

    // Off (0, the default): every resolved incident is listed and named in the bars' details.
    assert.equal((await j.json('/api/app/page-settings')).settings.historyMinIncidentMinutes, 0);
    await j.visible('/history', long.title);
    const off = await eventually(read, state => historyLinks(state.history).includes(short.href) && notices(state.page).includes(open.title), 'the default page lists every incident');
    for (const html of [off.history, off.month]) assert.deepEqual([short.href, long.href].filter(href => historyLinks(html).includes(href)), [short.href, long.href]);
    assert.deepEqual([short.title, long.title, open.title].filter(title => notices(off.page).includes(title)), [short.title, long.title, open.title]);
    assert.ok(figures(off.page).allTime.length && figures(off.page).uptime.length && figures(off.page).marks.length, 'the page shows its figures');
    await dailyDetails(false);

    const settings = (await j.json('/api/app/page-settings')).settings;
    const saved = (await j.json('/api/app/page-settings', 'PUT', {
      ...Object.fromEntries(['pageName', 'tagline', 'accentColor', 'timezone', 'hostname', 'mailFromAddress', 'template', 'footerCreditEnabled', 'widgetAllowedOrigins'].map(key => [key, settings[key]])),
      historyMinIncidentMinutes: 5,
    })).settings;
    assert.equal(saved.historyMinIncidentMinutes, 5);

    // At 5 minutes: the 3-minute incident leaves History (index and month page) and the details; nothing else moves.
    const on = await eventually(read, state => !historyLinks(state.history).includes(short.href) && !historyLinks(state.month).includes(short.href) && !notices(state.page).includes(short.title), 'the short incident leaves History');
    for (const html of [on.history, on.month]) assert.ok(historyLinks(html).includes(long.href), 'the 7-minute incident stays in History');
    assert.deepEqual([long.title, open.title].filter(title => notices(on.page).includes(title)), [long.title, open.title], 'longer and open incidents stay in the details');
    assert.ok(off.page.includes(short.title) && !on.page.includes(short.title) && on.page.includes(long.title), 'the front page\'s recent history follows the same minimum');
    assert.deepEqual(figures(on.page), figures(off.page), '90-day and all-time figures and bar colours are unchanged');
    assert.deepEqual(on.api, off.api, 'published component uptime is unchanged');
    assert.deepEqual(on.incidents.sort(), off.incidents.sort(), 'the incidents API still carries every incident');
    assert.ok(on.incidents.includes(short.reference));
    assert.ok(on.permalink.includes(short.title), 'the short incident keeps its permalink');
    assert.ok(on.feed.includes(short.title), 'the feed still carries the short incident');
    await dailyDetails(true);
  } finally { await browser?.close(); await j.close(); }
}
