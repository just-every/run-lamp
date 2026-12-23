import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { openStatusJourney, eventually } from './status-journey.mjs';
import { operatorHydrated } from './operator-hydrated.mjs';

const hour = 3_600_000, week = 7 * 24 * hour;
const iso = value => new Date(value).toISOString();

/** MAINT-004: a company went back to another status page and switched its planned work to manual. Weeks later it
 * tidies up here. Closing the work reaches the page and nobody's inbox, feed or component subscription. */
export async function maintenanceSilentCloseFlow() {
  const j = await openStatusJourney({ pageHost: 'localhost', builtWorker: true });
  let browser;
  try {
    const now = Date.parse('2031-02-10T12:00:00.000Z');
    await j.json('/test/clock', 'PUT', { now }, 204);
    await j.signIn(undefined, { fresh: true });
    const component = await j.component('Billing');
    const reader = 'synthetic-maintenance-quiet@example.test';
    await j.json('/api/app/subscribers', 'POST', { channel: 'email', email: reader, componentIds: [component.id], eventKinds: ['incidents', 'maintenance', 'components'] }, 201);
    const link = (await eventually(() => j.messages.find(mail => mail.to.includes(reader)), Boolean, 'confirmation')).text.match(/https?:\/\/\S+\/confirm-subscription\/\S+/)[0];
    assert.equal((await j.raw(link)).status, 200);
    const heard = () => j.messages.filter(mail => mail.to.includes(reader)).map(mail => mail.subject);
    const schedule = async (title, autoStart) => (await j.json('/api/app/maintenance', 'POST', {
      title, affectedAudience: 'Account owners', customerImpact: 'Invoices are read-only.',
      startsAt: iso(now + hour), endsAt: iso(now + 2 * hour), componentIds: [component.id], autoStart, autoComplete: false,
    }, 201)).maintenance;
    const manual = await schedule('Billing upgrade', false), running = await schedule('Invoice archive move', true);
    const read = async id => (await j.json('/api/app/maintenance')).maintenance.find(row => row.id === id);
    const at = async time => { await j.json('/test/clock', 'PUT', { now: time }, 204); await j.tick(time); };
    await at(now + hour);
    assert.deepEqual([(await read(manual.id)).state, (await read(running.id)).state], ['Scheduled', 'In progress']);
    for (const { id } of [manual, running]) await j.json(`/api/app/maintenance/${id}/close-silently`, 'POST', {}, 409);
    await eventually(heard, rows => rows.some(row => row.includes('Started: Invoice archive move')), 'the running work was announced');

    // A week later. Turning the automatic start on again would announce work that is long over.
    const later = now + week;
    await at(later); await j.signIn(undefined, { fresh: true });
    const before = heard(), feed = await j.publicText('/feed.atom'), states = await j.publicText('/api/public/v1/components');
    assert.match(states, /Under maintenance/);
    const refused = await j.json(`/api/app/maintenance/${manual.id}/window`, 'PUT', { startsAt: manual.startsAt, endsAt: manual.endsAt, autoStart: true, autoComplete: true }, 409);
    assert.match(refused.error, /Close it without telling anybody/);

    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}), args: ['--no-sandbox'] });
    const context = await browser.newContext();
    const [name, ...value] = j.cookie.split('=');
    await context.addCookies([{ name, value: value.join('='), url: j.appOrigin }]);
    const page = await context.newPage();
    await page.clock.setFixedTime(later);
    await page.goto(j.appOrigin + '/app/maintenance'); await operatorHydrated(page);
    for (const { title } of [manual, running]) {
      const row = page.locator('.maintenance-row').filter({ hasText: title });
      await row.getByRole('button', { name: 'Close without telling anybody' }).click();
      await row.getByRole('button', { name: 'Close and tell nobody' }).click();
      await row.getByText('Completed', { exact: true }).waitFor();
    }
    for (let run = 0; run < 3; run++) await at(later + run * 60_000);
    assert.deepEqual(heard(), before, 'no maintenance or component notice left');
    assert.deepEqual([(await read(manual.id)).completedAt, (await read(manual.id)).notices.map(row => row.kind)], [manual.endsAt, ['scheduled']]);
    await eventually(() => j.publicText('/api/public/v1/components'), text => !text.includes('Under maintenance'), 'the component is released');
    await j.visible('/history', 'Completion time unconfirmed');
    await j.visible('/history', 'Invoice archive move');
    const entries = text => text.match(/<entry>/g)?.length ?? 0;
    assert.equal(entries(await j.publicText('/feed.atom')), entries(feed), 'the feed has no new entry');
    await j.json(`/api/app/maintenance/${manual.id}/close-silently`, 'POST', {}, 409);
  } finally { await browser?.close(); await j.close(); }
}
