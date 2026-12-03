import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { readDevKey } from '@runeditrun/rer/internal/modules/operator-auth/dev/sign-in-as.mjs';
import { command, proxy, workingCheckout } from '../../helpers/native-transfer.mjs';
import { fixtureProcessEnv } from '../../helpers/worker-environment.mjs';
import { reservePort, waitForWorker } from '../worker-startup.mjs';
import { operatorHydrated } from './operator-hydrated.mjs';

export async function installerFirstRunFlow(journeyContext) {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-first-run-'));
  const root = join(directory, 'lamp');
  const cache = await mkdtemp(join(resolve('node_modules'), '.lamp-first-run-vite-'));
  let browser, child, stopped;
  try {
    await workingCheckout(process.cwd(), root);
    const port = await reservePort();
    const origin = `http://127.0.0.1:${port}`;
    const answers = {
      SETUP_OPERATOR_EMAIL: 'robin@harbor-finch.example',
      OWNER_DISPLAY_NAME: 'Robin Finch',
      LAMP_PAGE_TAGLINE: 'Availability of Harbor Finch services',
      LAMP_ACCENT_COLOR: '#234f68',
      company: {
        name: 'Harbor Finch Status', timeZone: 'Europe/Dublin', website: 'https://harbor-finch.example',
        email: 'support+status@harbor-finch.example',
        offers: [{ name: 'Dispatch API' }, { name: 'Checkout' }],
      },
    };
    async function setup(values) {
      await writeFile(join(root, 'answers.json'), JSON.stringify(values), { mode: 0o600 });
      await command(root, 'setup', '--answers', 'answers.json', '--port', String(port), '--non-interactive');
    }
    await setup(answers);
    // Verify setup's first success independently of any work a retry could do.
    const installed = await proxy(root);
    try {
      const firstRun = await installed.env.DB.prepare("SELECT evidence_key FROM setup_readiness WHERE step = 'first-run'").first();
      assert.equal(firstRun?.evidence_key, 'installer');
    } finally { await installed.dispose(); }
    await setup({ ...answers, LAMP_PAGE_NAME: 'Replacement title', LAMP_FIRST_RUN: JSON.stringify({ components: ['Replacement service'] }) });

    const { RER_LOCAL_OPERATION, RER_ONBOARDING_PROCESS_OWNER, ...inherited } = fixtureProcessEnv();
    const env = { ...inherited, RER_SERVER_JOURNEY: '1', RER_SERVERS_DIR: join(directory, 'servers'), LAMP_VITE_CACHE_DIR: cache };
    child = spawn(process.execPath, ['node_modules/@runeditrun/rer/bin/rer.mjs', 'dev', '--port', String(port)], {
      cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    stopped = new Promise(done => child.once('close', done));
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.resume();
    const ownerEntry = () => /^RER_OPEN (\S+)/m.exec(output)?.[1];
    await waitForWorker({ origin, child, isListening: ownerEntry, timeoutMs: 180000, label: 'Lamp installer first run' });
    assert.deepEqual(await (await fetch(origin + '/setup/state')).json(), { state: 'claimed' });
    assert.equal((await fetch(origin + '/api/app/session')).status, 401);

    browser = await chromium.launch({ headless: true, executablePath: process.env.LAMP_CHROMIUM_PATH, args: ['--no-sandbox'] });
    const reader = await browser.newPage({ javaScriptEnabled: false });
    assert.equal((await reader.goto(`http://localhost:${port}`)).status(), 200);
    assert.equal(await reader.locator('meta[name="description"]').getAttribute('content'), answers.LAMP_PAGE_TAGLINE);
    for (const name of ['Dispatch API', 'Checkout']) {
      await reader.getByRole('heading', { name, exact: true }).waitFor();
    }
    assert.equal(await reader.getByRole('link', { name: 'Contact us' }).getAttribute('href'), answers.company.website);
    await reader.close();

    const context = await journeyContext(browser, await readDevKey(root));
    const page = await context.newPage();
    // Browser navigation errors can contain the private entry URL.
    await page.goto(ownerEntry()).catch(() => assert.fail('Could not open the private local owner entry.'));
    await page.waitForURL(url => url.pathname === '/app').catch(() => assert.fail('Owner entry did not land on /app.'));
    await operatorHydrated(page);
    const { operator } = await (await page.request.get(origin + '/api/app/session')).json();
    assert.equal(operator.email, answers.SETUP_OPERATOR_EMAIL);
    assert.equal(operator.displayName, answers.OWNER_DISPLAY_NAME);
    assert.equal(operator.role, 'owner');
    assert.equal(operator.isSetupOperator, true);
    const { settings } = await (await page.request.get(origin + '/api/app/page-settings')).json();
    assert.equal(settings.pageName, answers.company.name);
    assert.equal(settings.timezone, answers.company.timeZone);
    const { components } = await (await page.request.get(origin + '/api/app/components')).json();
    assert.deepEqual(components.map(({ name, groupName }) => [name, groupName]).sort(), [['Checkout', null], ['Dispatch API', null]]);
  } finally {
    await browser?.close();
    child?.kill('SIGTERM');
    await stopped;
    await rm(directory, { recursive: true, force: true });
    await rm(cache, { recursive: true, force: true });
  }
}
