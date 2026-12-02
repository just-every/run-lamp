import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

const timeout = 5 * 60_000;
const usage = 'node scripts/move-in-statuspage.mjs --responses DIRECTORY [--apply REVIEWED_FINGERPRINT]';

// rer dev owns this private file. Pass the fragment directly to Chromium;
// browser errors during entry may include the URL and must stay private.
export async function openLocalOwner(browser) {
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

async function waitForOutcome(page, target) {
  const alert = page.getByRole('alert').filter({ hasText: /\S/ });
  const result = target.or(alert).first();
  await result.waitFor({ state: 'visible', timeout });
  if (await alert.isVisible()) throw new Error('Move in refused the operation. See the owner’s Move in page for the reason.');
}

export async function moveStatuspage({ page, origin }, directory, approved) {
  const filenames = (await readdir(directory, { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.json')).map(entry => entry.name).sort();
  if (!filenames.length) throw new Error('The response directory contains no JSON files.');
  console.error(`Reviewing ${filenames.length} saved Statuspage responses.`);
  const start = performance.now();
  await page.goto(new URL('/app/move-in', origin).href);
  await page.getByRole('combobox', { name: 'Source', exact: true }).selectOption('statuspage');
  await page.getByLabel('Saved responses', { exact: true }).setInputFiles(filenames.map(name => resolve(directory, name)));

  // Stepped preparation may emit many intermediate responses. Take only the
  // one whose reviewed report the wizard displays, including a repeated move.
  let finalPlanResponse;
  const capture = response => {
    if (new URL(response.url()).pathname === '/api/operator/import/plan' && response.status() === 200) finalPlanResponse = response;
  };
  page.on('response', capture);
  try {
    await page.getByRole('button', { name: 'Run dry run', exact: true }).click();
    await waitForOutcome(page, page.getByRole('heading', { name: /^(Dry run|Already imported)$/ }));
  } finally {
    page.off('response', capture);
  }
  const reviewed = await finalPlanResponse?.json();
  if (!reviewed?.report) throw new Error('The owner page did not return a reviewed plan.');
  const { fingerprint, report } = reviewed;
  const receipt = {
    state: report.state, fingerprint, counts: report.counts, childCounts: report.childCounts, subscriberChannels: report.subscriberChannels,
    exceptions: report.items.filter(item => item.outcome !== 'imported' || item.sourceOnlyFields?.length || (item.subscriberState && item.subscriberState !== 'active'))
      .map(({ kind, sourceId, outcome, subscriberState, reason }) => ({ kind, sourceId, outcome, subscriberState, reason })),
    limits: report.limits, unavailableAddresses: report.unavailableAddresses, reviewSeconds: secondsSince(start),
  };
  if (!approved) return receipt;
  if (approved !== fingerprint) throw new Error('The reviewed fingerprint changed. Read the current dry run before applying.');
  if (report.state === 'already imported') return { ...receipt, jobId: reviewed.jobId };
  if (report.limits.length) throw new Error('The dry run reports a capacity limit. No import was applied.');

  console.error('Applying the reviewed import and waiting for the public page.');
  const applyStart = performance.now();
  await page.getByLabel('I reviewed what changes, is skipped or is refused.').check();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await waitForOutcome(page, page.getByRole('heading', { name: 'Imported', exact: true }));
  const result = page.locator('section[aria-labelledby="move-in-result"]');
  const link = await result.getByRole('link', { name: 'Read Cutover', exact: true }).getAttribute('href');
  const jobId = new URL(link, origin).searchParams.get('job');
  if (!jobId) throw new Error('The completed import has no job identity.');
  return { ...receipt, state: 'completed', jobId, applyAndPublishSeconds: secondsSince(applyStart) };
}

function secondsSince(start) {
  return Number(((performance.now() - start) / 1000).toFixed(2));
}

async function main() {
  const { values } = parseArgs({ options: { responses: { type: 'string' }, apply: { type: 'string' }, help: { type: 'boolean' } } });
  if (values.help) { console.log(usage); return; }
  if (!values.responses) throw new Error(usage);
  const browser = await chromium.launch({ executablePath: process.env.LAMP_CHROMIUM_PATH, headless: true });
  try {
    const owner = await openLocalOwner(browser);
    console.log(JSON.stringify(await moveStatuspage(owner, values.responses, values.apply), null, 2));
  } finally { await browser.close(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    // Playwright diagnostics can carry navigated addresses. Keep owner-entry
    // fragments, directory contents and subscriber destinations out of stderr.
    console.error(error.message.replace(/https?:\/\/[^\s"'<>]+/g, '[address withheld]'));
    process.exitCode = 1;
  });
}
