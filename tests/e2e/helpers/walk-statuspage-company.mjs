// Run from a prepared local checkout after applying the Nacre fixture with
// scripts/move-in-statuspage.mjs. Reads the real operator and public pages.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import { captureFiles, checkCompanyRecords, checkPublicCompany, nativeInventory, sourceInventory } from './statuspage-company-records.mjs';

const timeout = 5 * 60_000;

// rer dev owns this private file. Pass the fragment directly to Chromium;
// browser errors during entry may include the URL and must stay private.
async function openLocalOwner(browser) {
  const entry = new URL((await readFile('.rer/local/open-url', 'utf8')).trim());
  if (entry.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(entry.hostname)) {
    throw new Error('Start the local checkout with rer dev on a loopback address.');
  }
  const page = await browser.newPage();
  page.setDefaultTimeout(timeout);
  try {
    await page.goto(entry.href);
    await page.waitForURL(url => url.origin === entry.origin && ['/setup', '/app'].includes(url.pathname));
  } catch {
    throw new Error('Local owner sign-in failed. Restart rer dev and retry.');
  }
  if (new URL(page.url()).pathname === '/setup') {
    await page.getByRole('button', { name: "Skip, I'll fill it in", exact: true }).click();
    await page.getByRole('button', { name: 'Open Lamp', exact: true }).click();
    await page.waitForURL(url => url.pathname === '/app');
  }
  return { page, origin: entry.origin };
}

const browser = await chromium.launch({ executablePath: process.env.LAMP_CHROMIUM_PATH, headless: true });
try {
  const { page, origin } = await openLocalOwner(browser);
  page.setDefaultTimeout(30_000);
  const read = async path => {
    const response = await page.request.get(new URL(path, origin).href);
    assert.equal(response.status(), 200, path);
    return response.json();
  };
  const source = sourceInventory(await captureFiles());
  const native = await nativeInventory(read);
  const census = await checkCompanyRecords(source, native, read);

  const component = source.components.find(s => s.id === 'nc0000000012');
  const incident = source.incidents.find(s => s.id === 'ni0000000001');
  const maintenance = source.maintenance.find(s => s.id === 'nm0000000002');
  await page.goto(origin + '/app/components');
  await page.getByText(component.name, { exact: true }).first().waitFor();
  const savedIncident = native.incidents.find(s => s.title === incident.name);
  await page.goto(origin + '/app/incidents/' + savedIncident.id);
  await page.getByText(incident.name, { exact: true }).first().waitFor();
  await page.goto(origin + '/app/maintenance');
  const window = page.locator('article').filter({ has: page.getByRole('heading', { name: maintenance.name, exact: true }) });
  await window.getByText('4 imported updates', { exact: true }).click();
  for (const update of maintenance.incident_updates) await window.getByText(update.body, { exact: true }).waitFor();

  // A fresh owner directory page gets 100 people. Follow Next to see the rest
  // and confirm the three source cohorts against their visible state pills.
  await page.goto(origin + '/app/subscribers');
  const region = page.getByRole('region', { name: 'Subscriber records' });
  const states = [];
  for (;;) {
    await region.getByRole('row').nth(1).waitFor();
    states.push(...await region.locator('.state-pill').allTextContents());
    const pagination = page.getByRole('navigation', { name: 'Subscriber pagination' });
    const next = pagination.getByRole('button', { name: 'Next' });
    if (states.length === native.subscribers.length) {
      assert.ok(await next.isDisabled(), 'last page ends at the native count');
      break;
    }
    assert.ok(states.length < native.subscribers.length, 'visible directory does not exceed its source census');
    const first = await region.getByRole('row').nth(1).innerText();
    await next.click();
    await region.getByRole('row').filter({ hasText: first }).waitFor({ state: 'detached' });
    await pagination.getByText('Showing ' + (states.length + 1) + '–' + native.subscribers.length).waitFor();
  }
  for (const [state, count] of Object.entries(census.subscriberStates)) assert.equal(states.filter(s => s === state).length, count, state + ' in owner directory');

  const visitor = await browser.newPage();
  const publicOrigin = new URL(origin);
  publicOrigin.hostname = publicOrigin.hostname === 'localhost' ? 'status.localhost' : 'localhost';
  const open = async path => {
    const response = await visitor.goto(new URL(path, publicOrigin).href);
    assert.equal(response.status(), 200, path);
  };
  await checkPublicCompany(source, async path => {
    const response = await visitor.request.get(new URL(path, publicOrigin).href);
    assert.equal(response.status(), 200, path);
    return response.json();
  });
  await open('/');
  await visitor.getByText(component.name, { exact: true }).first().waitFor();
  const savedWindow = native.maintenance.find(s => s.title === maintenance.name);
  for (const [row, path] of [[incident, '/incidents/' + savedIncident.reference], [maintenance, '/maintenance/' + savedWindow.reference]]) {
    await open(path);
    const text = await visitor.locator('body').innerText();
    assert.ok(text.includes(row.name), row.id + ' public title');
    for (const update of row.incident_updates) {
      const normal = s => s.replace(/\s+/gu, ' ').trim();
      assert.ok(normal(text).includes(normal(update.body)), update.id + ' complete public wording');
    }
  }
  console.log(JSON.stringify({ ...census, sampledIds: [source.page.id, component.id, incident.id, maintenance.id, 'ns0000000101', 'ns0000000141', 'ns0000000148'], visibleSubscriberRows: states.length }));
} finally { await browser.close(); }
