import { completeRoute } from './complete-route.mjs';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openTrafficAlertsRuntime } from './traffic-alerts-runtime.mjs';
import { trafficResolutionFlow, trafficResolutionRecords } from './traffic-resolution-flow.mjs';
import { operatorHydrated } from './operator-hydrated.mjs';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
async function eventually(read, predicate, message, attempts = 100) {
  let result;
  for (let attempt = 0; attempt < attempts; attempt++) {
    result = await read();
    if (predicate(result)) return result;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  assert.fail(`${message}: ${JSON.stringify(result)}`);
}
const keyAt = (surface, at) => `traffic/counts/${surface}/${Math.floor(at / HOUR)}/`;

/** HIST-006 is exercised through the built Worker's public request, owner
 * configuration and scheduled-alert doors. Controlled requests are local only. */
export async function trafficAlertsFlow(t) {
  const fixture = await openTrafficAlertsRuntime({ diagnostic: message => t?.diagnostic(message) });
  t?.diagnostic('HIST-006 production fixture started');
  const { runtime, env, api, post, publicOrigin, origin } = fixture;
  const bucket = env.SNAPSHOTS;
  // Operator alerts are known by their stored event (surface and minute); the provider request
  // that carried each one is matched by its envelope, and its figures are read as numbers.
  const trafficAlerts = async (surface = '') => (await env.DB.prepare("SELECT aggregate_id AS eventId, payload_json AS payload FROM notification_outbox WHERE kind = 'operator-alert' ORDER BY created_at, id").all()).results
    .map(row => ({ eventId: row.eventId, ...JSON.parse(row.payload) })).filter(alert => alert.eventId.startsWith(`traffic:${surface}`));
  const requests = alert => fixture.messages.filter(message => message.subject === alert.title && message.text === alert.text);
  const sent = async surface => (await trafficAlerts(surface)).filter(alert => requests(alert).length);
  const figures = text => (text.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  const rows = async (surface, at) => {
    const objects = await bucket.list({ prefix: keyAt(surface, at) });
    return (await Promise.all(objects.objects.map(async object => (await bucket.get(object.key)).json()))).flat();
  };
  const minuteCount = async (surface, at) => (await rows(surface, at)).filter(row => row.minute === Math.floor(at / MINUTE)).reduce((sum, row) => sum + row.count, 0);
  let browser;
  try {
    assert.equal((await runtime.dispatchFetch(`${origin}/api/app/traffic-alerts`)).status, 401, 'traffic settings require an operator');
    assert.equal((await runtime.dispatchFetch(`${origin}/api/app/traffic-alerts`, { method: 'PUT', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ multiple: 2 }) })).status, 401);
    assert.deepEqual((await api('/api/app/traffic-alerts')).body, { settings: { multiple: 3, minimum: 30 } }, 'the defaults are exactly 3× and 30 requests');
    for (const multiple of [1, 101, '3', null]) {
      const invalid = await api('/api/app/traffic-alerts', { method: 'PUT', body: JSON.stringify({ multiple }) });
      assert.equal(invalid.status, 400, invalid.text);
      assert.equal((await api('/api/app/traffic-alerts')).body.settings.multiple, 3, 'refused configuration leaves the acknowledged value intact');
    }
    for (const minimum of [0, 1.5, 100_001, '30', null]) {
      assert.equal((await api('/api/app/traffic-alerts', { method: 'PUT', body: JSON.stringify({ multiple: 3, minimum }) })).status, 400);
      assert.equal((await api('/api/app/traffic-alerts')).body.settings.minimum, 30, 'a refused minimum leaves the acknowledged value intact');
    }
    // An earlier version saved only the multiple; its choice is kept and the minimum joins it.
    await bucket.put('traffic/settings.json', JSON.stringify({ multiple: 5 }));
    assert.deepEqual((await api('/api/app/traffic-alerts')).body, { settings: { multiple: 5, minimum: 30 } });
    const configure = async multiple => {
      const result = await api('/api/app/traffic-alerts', { method: 'PUT', body: JSON.stringify({ multiple }) });
      assert.equal(result.status, 200, result.text); assert.deepEqual(result.body, { settings: { multiple, minimum: 30 } });
    };
    const target = Math.floor(Date.now() / HOUR) * HOUR + 30 * MINUTE;
    // Start the publication on the fixture clock so the alert ticks cross its refresh interval.
    await fixture.clock(target - MINUTE);
    const componentResult = await post('/api/app/components', { groupId: null, name: 'Synthetic Lamp traffic API', description: '', internal: false, displayOrder: 0, note: '' });
    assert.equal(componentResult.status, 201, componentResult.text);
    const component = componentResult.body.component;
    const readAt = async (at, count, path = '/', surface = 'page') => {
      await fixture.clock(at);
      const before = await minuteCount(surface, at);
      // At most 100 connections at once: a few hundred overflow a small listen backlog and are reset.
      for (let sent = 0; sent < count; sent += 100) await Promise.all(Array.from({ length: Math.min(100, count - sent) }, async (_, index) => {
        const request = sent + index;
        const response = await runtime.dispatchFetch(`${publicOrigin}${path}?visitor=synthetic-private-query-${request}`, { headers: {
          'User-Agent': `synthetic-private-agent-${request}`, Cookie: `private_visitor=synthetic-private-cookie-${request}`,
          'CF-Connecting-IP': `192.0.2.${request + 1}`, 'X-Forwarded-For': `198.51.100.${request + 1}`,
        } });
        assert.equal(response.status, 200, await response.text());
      }));
      await eventually(() => minuteCount(surface, at), value => value === before + count, 'each controlled public request increments its minute once');
    };
    // Two controlled observed minutes produce 360 reads/hour; the other minutes
    // have zero requests. Uneven minute counts distinguish the same-hour mean
    // from a same-minute lookup. No fabricated counter row establishes baseline.
    for (let day = 7; day >= 1; day--) {
      const start = Math.floor((target - day * DAY) / HOUR) * HOUR;
      await readAt(start, 1);
      await readAt(start + 30 * MINUTE, 359);
      if (day !== 4) await readAt(start, 70, '/feed.atom', 'feed');
      // 20 reads an hour: a quiet surface whose usual level is a third of one request a minute.
      await readAt(start, 20, '/badge.svg', 'badge');
      const history = await rows('page', start);
      assert.equal(new Set(history.map(row => row.minute)).size, 2);
      assert.equal(history.reduce((sum, row) => sum + row.count, 0), 360);
      t?.diagnostic(`HIST-006 observed baseline day ${day}: 2 observed minutes / 360 public page requests`);
    }
    await configure(6);
    await readAt(target, 30);
    await fixture.tick(target + 2 * MINUTE);
    assert.equal((await trafficAlerts()).length, 0, 'the owner’s 6× multiple suppresses a 5× burst');
    await configure(3);
    const readPublicContent = async readTime => {
      const response = await runtime.dispatchFetch(`${publicOrigin}/api/public/status`);
      assert.equal(response.status, 200);
      const { generatedAt, ...content } = await response.json();
      const publishedAt = Date.parse(generatedAt);
      assert.ok(Number.isFinite(publishedAt) && new Date(publishedAt).toISOString() === generatedAt, 'status reports an ISO publication instant');
      assert.ok(publishedAt <= readTime, 'status is not published after it was read');
      t?.diagnostic(`HIST-006 public status generated at ${generatedAt}, read at ${new Date(readTime).toISOString()}`);
      return content;
    };
    const quietPage = target + MINUTE;
    await readAt(quietPage, 2, '/badge.svg', 'badge');
    await fixture.tick(quietPage + 2 * MINUTE);
    assert.equal((await trafficAlerts()).length, 0, 'two requests against a usual 0.33 a minute are not a spike');
    const burst = quietPage + MINUTE;
    await readAt(burst, 30);
    const publicBefore = await readPublicContent(burst);
    await fixture.tick(burst + 2 * MINUTE);
    const [pageAlert] = await eventually(() => sent('page:'), value => value.length === 1, 'a 5× burst sends exactly one real operator-provider request');
    assert.equal((await trafficAlerts()).length, 1, 'this page burst creates exactly one operator alert across all surfaces');
    assert.equal(pageAlert.eventId, `traffic:page:${Math.floor(burst / MINUTE)}`, 'the alert names the page surface and its burst minute');
    const [pageRequest] = requests(pageAlert);
    assert.equal(requests(pageAlert).length, 1);
    assert.ok(figures(pageRequest.text).includes(30), 'the provider request carries the minute’s 30 requests');
    assert.ok(figures(pageRequest.text).includes(6), 'the provider request carries the same-hour mean of 6 per minute, not a same-minute lookup');
    assert.ok(pageRequest.text.includes(`${origin}/app`), 'the operator alert links to the actual app');
    assert.deepEqual(pageRequest.to, ['synthetic-lamp-owner@example.test']);
    const providerRequests = fixture.messages.length;
    await fixture.tick(burst + 2 * MINUTE);
    await fixture.tick(burst + 2 * MINUTE);
    assert.equal((await trafficAlerts()).length, 1, 'repeated Cron delivery does not resend the alert');
    await readAt(burst + MINUTE, 20); // under the minimum, still above 3×
    await fixture.tick(burst + 3 * MINUTE);
    await readAt(burst + 2 * MINUTE, 30);
    const afterBurst = burst + 4 * MINUTE;
    await fixture.clock(afterBurst);
    await fixture.tick(afterBurst);
    assert.equal((await trafficAlerts()).length, 1, 'the same consecutive burst remains one episode');
    assert.equal(fixture.messages.length, providerRequests, 'no further provider request');
    assert.deepEqual(await readPublicContent(afterBurst), publicBefore, 'traffic alerts publish no customer-facing incident or content');

    // A quiet minute ends the first episode; an unresolved incident suppresses
    // an otherwise identical fresh 5× episode through the native incident door.
    const quiet = burst + 3 * MINUTE;
    await readAt(quiet, 6);
    await fixture.tick(quiet + 2 * MINUTE);
    const feedBurst = quiet + MINUTE;
    await readAt(feedBurst, 30, '/feed.atom', 'feed');
    await readAt(feedBurst, 40, '/widget.js', 'widget');
    await fixture.tick(feedBurst + 2 * MINUTE);
    const [feedAlert] = await eventually(() => sent('feed:'), value => value.length === 1, 'a missing historical feed hour is zero after seven-day collection coverage');
    assert.equal(feedAlert.eventId, `traffic:feed:${Math.floor(feedBurst / MINUTE)}`);
    assert.ok(figures(requests(feedAlert)[0].text).includes(30) && figures(requests(feedAlert)[0].text).includes(1), 'the feed request carries 30 requests against a usual 1 per minute');
    assert.equal((await trafficAlerts('widget:')).length, 0, 'a cold-start surface without a seven-day baseline sends no spike alert');
    const incidentResult = await post('/api/app/incidents', { title: 'Synthetic Lamp unresolved traffic', components: [{ componentId: component.id, state: 'Partially unavailable', relationship: 'Primary' }] });
    assert.equal(incidentResult.status, 201, incidentResult.text);
    const incident = incidentResult.body.incident;
    const resolvedImpact = 'Synthetic traffic requests are back to normal.';
    const saveDraft = async lifecycle => {
      const result = await api(`/api/app/incidents/${incident.id}/draft`, { method: 'PUT', body: JSON.stringify({ lifecycle, affectedAudience: 'Synthetic readers', customerImpact: lifecycle === 'Resolved' ? resolvedImpact : 'Requests are delayed.', whatStillWorks: 'The status page remains readable.', details: 'Synthetic Lamp traffic evidence is checked before customer resolution.', nextUpdateAt: lifecycle === 'Resolved' ? null : new Date(target + DAY).toISOString() }) });
      assert.equal(result.status, 200, result.text);
    };
    await saveDraft('Investigating');
    assert.equal((await post(`/api/app/incidents/${incident.id}/publish`, { channels: [] })).status, 200);
    const suppressed = feedBurst + MINUTE;
    await readAt(suppressed, 30);
    await readAt(suppressed, 2, '/badge.svg', 'badge');
    await fixture.tick(suppressed + 2 * MINUTE);
    await fixture.tick(suppressed + 2 * MINUTE);
    assert.equal((await trafficAlerts('page:')).length, 1, 'the same 5× burst during an unresolved incident sends no operator alert');
    await fixture.clock(suppressed + 2 * MINUTE);
    const recoveryResult = await api(`/api/app/incidents/${incident.id}/recovery-check`);
    assert.equal(recoveryResult.status, 200, recoveryResult.text);
    const traffic = recoveryResult.body.recovery.items.find(item => item.kind === 'traffic' && item.key === 'page');
    assert.equal(traffic?.state, 'firing', 'the inherited recovery door reads elevated traffic as failing evidence');
    assert.equal(traffic.evidenceAt, new Date(suppressed).toISOString());
    assert.equal(recoveryResult.body.recovery.items.find(item => item.key === 'badge')?.state, 'recovered', 'two requests on a quiet surface hold no recovery back');
    await saveDraft('Resolved');
    const beforeImmediate = await trafficResolutionRecords(fixture, incident.id);
    assert.equal(beforeImmediate.incidents.length, 1);
    assert.equal(beforeImmediate.drafts.length, 1);
    assert.equal(beforeImmediate.updates.length, 1);
    assert.equal(beforeImmediate.drafts[0].customer_impact, resolvedImpact);
    const refused = await post(`/api/app/incidents/${incident.id}/publish`, { channels: [] });
    assert.equal(refused.status, 409, refused.text);
    assert.equal((await api(`/api/app/incidents/${incident.id}`)).body.incident.lifecycle, 'Investigating');
    assert.deepEqual(await trafficResolutionRecords(fixture, incident.id), beforeImmediate, 'immediate refusal preserves every incident, draft, update, note and audit field');

    const listed = await bucket.list({ prefix: 'traffic/counts/' });
    assert.ok(listed.objects.length >= 8);
    for (const object of listed.objects) {
      const stored = await (await bucket.get(object.key)).json();
      assert.ok(Array.isArray(stored));
      for (const row of stored) {
        assert.equal(typeof row.surface, 'string');
        assert.ok(Number.isInteger(row.minute) && Number.isInteger(row.count) && row.count > 0);
      }
      assert.doesNotMatch(JSON.stringify(stored), /synthetic-private|192\.0\.2|198\.51\.100|visitor|cookie|agent/i, 'counter storage contains no visitor identifier or raw path');
    }
    // Copy actual rendered object bytes to a Worker with no D1 binding at all.
    // Successful public reads and counters cannot issue a database query there.
    const noDatabase = await openTrafficAlertsRuntime({ database: false });
    try {
      assert.equal(noDatabase.env.DB, undefined);
      let cursor;
      do {
        const page = await bucket.list({ cursor });
        for (const object of page.objects) {
          const source = await bucket.get(object.key);
          await noDatabase.env.SNAPSHOTS.put(object.key, await source.arrayBuffer(), { httpMetadata: source.httpMetadata, customMetadata: source.customMetadata });
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
      await noDatabase.clock(target + 10 * MINUTE);
      // A tool-health GET that names itself exactly is answered but not counted; a near match is a visit.
      for (const agent of ['Run Edit Run tool health', 'Run Edit Run tool health/1.0']) {
        const response = await noDatabase.runtime.dispatchFetch(`${noDatabase.publicOrigin}/`, { headers: { 'User-Agent': agent } });
        assert.equal(response.status, 200, `${agent} is answered`);
        await response.text();
      }
      for (const path of ['/', '/feed.atom', '/widget.js']) {
        const response = await noDatabase.runtime.dispatchFetch(`${noDatabase.publicOrigin}${path}`);
        assert.equal(response.status, 200, `${path} serves with no database binding`);
        await response.text();
      }
      const pageCount = async () => {
        const values = await noDatabase.env.SNAPSHOTS.list({ prefix: keyAt('page', target + 10 * MINUTE) });
        const stored = (await Promise.all(values.objects.map(async value => (await noDatabase.env.SNAPSHOTS.get(value.key)).json()))).flat();
        return stored.filter(row => row.minute === Math.floor((target + 10 * MINUTE) / MINUTE)).reduce((sum, row) => sum + row.count, 0);
      };
      await eventually(pageCount, count => count === 2, 'aggregate recording also works with no database binding');
      // Paced counter writes land within 1.1 s of each other; a counted health check would show up by now.
      await new Promise(resolve => setTimeout(resolve, 2_500));
      assert.equal(await pageCount(), 2, 'the exact tool-health GET adds no count; the near match and the visit do');
    } finally { await noDatabase.close(); }

    await configure(3);
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined, headless: true, args: ['--no-sandbox', '--use-mock-keychain', '--password-store=basic'] });
    const context = await browser.newContext();
    const equals = fixture.cookie.indexOf('=');
    await context.addCookies([{ name: fixture.cookie.slice(0, equals), value: fixture.cookie.slice(equals + 1), url: origin }]);
    const page = await context.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    if (process.env.LAMP_BROWSER_EVIDENCE) await mkdir(process.env.LAMP_BROWSER_EVIDENCE, { recursive: true });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.goto(`${origin}/app/incidents/${incident.id}`); await operatorHydrated(page);
      await expect(page.getByRole('heading', { name: 'Recovery check', exact: true })).toBeVisible();
      await expect(page.getByText('Checking linked monitors…', { exact: true })).toBeHidden();
      // One row per API evidence item, the elevated page row among them (its state is asserted at the API above).
      await expect(page.getByRole('region', { name: 'Recovery check', exact: true }).getByRole('listitem')).toHaveCount(recoveryResult.body.recovery.items.length);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px traffic recovery evidence fits`);
      assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.filter(row => ['serious', 'critical'].includes(row.impact)), []);
      if (process.env.LAMP_BROWSER_EVIDENCE) await page.screenshot({ path: join(process.env.LAMP_BROWSER_EVIDENCE, `${width}-traffic-recovery.png`), fullPage: true });
      await page.goto(`${origin}/app/settings#notifications`); await operatorHydrated(page);
      const field = page.getByRole('spinbutton', { name: 'Traffic spike multiple', exact: true });
      const minimum = page.getByRole('spinbutton', { name: 'Fewest requests in a minute', exact: true });
      await expect(minimum).toHaveValue('30');
      await expect(field).toBeVisible(); await expect(field).toHaveValue('3');
      await field.fill('1'); await field.blur();
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(page.getByRole('region', { name: 'Traffic alerts', exact: true }).getByRole('alert')).toBeVisible();
      assert.equal((await api('/api/app/traffic-alerts')).body.settings.multiple, 3, 'invalid UI input leaves persisted settings unchanged');
      const settingsLink = async name => {
        // On a phone the Settings sections sit behind the Menu button.
        const menu = page.getByRole('button', { name: 'Menu', exact: true });
        if (await menu.isVisible() && await menu.getAttribute('aria-expanded') !== 'true') await menu.click();
        await page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name, exact: true }).click();
      };
      await settingsLink('Page');
      await settingsLink('Notifications');
      await expect(field).toHaveValue('1');
      const settingsUrl = `${origin}/api/app/traffic-alerts`;
      const writes = [], acknowledgements = [];
      let releaseFirst;
      const held = new Promise(resolve => { releaseFirst = resolve; });
      const holdFirst = async route => {
        if (route.request().method() !== 'PUT') return route.continue();
        writes.push(route.request().postDataJSON().multiple);
        if (writes.length === 1) await held;
        await completeRoute(() => route.continue());
      };
      const recordAcknowledgement = response => {
        if (response.url() === settingsUrl && response.request().method() === 'PUT') {
          acknowledgements.push({ multiple: response.request().postDataJSON().multiple, status: response.status() });
        }
      };
      await page.route(settingsUrl, holdFirst);
      page.on('response', recordAcknowledgement);
      try {
        await field.press('ControlOrMeta+A'); await field.press('4'); await field.press('Tab');
        await expect.poll(() => writes).toEqual([4]);
        await field.press('ControlOrMeta+A'); await field.press('6'); await field.press('Tab');
        // The later blur and its debounce both run while the first native PUT
        // is held. Neither may send the later choice before acknowledgement.
        await page.waitForTimeout(750);
        assert.deepEqual(writes, [4], `${width}px the later PUT waits for the first acknowledgement`);
        assert.deepEqual(acknowledgements, [], 'the first native request is still unacknowledged');
        assert.equal((await api('/api/app/traffic-alerts')).body.settings.multiple, 3, 'a held edit has not changed the native saved setting');
        await expect(field).toHaveValue('6');
        const finalAcknowledgement = page.waitForResponse(response => response.url() === settingsUrl && response.request().method() === 'PUT' && response.request().postDataJSON().multiple === 6);
        releaseFirst();
        assert.equal((await finalAcknowledgement).status(), 200);
        assert.deepEqual(writes, [4, 6], 'the two valid choices are submitted in edit order');
        assert.deepEqual(acknowledgements, [{ multiple: 4, status: 200 }, { multiple: 6, status: 200 }]);
        await expect.poll(async () => (await api('/api/app/traffic-alerts')).body.settings.multiple).toBe(6);
        await expect(field).toHaveValue('6');
      } finally {
        releaseFirst();
        await page.unrouteAll({ behavior: 'wait' });
        page.off('response', recordAcknowledgement);
      }
      await page.reload(); await operatorHydrated(page); await expect(field).toHaveValue('6');
      assert.equal((await api('/api/app/traffic-alerts')).body.settings.multiple, 6, 'reload and independent native readback retain the exact final choice');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px traffic Settings fits`);
      assert.deepEqual((await new AxeBuilder({ page }).analyze()).violations.filter(row => ['serious', 'critical'].includes(row.impact)), []);
      assert.deepEqual(errors, [], `${width}px traffic Settings has no hydration errors`);
      if (process.env.LAMP_BROWSER_EVIDENCE) await page.screenshot({ path: join(process.env.LAMP_BROWSER_EVIDENCE, `${width}-traffic-settings.png`), fullPage: true });
      const reset = page.waitForResponse(response => response.url() === `${origin}/api/app/traffic-alerts` && response.request().method() === 'PUT');
      await field.fill('3'); await field.blur(); assert.equal((await reset).status(), 200);
      await expect.poll(async () => (await api('/api/app/traffic-alerts')).body.settings.multiple).toBe(3);
      await minimum.fill('0'); await minimum.blur();
      await expect(minimum).toHaveAttribute('aria-invalid', 'true');
      await minimum.fill('50'); await minimum.blur();
      await expect.poll(async () => (await api('/api/app/traffic-alerts')).body.settings).toEqual({ multiple: 3, minimum: 50 });
      await minimum.fill('30'); await minimum.blur();
      await expect.poll(async () => (await api('/api/app/traffic-alerts')).body.settings).toEqual({ multiple: 3, minimum: 30 });
      t?.diagnostic(`HIST-009 ${width}px Settings holds the first PUT, serializes the later choice after acknowledgement, reconciles 6 through native readback and reload, retains invalid edits, fits and passes axe and hydration`);
    }
    await context.close();
    const owner = (await api('/api/app/session')).body.operator;
    await trafficResolutionFlow({ fixture, incident, owner, now: suppressed + 2 * MINUTE, readAt, saveDraft, resolvedImpact, eventually: (read, predicate, message) => eventually(read, predicate, message, 400) });
    t?.diagnostic('HIST-006: 2520 public page + 420 feed + 140 badge baseline requests; default 3×, owner threshold, 5× exactly-once episode, incident suppression, recovery refusal, identifier-free counters and database-free reads asserted');
    t?.diagnostic('HIST-006 riders: unknown baselines not tracked, historical refusal with a retained draft, private attributed immediate override with no later authority, scheduled due-time hold with a retained draft, near-baseline scheduled success');
  } finally { await browser?.close(); await fixture.close(); }
}
