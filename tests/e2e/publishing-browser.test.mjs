import { applyOwnerMigrations } from "../../scripts/owner-migrations.mjs";
import { audiencePagesBrowserFlow } from "./helpers/audience-pages-browser.mjs";
import { completeRoute } from "./helpers/complete-route.mjs";
import { incidentCorrectionsFlow } from "./helpers/incident-corrections-flow.mjs";
import { updateReachBrowserFlow } from "./helpers/update-reach-browser-flow.mjs";
import { maintenanceBrowserFlow } from "./helpers/maintenance-browser-flow.mjs";
import { themeOwnerJourney } from "./helpers/theme-owner-journey.mjs";
import { statusCardContrastFlow } from "./helpers/theme-flow.mjs";
import { requestHeaders } from "../helpers/request-headers.mjs";
import { withDraftVersion } from "./draft-version-helper.mjs";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

import { insertRealOperatorSession } from "./real-session-helper.mjs";
import { operatorRoleActors } from "./helpers/operator-role-actors.mjs";
import { appOrigin, pageOrigin } from "./helpers/hosts.mjs";
import { reservePort, startViteWorker } from "./worker-startup.mjs";
import { isolatedWranglerConfig } from "../helpers/wrangler-config.mjs";
import { sessionCookieName } from "../helpers/session-cookie.mjs";
import { phoneDeskFlow } from "./helpers/phone-desk-flow.mjs";
import { operatorHydrated } from "./helpers/operator-hydrated.mjs";
import { incidentComposer, newIncidentForm } from "./helpers/incident-composer.mjs";
import { suggestedUpdateFlow } from "./helpers/suggested-update-flow.mjs";
import { wordingFindingsFlow } from "./helpers/wording-findings-flow.mjs";
import { emptyAudienceReason, publishedIncidentState } from "./helpers/published-incident-state.mjs";

let appUrl = "";
let pageUrl = "";
let aiPort;
let statePath;
let viteCachePath;
let fixtureConfig;
let terminalDirectory;
let configPath;
const defaultConfigPath = resolve("wrangler.jsonc");
let server;
let sessionId;
let roleActors;
let browser;
let browserContext;
let page;
let aiServer;
let aiAnswer = null;
let unansweredAiRequests;
const aiRequests = [];
let originalVisualSource;

function configWithLocalMail(config) {
  return { ...config, vars: { ...config.vars,
    RER_DEV_KEY: "test-only-publishing-browser-dev-key", RER_DEV_ORIGIN: appUrl, RER_DEV_IDENTITY: "off",
    SUBSCRIBER_TOKEN_SECRET: "test-only-publishing-browser-subscriber-secret",
  } };
}

function configWithAiProvider(config) {
  config = configWithLocalMail(config);
  return { ...config, vars: { ...config.vars, AI_PROVIDER_URL: `http://127.0.0.1:${aiPort}/v1`, AI_PROVIDER_API_KEY: "synthetic-lamp-1", AI_PROVIDER_MODEL: "browser-test-model" } };
}

async function startAiProvider() {
  const provider = createHttpServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    aiRequests.push(payload);
    if (unansweredAiRequests) {
      unansweredAiRequests.push({ method: request.method, path: request.url, payload, response });
      return;
    }
    response.writeHead(aiAnswer ? 200 : 503, { "Content-Type": "application/json" });
    response.end(JSON.stringify(aiAnswer
      ? { choices: [{ message: { content: JSON.stringify(aiAnswer) } }] }
      : { error: "Browser AI provider intentionally unavailable" }));
  });
  aiServer = provider;
  await new Promise((resolve, reject) => {
    provider.once("error", reject);
    provider.listen(aiPort, "127.0.0.1", resolve);
  });
}

async function stopAiProvider() {
  if (!aiServer) return;
  await new Promise((resolve) => {
    aiServer.close(resolve);
    aiServer.closeAllConnections();
  });
  aiServer = undefined;
}

async function stopWorker() {
  if (!server || server.killed || server.exitCode !== null) return;
  // The pnpm wrapper can exit while Vite still owns the listening socket.
  // Register before signalling and wait for descendant stdio to close too.
  const stopped = new Promise((resolve) => server.once("close", resolve));
  try { process.kill(-server.pid, "SIGTERM"); } catch (cause) { if (cause?.code !== "ESRCH") throw cause; }
  await stopped;
  server = undefined;
}

async function openAuthenticatedPage(viewport) {
  browserContext = await browser.newContext({ timezoneId: "Australia/Brisbane", ...(viewport ? { viewport } : {}) });
  // Cold client builds leave server-rendered controls disabled until hydration.
  browserContext.setDefaultTimeout(60_000);
  await browserContext.addCookies([{ name: sessionCookieName(appUrl), value: sessionId, url: appUrl }]);
  page = await browserContext.newPage();
}

async function closeAuthenticatedPage() {
  const viewport = page?.viewportSize() ?? undefined;
  await page?.close();
  await browserContext?.close();
  page = undefined;
  browserContext = undefined;
  return viewport;
}

async function appFetch(path, init = {}) {
  init = await withDraftVersion(path, init, appFetch);
  return fetch(`${appUrl}${path}`, { ...init, headers: requestHeaders({ Cookie: `${sessionCookieName(appUrl)}=${sessionId}`, "Content-Type": "application/json" }, init.headers) });
}


before(async () => {
  const firstPort = await reservePort({ label: "Publishing browser Worker" });
  aiPort = await reservePort({ label: "Publishing browser AI provider" });
  appUrl = appOrigin(firstPort);
  pageUrl = pageOrigin(firstPort);
  statePath = await mkdtemp(join(tmpdir(), "lamp-publishing-browser-d1-"));
  // The public terminal command reads settings from its working directory.
  // Keep the fixture independent of the installed owner settings in this checkout.
  terminalDirectory = await mkdtemp(join(tmpdir(), "lamp-publishing-terminal-"));
  await symlink(resolve("node_modules"), join(terminalDirectory, "node_modules"), "dir");
  writeFileSync(join(terminalDirectory, "package.json"), readFileSync(resolve("package.json")));
  viteCachePath = await mkdtemp(resolve("node_modules/.lamp-publishing-browser-vite-"));
  // The fixture config lives in its own directory so a checkout's `.dev.vars` (for example its AI provider) cannot override it.
  // The add-subscriber door prepares a confirmation. Use the shipped silent
  // local transport, while the real operator session remains the authority.
  await startAiProvider();
  // The report journey waits for the same Queue-driven snapshot as a reader.
  fixtureConfig = isolatedWranglerConfig(configWithAiProvider, { ...process.env, LAMP_TEST_QUEUE_CONSUMERS: "1" });
  configPath = fixtureConfig.path;
  execFileSync("pnpm", ["exec", "wrangler", "d1", "migrations", "apply", "DB", "--local", "--config", defaultConfigPath, "--persist-to", statePath], { cwd: process.cwd(), maxBuffer: 8 * 1024 * 1024, stdio: "pipe" });
  await applyOwnerMigrations(defaultConfigPath, ["--local", "--persist-to", statePath]);
  // Finish fixture writes before Vite owns the live SQLite connection.
  sessionId = await insertRealOperatorSession({ persistTo: statePath });
  roleActors = await operatorRoleActors({ persistTo: statePath, configPath });
  const visualSource = resolve('src/editor/visual-edits.json');
  originalVisualSource = readFileSync(visualSource);
  const snapshot = JSON.parse(originalVisualSource);
  if (!snapshot.edits.some(edit => edit.path === '/app' && edit.target.selector?.startsWith('h1'))) {
    snapshot.revision += 1;
    snapshot.edits.push({ id: 'test-heading-probe', revision: 1, path: '/app', target: { selector: 'h1:nth-child(1)', tag: 'h1', role: '', beforeText: 'Overview' }, change: { text: 'Workspace overview' } });
    writeFileSync(visualSource, JSON.stringify(snapshot, null, 2) + '\n');
  }

  ({ child: server } = await startViteWorker({
    label: "Publishing browser Worker",
    firstPort,
    describeOutput: (output) => `${output}\nState: ${statePath}`,
    start(port) {
      if (appUrl !== `http://127.0.0.1:${port}`) {
        appUrl = appOrigin(port);
        pageUrl = pageOrigin(port);
        fixtureConfig.write();
      }
      return spawn("pnpm", ["exec", "vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
        cwd: process.cwd(), detached: true, stdio: "pipe",
        env: { ...process.env, LAMP_WORKERS_STATE_PATH: statePath, LAMP_VITE_CACHE_DIR: viteCachePath, LAMP_WRANGLER_CONFIG: configPath, LAMP_DISABLE_INSPECTOR: "true" },
      });
    },
  }));
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}), args: ["--no-sandbox", "--use-mock-keychain", "--password-store=basic"] });
  await openAuthenticatedPage({ width: 1440, height: 1000 });
});

after(async () => {
  try {
    await closeAuthenticatedPage();
    await browser?.close();
    await stopWorker();
  } finally {
    if (originalVisualSource) {
      const source = resolve('src/editor/visual-edits.json');
      writeFileSync(source,originalVisualSource);
      assert.deepEqual(readFileSync(source),originalVisualSource,'the probe must restore the exact owner snapshot bytes');
    }
  }
  await stopAiProvider();
  await Promise.all([rm(statePath, { recursive: true, force: true }), rm(viteCachePath, { recursive: true, force: true }), rm(terminalDirectory, { recursive: true, force: true }), fixtureConfig?.cleanup()]);
});

async function waitForPublicIncident(reference, expectedText) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const response = await fetch(`${pageUrl}/incidents/${reference}`);
    const html = await response.text();
    if (response.status === 200 && html.includes(expectedText)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`The public snapshot did not contain ${expectedText} for ${reference}.`);
}

// A date and time input value `offsetMs` from now in the page's Los Angeles zone.
const localInput = (offsetMs) => page.evaluate((offset) => {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(Date.now() + offset));
  const part = (kind) => parts.find(entry => entry.type === kind).value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}, offsetMs);

async function verifyCompiledEdits() {
  const snapshot = JSON.parse(readFileSync(resolve('src/editor/visual-edits.json'), 'utf8'));
  const errors = [], recordError = error => errors.push(error.message);
  page.on('pageerror', recordError);
  const paths = [...new Set(['/app', ...snapshot.edits.map(edit => edit.path)])];
  try {
    for (const path of paths) {
      await page.goto(appUrl + path, { waitUntil: 'domcontentloaded' });
      await operatorHydrated(page);
      const check = async () => {
        for (const edit of snapshot.edits.filter(edit => edit.target.navigation || edit.path === path)) await page.waitForFunction(edit => {
          const matches = edit.target.navigation
            ? [...document.querySelectorAll('nav a[href]')].filter(link => new URL(link.href).pathname === edit.target.navigation.href)
            : [...document.querySelectorAll(edit.target.selector)];
          if (matches.length !== 1) return false;
          const element = matches[0];
          if (edit.change.text !== undefined && element.textContent.replace(/\s+/g, ' ').trim() !== edit.change.text.replace(/\s+/g, ' ').trim()) return false;
          const probe = document.createElement('div');
          for (const [name, value] of Object.entries(edit.change.styles || {})) {
            probe.style.setProperty(name, value);
            if (element.style.getPropertyValue(name) !== probe.style.getPropertyValue(name)) return false;
          }
          return true;
        }, edit);
      };
      await check(); await page.reload({ waitUntil: 'domcontentloaded' }); await operatorHydrated(page); await check();
    }
    assert.deepEqual(errors, [], 'owner edits preserve a healthy application');
  } finally { page.off('pageerror', recordError); }
}

async function api(path, method = 'GET', body) {
  const response = await appFetch(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${await response.clone().text()}`);
  return response.status === 204 ? null : response.json();
}
const saved = () => page.locator('.autosave-status.is-saved').waitFor();
const readIncident = async id => (await api(`/api/app/incidents/${id}`)).incident;

const wordingFields = locator => locator.locator('dl > div').evaluateAll(rows => rows.map(row => ({
  label: row.querySelector('dt').textContent,
  value: row.querySelector('dd').textContent,
})));

async function previewScreens(screen, name) {
  if (!process.env.LAMP_SCREENSHOTS) return;
  await mkdir(process.env.LAMP_SCREENSHOTS, { recursive: true });
  try {
    for (const width of [1440, 390]) {
      await screen.setViewportSize({ width, height: 1000 });
      await screen.screenshot({ path: join(process.env.LAMP_SCREENSHOTS, `${width}-${name}.png`), fullPage: true });
    }
  } finally { await screen.setViewportSize({ width: 1440, height: 1000 }); }
}

async function assertAssistantDisclosure(id, t) {
  const panel = page.getByRole('region', { name: 'Brief', exact: true });
  const toggle = panel.getByRole('button', { name: 'Brief', exact: true });
  await toggle.waitFor();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'an incident without alerts starts with its brief collapsed');
  const count = aiRequests.length;
  await toggle.click();
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  const disclosure = panel.locator('details.brief-disclosure');
  assert.equal(await disclosure.evaluate(element => element.open), false, 'the assistant input starts collapsed');
  assert.equal(await page.getByLabel('Assistant input', { exact: true }).isVisible(), false);
  await disclosure.locator('summary').click();
  const displayed = JSON.parse(await page.getByLabel('Assistant input', { exact: true }).textContent());
  assert.deepEqual(displayed, (await api(`/api/app/incidents/${id}/brief`)).brief);
  assert.equal(aiRequests.length, count, 'opening and reading the disclosure makes no model request');
  const before = await readIncident(id);
  aiAnswer = {
    affectedAudience: { text: before.draft.affectedAudience, sources: ['C1'] },
    customerImpact: { text: before.draft.customerImpact, sources: ['C1'] },
    whatStillWorks: { text: '', sources: [] }, details: { text: '', sources: [] },
  };
  try {
    const response = page.waitForResponse(response => response.url().endsWith(`/incidents/${id}/ai-suggestion`) && response.request().method() === 'POST');
    await page.getByRole('button', { name: 'Suggest update', exact: true }).click();
    const result = await response;
    assert.equal(result.status(), 200);
    await page.locator('.ai-suggestion [role=status]').filter({ hasText: 'Suggestion filled the editable text.' }).waitFor();
    assert.equal(aiRequests.length, count + 1);
    const sent = JSON.parse(aiRequests.at(-1).messages.find(message => message.role === 'user').content);
    assert.deepEqual(displayed, sent, 'the operator disclosure equals the actual provider user message');
    assert.deepEqual((await result.json()).brief, sent);
    assert.equal(await incidentComposer(page).impact.inputValue(), before.draft.customerImpact);
    await saved();
    assert.deepEqual((await readIncident(id)).updates, before.updates, 'a successful suggestion does not publish');
    if (process.env.LAMP_SCREENSHOTS) {
      await mkdir(process.env.LAMP_SCREENSHOTS, { recursive: true });
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
        await panel.scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(process.env.LAMP_SCREENSHOTS, `${width}-incident-brief.png`), fullPage: true });
      }
      await page.setViewportSize({ width: 1440, height: 1000 });
    }
    t.diagnostic('PROBE DRAFT-004 acceptance 6: expand native Assistant input then request successful synthetic suggestion -> parsed disclosure equals captured provider user message; expansion alone makes no model request');
  } finally { aiAnswer = null; }
}

async function assertPublicationAfterAiTimeout(width, t) {
  const viewport = page.viewportSize();
  assert.equal(viewport.width, width);
  const surface = width === 390 ? 'mobile' : 'desktop';
  const component = (await api('/api/app/components', 'POST', {
    name: `Dispatch API on ${surface}`, description: '', groupId: null, internal: false, displayOrder: 0, note: '',
  })).component;
  const title = `Dispatch confirmations are delayed on ${surface}`;
  const { incident } = await api('/api/app/incidents', 'POST', {
    title, components: [{ componentId: component.id, state: 'Degraded performance', relationship: 'Primary' }],
  });
  const { id, reference } = incident;
  t.after(async () => {
    await api(`/api/app/incidents/${id}`, 'DELETE', { reason: 'Remove the browser proof fixture.' });
    await api(`/api/app/components/${component.id}`, 'DELETE');
  });
  const wording = {
    lifecycle: 'Identified',
    affectedAudience: `Customers checking dispatch on ${surface}.`,
    customerImpact: `Dispatch confirmations on ${surface} may take a few extra minutes.`,
    whatStillWorks: 'Order history remains available.',
    details: 'Accepted orders keep their place in the dispatch queue.',
    nextUpdateAt: new Date(Math.floor(Date.now() / 60_000) * 60_000 + 3_600_000).toISOString(),
  };
  await api(`/api/app/incidents/${id}/draft`, 'PUT', wording);
  await page.goto(`${appUrl}/app/incidents/${id}`);
  await operatorHydrated(page);
  await saved();
  const composer = incidentComposer(page);
  assert.equal(await composer.impact.inputValue(), wording.customerImpact);
  const before = await readIncident(id);
  assert.deepEqual(before.updates, []);
  const suggestion = page.getByRole('button', { name: 'Suggest update', exact: true });
  const deadlineError = page.locator('.ai-suggestion [role=status]').filter({ hasText: 'did not answer before the request deadline' });
  await suggestion.scrollIntoViewIfNeeded();

  const requestCount = aiRequests.length;
  const held = [];
  unansweredAiRequests = held;
  try {
    const limit = 20_000;
    const started = performance.now();
    const [, elapsed] = await Promise.all([
      suggestion.click({ timeout: limit }),
      deadlineError.waitFor({ state: 'visible', timeout: limit }).then(() => performance.now() - started),
    ]);
    assert.ok(elapsed <= limit, `the ${width}-wide composer reported the missed deadline after ${Math.round(elapsed)} ms`);
    assert.equal(aiRequests.length, requestCount + 1);
    assert.equal(held.length, 1, 'the real suggestion reached the unanswered provider');
    const [{ method, path, payload, response }] = held;
    assert.equal(method, 'POST');
    assert.equal(path, '/v1');
    const brief = JSON.parse(payload.messages.find(message => message.role === 'user').content);
    assert.equal(brief.incident.reference, reference);
    assert.equal(brief.incident.title, title);
    assert.equal(response.headersSent, false, 'the provider sent no response headers');
    assert.equal(response.writableEnded, false, 'the provider did not end the response');
    t.diagnostic(`PROBE DRAFT-003 2: ${width}-wide Suggest update reached the unanswered provider and showed the composer deadline error in ${Math.round(elapsed)} ms`);
    if (process.env.LAMP_DRAFT_DEADLINE_PROOF) {
      await deadlineError.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(process.env.LAMP_DRAFT_DEADLINE_PROOF, `${width}-draft-deadline.png`) });
    }
  } finally {
    unansweredAiRequests = undefined;
    for (const { response } of held) response.destroy();
  }

  const afterTimeout = await readIncident(id);
  assert.deepEqual(afterTimeout.draft, before.draft, 'the timeout preserves the saved draft');
  assert.deepEqual(afterTimeout.updates, before.updates, 'the timeout leaves publication to the operator');
  assert.equal(await composer.impact.inputValue(), wording.customerImpact);
  assert.equal(await composer.publish.isEnabled(), true);
  await composer.publish.click();
  await page.locator('.publication-confirmation').getByText('Published.', { exact: true }).waitFor();
  const { updates } = await readIncident(id);
  assert.equal(updates.length, 1, 'the operator committed one immediate update');
  const [update] = updates;
  for (const [key, value] of Object.entries(wording)) assert.equal(update[key], value, `published ${key}`);

  const { settings } = await api('/api/app/page-settings');
  const timeZone = 'America/Los_Angeles';
  assert.equal(settings.timezone, timeZone);
  assert.equal(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), 'Australia/Brisbane');
  const publicationInstant = new Date(update.publishedAt);
  const date = new Intl.DateTimeFormat('en-US', { timeZone, month: 'short', day: 'numeric', year: 'numeric' }).format(publicationInstant);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(publicationInstant);
  const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
  const timestamp = timeline.locator(`li[data-update-id="${update.id}"] > span`);
  await timestamp.waitFor({ state: 'visible' });
  const displayed = await timestamp.innerText();
  assert.equal(displayed, `${date}, ${time} Los Angeles time`, 'the committed update shows its publication time in the page zone');
  t.diagnostic(`PROBE PAGE-002 3: ${width}-wide Brisbane browser Timeline update ${update.id} at ${update.publishedAt} displays ${displayed}`);
  if (process.env.LAMP_SCREENSHOTS) {
    await mkdir(process.env.LAMP_SCREENSHOTS, { recursive: true });
    await timeline.screenshot({ path: join(process.env.LAMP_SCREENSHOTS, `${width}-operator-publication-time.png`) });
  }

  await waitForPublicIncident(reference, wording.customerImpact);
  const publicPage = await browser.newPage({ viewport });
  try {
    const response = await publicPage.goto(`${pageUrl}/incidents/${reference}`);
    assert.equal(response.status(), 200);
    assert.equal(await publicPage.locator('article.incident h1').textContent(), title);
    const article = publicPage.locator(`article.update[data-update-id="${update.id}"]`);
    assert.equal(await article.locator('.update-head > strong').textContent(), wording.lifecycle);
    assert.equal(await article.locator('.update-head time').getAttribute('datetime'), update.publishedAt);
    const fields = Object.fromEntries((await wordingFields(article)).map(({ label, value }) => [label, value]));
    assert.equal(fields['Who is affected'], wording.affectedAudience);
    assert.equal(fields['Customer impact'], wording.customerImpact);
    assert.equal(fields['What still works'], wording.whatStillWorks);
    assert.equal(fields['Additional details'], wording.details);
    assert.equal(await article.locator('dl time').getAttribute('datetime'), wording.nextUpdateAt);
    if (process.env.LAMP_DRAFT_DEADLINE_PROOF) {
      await publicPage.screenshot({ path: join(process.env.LAMP_DRAFT_DEADLINE_PROOF, `${width}-draft-published.png`) });
    }
  } finally { await publicPage.close(); }
  t.diagnostic(`PROBE DRAFT-003 3: ${width}-wide Publish update committed the unchanged draft and its update ID, wording and times matched the unauthenticated incident permalink`);
}

// Start with a healthy public page before the incident journeys publish outages.
test('owner saves readable dark status card colours and a rejected edit stays private', { timeout: 180_000 }, async t => {
  await statusCardContrastFlow({ api, appUrl, pageUrl, browser, browserContext, diagnostic: message => t.diagnostic(message) });
});

test('TEAM-007 — audit labels identify people and subjects while filters and CSV retain machine keys', { timeout: 180_000 }, async () => {
  await (await import('./helpers/audit-labels-flow.mjs')).auditLabelsFlow({ page, appUrl, pageUrl, appFetch, screens: previewScreens });
});

test('TEAM-001 TEAM-004 TEAM-007 INCIDENT-014 — operator roles, permissions, audit and Settings chat identities', { timeout: 300_000 }, async t => {
  const {actors}=await (await import('./helpers/operator-roles-flow.mjs')).operatorRolesFlow({appFetch,appUrl,actors:roleActors});
  await (await import('./helpers/operator-roles-browser-flow.mjs')).operatorRolesBrowserFlow({page,appUrl,appFetch,actor:actors.viewer});
  await page.setViewportSize({width:1440,height:1000});
  await (await import('../chat-desk/settings-browser-flow.mjs')).chatLinksSettingsFlow({ browser, t });
});

// Preserve the private-note and queued-save journeys in the consolidated operator day.
async function observeAutosaveAcknowledgement(endpoint, key) {
  await page.evaluate(({ endpoint, key }) => {
    const nativeFetch = window.fetch;
    window[key] ??= {};
    window.fetch = async (input, init) => {
      const response = await nativeFetch(input, init);
      const path = new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
      if (path === endpoint && init?.method === 'PUT') {
        window[key].nativeAcknowledged = Date.now();
        window[key].nativeAcknowledgedPerformance = performance.now();
      }
      return response;
    };
  }, { endpoint, key });
}
async function assertAutosaveIntegrity(component, t) {
  const initial = { lifecycle: 'Investigating', affectedAudience: 'Initial audience', customerImpact: 'Service delays', whatStillWorks: 'Other services', details: 'Private draft', nextUpdateAt: '2027-09-08T14:00:00.000Z' };
  const openIncident = async () => {
    const { incident } = await api('/api/app/incidents', 'POST', { title: 'Autosave integrity', components: [{ componentId: component.id, state: 'Major outage', relationship: 'Primary' }] });
    await api(`/api/app/incidents/${incident.id}/draft`, 'PUT', initial);
    await page.goto(`${appUrl}/app/incidents/${incident.id}`);
    await operatorHydrated(page); await page.waitForLoadState('networkidle'); await saved();
    return incident;
  };
  const assertPrivateUnsaved = async () => {
    assert.equal(await page.getByRole('button', { name: /^(Publish update|Schedule update|Publish historical update)$/ }).isEnabled(), false);
    assert.equal(await page.locator('.autosave-status.is-saved').count(), 0);
  };
  await assertAutosaveDuringRefresh({ page, api, openIncident, assertPrivateUnsaved, initial }, t);
  await assertQueuedAutosaveDeadline({ page, api, openIncident, assertPrivateUnsaved, initial }, t);
}
function configuredDateTimeInput(iso, timezone) {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso));
  const part = kind => parts.find(entry => entry.type === kind).value;
  return `${part("year")}-${part("month")}-${part("day")}T${part("hour")}:${part("minute")}`;
}



// Delay only delivery of a real native GET, so a private-note refresh overlaps
// the draft debounce without changing either response bytes or write behavior.
async function assertAutosaveDuringRefresh({ page, api, openIncident, assertPrivateUnsaved, initial }, t) {
  const incident = await openIncident();
  const endpoint = `/api/app/incidents/${incident.id}`;
  const composer = incidentComposer(page);
  const field = composer.audience;
  const audience = "Latest audience while the private note refresh is pending";
  const note = "Native internal note overlapping an unsaved draft";
  const timings = {};
  let releaseRefresh, refreshEntered;
  const released = new Promise(resolve => { releaseRefresh = resolve; });
  const entered = new Promise(resolve => { refreshEntered = resolve; });
  const recordRequest = request => {
    if (request.method() === "PUT" && request.url().endsWith(`${endpoint}/draft`)) {
      timings.putDispatched = Date.now();
      timings.putBytes = JSON.parse(request.postData());
    }
  };
  const recordResponse = response => {
    if (response.request().method() === "GET" && response.url().endsWith(endpoint) && !timings.refreshReceived) {
      timings.refreshReceived = Date.now();
    }
    if (response.request().method() === "PUT" && response.url().endsWith(`${endpoint}/draft`)) {
      timings.putAcknowledged = Date.now();
      timings.putStatus = response.status();
    }
  };
  page.on("request", recordRequest);
  page.on("response", recordResponse);
  await page.evaluate(() => {
    window.autosaveRefreshProbe = {};
    document.querySelector('[aria-label="Who is affected"]').addEventListener("input", () => {
      window.autosaveRefreshProbe.finalEdit = Date.now();
        window.autosaveRefreshProbe.finalEditPerformance = performance.now();
    }, { once: true });
    const observer = new MutationObserver(() => {
      if (document.querySelector(".autosave-status")?.textContent === "Draft saved" && window.autosaveRefreshProbe.finalEdit) {
        window.autosaveRefreshProbe.saved = Date.now();
          window.autosaveRefreshProbe.savedPerformance = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await observeAutosaveAcknowledgement(endpoint + "/draft", "autosaveRefreshProbe");
  let handled = false; // Installed until unrouteAll: a one-shot route can strand a paused request.
  await page.route(`**${endpoint}`, async route => {
    if (handled) return route.continue();
    handled = true;
    assert.equal(route.request().method(), "GET");
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    refreshEntered();
    await released;
    timings.refreshDelivered = Date.now();
    await completeRoute(() => route.fulfill({ response }));
  });
  try {
    await composer.row("Notes");
    await page.getByLabel("Add a note", { exact: true }).fill(note);
    await page.getByRole("button", { name: "Save note", exact: true }).click();
    await entered;
    await page.getByText("Internal note saved.", { exact: true }).waitFor();
    await field.fill(audience);
    timings.finalEdit = await page.evaluate(() => window.autosaveRefreshProbe.finalEdit);
    await assertPrivateUnsaved();
    // Deliver the held refresh while this draft is unsaved. Do not assume a
    // particular debounce duration: faster autosaves can finish within a second.
    releaseRefresh();
    let deadlineError;
    await page.getByText("Draft saved", { exact: true })
      .waitFor({ timeout: Math.max(1, timings.finalEdit + 2000 - Date.now()) })
      .catch(error => { deadlineError = error; });
    // Preserve timing and persisted-byte evidence even when the deadline fails.
    await page.getByText("Draft saved", { exact: true }).waitFor();
    Object.assign(timings, await page.evaluate(() => window.autosaveRefreshProbe));
    t.diagnostic(JSON.stringify({ phase: "acknowledged", ...timings, elapsedToSaved: timings.saved - timings.finalEdit, deadlinePassed: !deadlineError }));
    await page.unrouteAll({ behavior: "wait" });
    const stored = (await api(endpoint)).incident;
    timings.storedDraft = stored.draft;
    assert.equal(stored.internalNotes[0].body, note);
    assert.deepEqual(timings.putBytes, { ...initial, affectedAudience: audience, componentChanges: [] });
    for (const [key, value] of Object.entries(timings.putBytes)) assert.deepEqual(stored.draft[key], value);
    await page.reload();
    await page.getByText("Draft saved", { exact: true }).waitFor();
    timings.reloadedDraft = {
      lifecycle: await composer.status(),
      affectedAudience: await field.inputValue(),
      customerImpact: await composer.impact.inputValue(),
      whatStillWorks: await composer.stillWorks.inputValue(),
      details: await composer.details.inputValue(),
      nextUpdateAt: await composer.nextUpdate.inputValue(),
    };
    t.diagnostic(JSON.stringify({ ...timings, elapsedToSaved: timings.saved - timings.finalEdit, deadlinePassed: !deadlineError }));
    const { settings } = await api("/api/app/page-settings");
    const { componentChanges, ...textFields } = timings.putBytes;
    assert.deepEqual((await api(endpoint)).incident.draft.componentChanges, componentChanges, "reload retains the acknowledged staged choices");
    assert.deepEqual(timings.reloadedDraft, { ...textFields, nextUpdateAt: configuredDateTimeInput(timings.putBytes.nextUpdateAt, settings.timezone) }, "reload restores every draft field, displaying the saved instant in the page zone");
    assert.equal(timings.putStatus, 200);
    assert.ok(timings.refreshDelivered > timings.finalEdit && timings.refreshReceived < timings.putDispatched);
    t.diagnostic(JSON.stringify({ phase: "acknowledgement-observers", nodeEventAfterSavedMs: timings.putAcknowledged - timings.saved, browserAckBeforeSavedMs: timings.savedPerformance - timings.nativeAcknowledgedPerformance }));
    assert.ok(timings.savedPerformance >= timings.nativeAcknowledgedPerformance, "Saved must follow the native acknowledgement in the browser");
    assert.ok(!deadlineError && timings.saved - timings.finalEdit < 2000, "an unrelated incident refresh must not postpone saving beyond two seconds");
  } finally {
    releaseRefresh();
    page.off("request", recordRequest);
    page.off("response", recordResponse);
    await page.unrouteAll({ behavior: "wait" });
  }
}

// Hold only an acknowledgement from a real native PUT. The latest edit must
// keep its original debounce while the earlier write retains serialization.
async function assertQueuedAutosaveDeadline({ page, api, openIncident, assertPrivateUnsaved, initial }, t) {
  const incident = await openIncident();
  const endpoint = `/api/app/incidents/${incident.id}/draft`;
  const field = incidentComposer(page).audience;
  const earlier = "Earlier audience awaiting its native acknowledgement";
  const latest = "Latest audience edited while the earlier save is pending";
  const writes = [];
  const timings = {};
  let releaseFirst, enteredFirst;
  const release = new Promise(resolve => { releaseFirst = resolve; });
  const entered = new Promise(resolve => { enteredFirst = resolve; });
  const onRequest = request => {
    if (request.method() === "PUT" && request.url().endsWith(endpoint)) writes.push({ at: Date.now(), body: JSON.parse(request.postData()) });
  };
  const onResponse = response => {
    if (response.request().method() === "PUT" && response.url().endsWith(endpoint)) {
      const body = JSON.parse(response.request().postData());
      timings[body.affectedAudience === earlier ? "earlierAcknowledged" : "latestAcknowledged"] = Date.now();
      assert.equal(response.status(), 200);
    }
  };
  page.on("request", onRequest);
  page.on("response", onResponse);
  let handled = false; // Installed until unrouteAll: a one-shot route can strand a paused request.
  await page.route(`**${endpoint}`, async route => {
    if (handled) return route.continue();
    handled = true;
    const response = await route.fetch();
    assert.equal(response.status(), 200);
    timings.earlierPersisted = Date.now();
    enteredFirst();
    await release;
    await completeRoute(() => route.fulfill({ response }));
  });
  try {
    await observeAutosaveAcknowledgement(endpoint, "queuedAutosaveProbe");
    await field.fill(earlier);
    await entered;
    await field.fill("Intermediate audience coalesced into the latest edit");
    await page.evaluate(() => {
      window.queuedAutosaveProbe ??= {};
      document.querySelector('[aria-label="Who is affected"]').addEventListener("input", () => {
        window.queuedAutosaveProbe.finalEdit = Date.now();
        window.queuedAutosaveProbe.finalEditPerformance = performance.now();
      }, { once: true });
      const observer = new MutationObserver(() => {
        if (window.queuedAutosaveProbe.finalEdit && document.querySelector(".autosave-status")?.textContent === "Draft saved") {
          window.queuedAutosaveProbe.saved = Date.now();
          window.queuedAutosaveProbe.savedPerformance = performance.now();
          observer.disconnect();
        }
      });
      observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await field.fill(latest);
    timings.finalEdit = await page.evaluate(() => window.queuedAutosaveProbe.finalEdit);
    await assertPrivateUnsaved();
    assert.equal((await api(`/api/app/incidents/${incident.id}`)).incident.draft.affectedAudience, earlier);
    await page.waitForTimeout(Math.max(0, timings.finalEdit + 1000 - Date.now()));
    assert.equal(writes.length, 1, "the latest edit must not overtake the unacknowledged write");
    releaseFirst();
    let deadlineError;
    await page.getByText("Draft saved", { exact: true }).waitFor({ timeout: Math.max(1, timings.finalEdit + 2000 - Date.now()) }).catch(error => { deadlineError = error; });
    await page.getByText("Draft saved", { exact: true }).waitFor();
    Object.assign(timings, await page.evaluate(() => window.queuedAutosaveProbe));
    timings.writes = writes;
    timings.elapsedToSaved = timings.saved - timings.finalEdit;
    timings.deadlinePassed = !deadlineError;
    t.diagnostic(JSON.stringify(timings));
    assert.equal(writes.length, 2, "pending edits must coalesce into one latest write");
    assert.deepEqual(writes[1].body, { ...initial, affectedAudience: latest, componentChanges: [] });
    assert.ok(writes[1].at >= timings.earlierAcknowledged, "writes must remain serialized");
    t.diagnostic(JSON.stringify({ phase: "acknowledgement-observers", nodeEventAfterSavedMs: timings.latestAcknowledged - timings.saved, browserAckBeforeSavedMs: timings.savedPerformance - timings.nativeAcknowledgedPerformance }));
    assert.ok(timings.savedPerformance >= timings.nativeAcknowledgedPerformance, "Draft saved must follow the native acknowledgement in the browser");
    const stored = (await api(`/api/app/incidents/${incident.id}`)).incident.draft;
    for (const [key, value] of Object.entries(writes[1].body)) assert.deepEqual(stored[key], value);
    await page.reload();
    await page.getByText("Draft saved", { exact: true }).waitFor();
    assert.equal(await field.inputValue(), latest);
    assert.ok(!deadlineError && timings.elapsedToSaved < 2000, "waiting for an earlier save must count toward the latest edit's two-second deadline");
  } finally {
    releaseFirst();
    page.off("request", onRequest);
    page.off("response", onResponse);
    await page.unrouteAll({ behavior: "wait" });
  }
}
// One operator day: configure, draft, recover a failed save, resolve a
// concurrent edit, schedule a publication, communicate recovery, and report.
test('INCIDENT-001 INCIDENT-004 INCIDENT-005 UPDATE-002 UPDATE-004 UPDATE-005 UPDATE-006 UPDATE-011 UPDATE-013 DRAFT-002 DRAFT-003 DRAFT-004 HIST-002 AGENT-005 SETUP-001 NOTIFY-019 — compiled visual edits and the operator publication journey', { timeout: 600_000 }, async t => {
  await verifyCompiledEdits();
  await updateReachBrowserFlow({ browser, diagnostic: message => t.diagnostic(message) });
  await suggestedUpdateFlow({ page, appUrl, api, screens: previewScreens,
    configureSuggestion: answer => { aiAnswer = answer; }, diagnostic: message => t.diagnostic(message) });
  await page.goto(`${appUrl}/app`); await operatorHydrated(page);
  await page.getByRole('region', { name: 'Your public page' }).waitFor();
  const { live } = await api('/api/app/overview/live');
  assert.equal(live.sender.state, 'local', 'local mail never claims provider verification');
  // Settings takes the rail over: its menu replaces the daily one, and a destination opens its pane.
  const rail = page.getByRole('complementary', { name: 'Operator navigation', exact: true });
  await rail.getByRole('navigation', { name: 'Workspace sections', exact: true }).getByRole('link', { name: 'Settings', exact: true }).click();
  const settingsMenu = rail.getByRole('navigation', { name: 'Settings sections', exact: true });
  await settingsMenu.getByRole('link', { name: 'Writing', exact: true }).click();
  await page.getByRole('heading', { level: 1, name: 'Writing', exact: true }).waitFor();
  assert.equal(new URL(page.url()).hash, '#writing');
  assert.equal(await settingsMenu.getByRole('link', { name: 'Writing', exact: true }).getAttribute('aria-current'), 'page');
  assert.equal(await rail.getByRole('navigation', { name: 'Workspace sections', exact: true }).count(), 0, 'the Settings menu replaces the daily menu');
  const tone = 'Lead with customer impact and the next update commitment.';
  await page.getByRole('textbox', { name: 'Tone instructions', exact: true }).fill(tone);
  await page.getByRole('status').filter({ hasText: /^Saved · live$/ }).waitFor();
  await page.reload(); await operatorHydrated(page);
  try { assert.equal(await page.getByRole('textbox', { name: 'Tone instructions', exact: true }).inputValue(), tone); }
  catch (cause) {
    const current = new URL(page.url());
    process.stderr.write(`Writing reload diagnostic: ${current.pathname}${current.hash}; ${JSON.stringify(await page.locator('h1, .ai-assistance-card, [role=alert]').allTextContents())}\n`);
    throw cause;
  }
  await page.getByRole('link', { name: 'Notifications', exact: true }).click();
  await page.getByLabel('Sender display name', { exact: true }).fill('Journey status');
  await page.getByLabel('Reply-to address', { exact: true }).fill('support@journey.example');
  await page.getByLabel('Subject prefix', { exact: true }).fill('[Journey status]');
  const emailHeader = 'A customer service update from the checkout response team.';
  const emailFooter = 'Keep this update for the next checkout recovery briefing.';
  await page.getByRole('textbox', { name: /^Email header/ }).fill(emailHeader);
  await page.getByRole('textbox', { name: /^Email footer/ }).fill(emailFooter);
  await page.getByRole('status').filter({ hasText: /^Saved · live$/ }).waitFor();
  await page.reload(); await operatorHydrated(page);
  assert.equal(await page.getByLabel('Reply-to address', { exact: true }).inputValue(), 'support@journey.example');
  await settingsMenu.getByRole('link', { name: 'Overview', exact: true }).click();
  await page.waitForURL(url => url.pathname === '/app');
  await rail.getByRole('navigation', { name: 'Workspace sections', exact: true }).waitFor();
  // The addresses Settings and Subscribers replaced still land where their content went.
  for (const [old, landing, content] of [['/app/page', '/app/settings#page', 'What Lamp checked'], ['/app/deliveries', '/app/subscribers?view=log', 'Delivery records'], ['/app/alerts', '/app/settings#tools', 'Connect a tool']]) {
    await page.goto(`${appUrl}${old}`); await operatorHydrated(page);
    await page.getByRole('region', { name: content, exact: true }).waitFor();
    const landed = new URL(page.url());
    assert.equal(`${landed.pathname}${landed.search}${landed.hash}`, landing, `${old} lands on ${landing}`);
  }


  await page.goto(`${appUrl}/app/components`); await operatorHydrated(page);
  if (!await page.getByRole('dialog').count()) await page.getByRole('button', { name: 'Add component', exact: true }).first().click();
  await page.getByLabel('Component name', { exact: true }).fill('Journey checkout API');
  await page.getByLabel(/Description/).fill('Customer checkout and card authorization.');
  await page.getByRole('button', { name: 'Create component', exact: true }).click();
  await page.locator('.component-row-summary').getByText('Journey checkout API', { exact: true }).waitFor();
  const component = (await api('/api/app/components')).components.find(row => row.name === 'Journey checkout API');
  assert.ok(component);

  await page.goto(`${appUrl}/app/incidents/new`); await operatorHydrated(page);
  const form = newIncidentForm(page);
  await form.title.fill('Checkout requests are delayed');
  await form.impact.fill('Card authorizations are timing out.');
  await form.addComponent(component.name);
  const componentState = page.getByLabel(`${component.name} state with this update`, { exact: true });
  assert.equal(await componentState.inputValue(), '', 'adding a component does not choose a state');
  await componentState.selectOption({ label: 'Partly down' });
  await form.audience.fill('Customers checking out in the US.');
  await form.nextUpdate.fill('2027-09-08T14:00');
  await form.option('Details');
  await page.getByLabel('Details', { exact: true }).fill('Follow https://support.example.test/checkout for recovery advice.');
  await form.option('Save as private draft');
  await page.waitForURL(url => /^\/app\/incidents\/[0-9A-Z]{26}$/.test(url.pathname));
  const id = new URL(page.url()).pathname.split('/').at(-1);
  await saved();
  let incident = await readIncident(id);
  assert.equal(incident.updates.length, 0, 'saving does not publish');
  assert.equal(incident.components.find(row => row.componentId === component.id)?.state, 'Partially unavailable');
  const composer = incidentComposer(page);
  await page.reload(); await operatorHydrated(page); await saved();
  assert.equal(await composer.impact.inputValue(), incident.draft.customerImpact);
  await page.getByLabel(`${component.name} state with this update`, { exact: true }).selectOption('Major outage');
  await saved();
  await composer.option('Details');
  const internalWording = 'Internal https://db-prod-3.internal/x and https://10.0.0.5/x need operator review.';
  await composer.details.fill(internalWording); await saved();
  const findings = page.getByRole('status', { name: 'Wording findings', exact: true });
  await findings.getByText('db-prod-3.internal', { exact: true }).waitFor();
  await findings.getByText('10.0.0.5', { exact: true }).waitFor();
  assert.equal((await readIncident(id)).draft.details, internalWording, 'internal-address advice preserves the saved wording');
  assert.equal(await composer.publish.isEnabled(), true, 'internal-address findings remain advisory');
  await composer.details.fill(incident.draft.details); await saved();
  await assertAssistantDisclosure(id, t);
  await assertAutosaveIntegrity(component, t);
  await page.goto(`${appUrl}/app/incidents/${id}`); await operatorHydrated(page); await saved();


  // The displayed draft survives a transport failure and an explicit retry.
  const endpoint = `**/api/app/incidents/${id}/draft`;
  let failed = false;
  await page.route(endpoint, async route => {
    if (!failed && route.request().method() === 'PUT') { failed = true; await route.abort(); }
    else await route.continue();
  });
  await composer.impact.fill('Some card authorizations fail; existing orders remain safe.');
  await page.locator('.autosave-status.is-error').waitFor();
  assert.equal(await composer.publish.isEnabled(), false, 'unsaved bytes cannot publish');
  await page.getByRole('button', { name: 'Retry save', exact: true }).click();
  await saved(); await page.unroute(endpoint);
  await page.reload(); await operatorHydrated(page); await saved();
  assert.equal(await composer.impact.inputValue(), 'Some card authorizations fail; existing orders remain safe.');

  // Two real tabs must not silently replace each other's acknowledged draft.
  const stale = await browserContext.newPage();
  try {
    await stale.goto(page.url()); await operatorHydrated(stale);
    await stale.locator('.autosave-status.is-saved').waitFor();
    await composer.audience.fill('US customers paying by card.'); await saved();
    await incidentComposer(stale).audience.fill('A stale tab must not erase the newer audience.');
    await stale.locator('.autosave-status.is-error').waitFor();
    assert.equal((await readIncident(id)).draft.affectedAudience, 'US customers paying by card.');
    assert.equal(await incidentComposer(stale).publish.isEnabled(), false);
  } finally { await stale.close(); }

  // Schedule… from the + closes the menu and opens its panel; Done closes the panel and the time stays chosen.
  await composer.option('Schedule…');
  await page.getByLabel('Scheduled publication date and time').fill('2027-09-08T13:30');
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  assert.equal(await page.getByRole('menu').count(), 0, 'choosing an entry closes the menu');
  assert.equal(await page.getByLabel('Scheduled publication date and time').inputValue(), '2027-09-08T13:30', 'a closed panel keeps its time');
  await page.getByRole('button', { name: 'Schedule update', exact: true }).click();
  await page.getByText('Update scheduled. It stays private until then.', { exact: true }).waitFor();
  await page.reload(); await operatorHydrated(page); await saved();
  await composer.option('Schedule…');
  assert.equal(await page.getByLabel('Scheduled publication date and time').inputValue(), '2027-09-08T13:30');
  assert.ok((await readIncident(id)).draft.scheduledPublishAt);
  await composer.impact.fill('Checkout retries can succeed while we restore capacity.'); await saved();
  assert.equal((await readIncident(id)).draft.scheduledPublishAt, null, 'editing revokes a prior schedule');
  await page.getByRole('radio', { name: 'Now', exact: true }).check();
  await composer.setStatus('Identified');
  const submitted = {
    lifecycle: 'Identified',
    affectedAudience: 'US customers paying by card.',
    customerImpact: 'Checkout retries can succeed while we restore capacity.',
    whatStillWorks: 'Existing orders and saved receipts remain available.',
    details: 'Follow https://support.example.test/checkout for recovery advice.',
    nextUpdateAt: '2027-09-08T21:00:00.000Z',
  };
  await composer.option('What still works');
  await composer.stillWorks.fill(submitted.whatStillWorks);
  await saved();
  const settings = (await api('/api/app/page-settings')).settings;
  assert.equal(settings.timezone, 'America/Los_Angeles');
  assert.equal(settings.pageName, 'Atlas Cloud Status');
  const staged = (await readIncident(id)).draft;
  for (const [key, value] of Object.entries(submitted)) assert.equal(staged[key], value, `saved ${key}`);
  const heading = `${incident.reference}: Checkout requests are delayed`;
  const expectedFields = [
    { label: 'Who is affected', value: submitted.affectedAudience },
    { label: 'Customer impact', value: submitted.customerImpact },
    { label: 'What still works', value: submitted.whatStillWorks },
    { label: 'Next update by', value: 'Sep 8, 2027, 14:00 UTC-7' },
    { label: 'Additional details', value: submitted.details },
    { label: 'Component state', value: 'Journey checkout API: Working → Down' },
  ];
  const panel = page.locator('.preview-panel');
  await panel.getByText(submitted.whatStillWorks, { exact: true }).waitFor();
  assert.equal(await panel.locator('.preview-type').textContent(), 'Public page');
  assert.equal(await panel.locator('h3').textContent(), heading);
  assert.equal(await panel.locator('.state-pill').textContent(), submitted.lifecycle);
  const pagePreview = await wordingFields(panel);
  assert.deepEqual(pagePreview, expectedFields);
  assert.equal((await readIncident(id)).updates.length, 0, 'preview leaves the draft private');
  assert.equal((await (await fetch(`${pageUrl}/`)).text()).includes(submitted.customerImpact), false);
  await previewScreens(page, 'page-preview');
  assert.equal(await panel.getByRole('button', { name: /^Email/ }).count(), 0);
  assert.equal(await panel.locator('iframe').count(), 0);
  const { preview: { email } } = await api(`/api/app/incidents/${id}`);
  assert.equal(email.replyTo, settings.emailBranding.replyTo);
  assert.equal(email.subject, `[Journey status] Atlas Cloud Status: [${incident.reference}] Checkout requests are delayed`);
  const emailBody = ['Atlas Cloud Status', emailHeader, heading, 'Status: Identified',
    ...expectedFields.map(field => `${field.label}: ${field.value}`), 'Incident impact: Critical', emailFooter];
  const emailDocument = await browserContext.newPage();
  try {
    await emailDocument.route('**/*', route => route.abort());
    await emailDocument.setContent(email.html);
    const customerText = (await emailDocument.locator('body').innerText()).replace(/\s+/g, ' ');
    for (const paragraph of emailBody) assert.ok(customerText.includes(paragraph), 'the actual branded email retains every populated field');
  } finally { await emailDocument.close(); }
  await page.getByRole('button', { name: 'Suggest update', exact: true }).click();
  await page.locator('.ai-suggestion [role=status]').filter({ hasText: /503|intentionally unavailable/i }).waitFor();
  assert.equal(await composer.publish.isEnabled(), true, 'a failed suggestion leaves ordinary publication usable');
  await composer.publish.click();
  await page.locator('.publication-confirmation').waitFor();
  incident = await readIncident(id);
  const first = incident.updates[0];
  await publishedIncidentState({ page, composer, component, update: first, screens: previewScreens });
  assert.equal(first.customerImpact, 'Checkout retries can succeed while we restore capacity.');
  await waitForPublicIncident(incident.reference, first.customerImpact);
  for (const [key, value] of Object.entries(submitted)) assert.equal(first[key], value, `published ${key}`);
  const publicPage = await browserContext.newPage();
  try {
    await publicPage.goto(`${pageUrl}/incidents/${incident.reference}`);
    assert.equal(await publicPage.locator('article.incident h1').textContent(), 'Checkout requests are delayed');
    const update = publicPage.locator('article.update').filter({ hasText: submitted.customerImpact });
    assert.equal(await update.locator('.update-head > strong').textContent(), submitted.lifecycle);
    assert.deepEqual(await wordingFields(update), pagePreview, 'publication retains the previewed fields');
    assert.equal(await update.locator('dl time').getAttribute('datetime'), submitted.nextUpdateAt);
    await previewScreens(publicPage, 'published-preview');
  } finally { await publicPage.close(); }
  assert.equal(await composer.impact.inputValue(), '', 'the next update begins with a fresh draft');
  await emptyAudienceReason({ page, composer, audience: 'US customers paying by card.', screens: previewScreens });

  await composer.row('Notes');
  const note = 'The database team is privately investigating a connection pool.';
  await page.getByLabel('Add a note', { exact: true }).fill(note);
  await page.getByRole('button', { name: 'Save note', exact: true }).click();
  await page.getByText('Internal note saved.', { exact: true }).waitFor();
  assert.ok((await readIncident(id)).internalNotes.some(row => row.body === note));
  assert.equal((await (await fetch(`${pageUrl}/incidents/${incident.reference}`)).text()).includes(note), false);

  await composer.impact.fill('Checkout capacity has improved, but requests remain slower than usual.');
  await composer.nextUpdate.fill('2027-09-08T14:00');
  await page.getByLabel(`${component.name} state with this update`, { exact: true }).selectOption('Degraded performance');
  await saved();
  await composer.publish.click();
  await page.waitForFunction(() => document.querySelector('.composer-panel textarea')?.value === '');

  await composer.openDraft();
  await composer.setStatus('Resolved');
  await composer.audience.fill('US customers paying by card.');
  await composer.impact.fill('Checkout authorizations are working normally.');
  await composer.option('Details');
  await composer.details.fill('Follow https://support.example.test/checkout for any remaining questions.');
  await saved();
  assert.equal(await composer.nextUpdate.count(), 0, 'resolution needs no further update promise');
  await composer.publish.click();
  await page.locator('.next-draft-toggle[aria-expanded="false"]').waitFor();
  await page.locator('.live-preview').getByText('Checkout authorizations are working normally.', { exact: true }).waitFor();
  incident = await readIncident(id);
  assert.equal(incident.lifecycle, 'Resolved');
  await publishedIncidentState({ page, composer, component, update: incident.updates.find(update => update.lifecycle === 'Resolved'), resolved: true, claimLabel: 'Slow', screens: previewScreens });
  assert.deepEqual(incident.updates.find(row => row.id === first.id), first, 'later publications preserve the original update');
  await waitForPublicIncident(incident.reference, 'Checkout authorizations are working normally.');
  await page.goto(`${pageUrl}/incidents/${incident.reference}`);
  await page.getByRole('link', { name: 'https://support.example.test/checkout', exact: true }).first().waitFor();

  // The same operator finishes the private report and publishes it deliberately.
  await page.goto(`${appUrl}/app/incidents/${id}`); await operatorHydrated(page);
  const report = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Post-incident report', exact: true }) });
  await composer.row('Post-incident report');
  const reportPath = `/api/app/incidents/${id}/report`;
  assert.equal((await api(reportPath)).owed, false, 'a newly resolved severe incident is not due before seven days');
  assert.equal(await report.getByRole('button', { name: 'Waive report reminder', exact: true }).count(), 0, 'there is no reminder to waive before the policy marks it owed');
  const minor = (await api('/api/app/incidents', 'POST', { title: 'Synthetic Lamp minor checkout delay', components: [{ componentId: component.id, state: 'Degraded performance', relationship: 'Primary' }] })).incident;
  for (const lifecycle of ['Identified', 'Resolved']) {
    await api(`/api/app/incidents/${minor.id}/draft`, 'PUT', { lifecycle, affectedAudience: 'Synthetic Lamp shoppers', customerImpact: 'Checkout remained available with slower responses.', whatStillWorks: 'Orders could still be placed.', details: '', nextUpdateAt: lifecycle === 'Resolved' ? null : new Date(Date.now() + 3_600_000).toISOString() });
    await api(`/api/app/incidents/${minor.id}/publish`, 'POST', { channels: [] });
  }
  assert.equal((await api(`/api/app/incidents/${minor.id}/report`)).owed, false);
  assert.ok(!(await api('/api/app/reports/owing')).incidentIds.includes(minor.id));
  await page.goto(`${appUrl}/app/incidents/${minor.id}#post-incident-report`); await operatorHydrated(page);
  await report.getByRole('button', { name: 'Draft report', exact: true }).waitFor();
  assert.equal(await report.getByRole('button', { name: 'Draft report', exact: true }).isEnabled(), true, 'an optional report can still be drafted');
  assert.equal(await report.getByRole('button', { name: 'Waive report reminder', exact: true }).count(), 0, 'a minor incident offers no owed-report reminder action');
  const firstReport = {
    Summary: 'Checkout latency returned to normal.',
    Timeline: 'Requests slowed before traffic was shifted to the standby.',
    Cause: 'The primary database exhausted its connection pool.',
    Remediation: 'We shifted traffic and added a pool saturation alert.',
  };
  for (const [field, value] of Object.entries(firstReport)) await report.getByRole('textbox', { name: field, exact: true }).fill(value);
  await report.getByRole('button', { name: 'Publish report', exact: true }).click();
  await report.locator('[role="status"][data-publication-state="confirmed"]').waitFor();
  await waitForPublicIncident(minor.reference, firstReport.Summary);
  await page.goto(`${appUrl}/app/incidents/${id}#post-incident-report`); await operatorHydrated(page);
  const drafting = page.waitForResponse(response => response.url().endsWith(`${reportPath}/draft`) && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Draft report', exact: true }).click();
  const draftResponse = await drafting;
  assert.equal(draftResponse.status(), 200);
  const generatedReport = await draftResponse.json();
  await report.getByRole('status').filter({ hasText: /saved privately/ }).waitFor();
  assert.equal(await report.getByLabel('Summary', { exact: true }).inputValue(), generatedReport.report.summary);
  assert.equal(await report.getByLabel('Timeline', { exact: true }).inputValue(), generatedReport.report.timeline);
  assert.ok(generatedReport.report.summary.includes(`Recorded incident window: ${incident.openedAt} to published resolution ${incident.updates.find(row => row.lifecycle === 'Resolved').publishedAt}`));
  assert.ok(!generatedReport.report.timeline.includes(note));
  for (const [field, label] of [['cause', 'Cause'], ['remediation', 'Remediation']]) {
    const input = report.getByRole('textbox', { name: label, exact: true });
    assert.equal(await input.inputValue(), '', `${label} starts empty`);
    assert.equal(await input.getAttribute('placeholder'), generatedReport.review[field].prompt);
    const hint = await input.getAttribute('aria-describedby');
    assert.ok(hint, `${label} is flagged for human input`);
    assert.ok((await report.locator(`[id="${hint}"]`).textContent()).includes(generatedReport.review[field].prompt));
    assert.equal(generatedReport.review[field].required, true);
  }
  assert.equal(await report.getByRole('button', { name: 'Draft report', exact: true }).isDisabled(), true, 'existing generated work cannot be replaced');
  assert.deepEqual((await api(reportPath)).report, generatedReport.report);
  await previewScreens(page, 'report-generated');
  const completedReport = { summary: 'Checkout delays have been resolved.', timeline: 'Requests failed before the database pool was restored.', cause: 'The checkout connection pool exhausted its capacity.', remediation: 'We restored capacity and added pool saturation alerts.' };
  for (const [name, value] of Object.entries(completedReport)) await report.getByLabel(name[0].toUpperCase() + name.slice(1), { exact: true }).fill(value);
  const saving = page.waitForResponse(response => response.url().endsWith(`/incidents/${id}/report`) && response.request().method() === 'PUT');
  await report.getByRole('button', { name: 'Save report', exact: true }).click(); assert.equal((await saving).status(), 200);
  await page.reload(); await operatorHydrated(page); await composer.row('Post-incident report');
  for (const [field, value] of Object.entries(completedReport)) assert.equal(await report.getByRole('textbox', { name: field[0].toUpperCase() + field.slice(1), exact: true }).inputValue(), value);
  assert.equal(await report.getByRole('button', { name: 'Draft report', exact: true }).isDisabled(), true, 'existing operator edits cannot be replaced');
  const savedReport = (await api(reportPath)).report;
  for (const [field, value] of Object.entries(completedReport)) assert.equal(savedReport[field], value);
  assert.equal(savedReport.publishedAt, null);
  await previewScreens(page, 'report-saved');
  assert.equal((await (await fetch(`${pageUrl}/incidents/${incident.reference}`)).text()).includes('Checkout delays have been resolved.'), false, 'a saved report stays private');
  const publishing = page.waitForResponse(response => response.url().endsWith(`/incidents/${id}/report/publish`) && response.request().method() === 'POST');
  await report.getByRole('button', { name: 'Publish report', exact: true }).click(); assert.equal((await publishing).status(), 200);
  await report.locator('[role="status"][data-publication-state="confirmed"]').waitFor();
  await waitForPublicIncident(incident.reference, 'Checkout delays have been resolved.');
  const publishedReport = (await api(reportPath)).report;
  for (const [field, value] of Object.entries(completedReport)) assert.equal(publishedReport[field], value);
  assert.ok(publishedReport.publishedAt);
  assert.equal(await report.getByRole('textbox').count(), 0, 'published text has no editing controls');
  assert.equal(await report.getByRole('button', { name: 'Save report', exact: true }).count(), 0);
  await previewScreens(page, 'report-published-operator');
  const publicReportPage = await browserContext.newPage();
  try {
    await publicReportPage.goto(`${pageUrl}/incidents/${incident.reference}`);
    assert.deepEqual(await wordingFields(publicReportPage.locator('section.report')), Object.entries(completedReport).map(([field, value]) => ({ label: field[0].toUpperCase() + field.slice(1), value })));
    assert.ok(!(await publicReportPage.locator('body').textContent()).includes(note));
    await previewScreens(publicReportPage, 'report-published-public');
  } finally { await publicReportPage.close(); }

  await incidentCorrectionsFlow({ page, browserContext, appUrl, pageUrl, api, incident, component });

  const destination = 'https://notify.example.test/journey-erasure';
  const subscriber = (await api('/api/app/subscribers/webhook', 'POST', { destination, contactEmail: 'private-reader@example.test', componentIds: [] })).subscriber;
  await page.goto(`${appUrl}/app/subscribers`); await operatorHydrated(page);
  const row = page.getByRole('row').filter({ hasText: destination });
  page.once('dialog', dialog => dialog.dismiss()); await row.getByRole('button', { name: 'Remove', exact: true }).click();
  assert.equal((await api('/api/app/subscribers')).subscribers.find(item => item.id === subscriber.id).destination, destination);
  page.once('dialog', dialog => dialog.accept()); await row.getByRole('button', { name: 'Remove', exact: true }).click();
  await row.waitFor({ state: 'detached' });
  const erased = (await api('/api/app/subscribers')).subscribers.find(item => item.id === subscriber.id);
  assert.notEqual(erased.destination, destination, 'erasure removes the private destination');
  assert.equal(erased.contactEmail, null); assert.equal(erased.state, 'deactivated');
  const desk = await page.locator('main').innerText();
  for (const value of [subscriber.id, 'deleted:', destination, 'private-reader@example.test']) assert.ok(!desk.includes(value), 'the visible desk contains neither erased personal data nor its internal tombstone identity');

  if (process.env.LAMP_SCREENSHOTS) { await mkdir(process.env.LAMP_SCREENSHOTS, { recursive: true }); await page.screenshot({ path: join(process.env.LAMP_SCREENSHOTS, '1440-operator-journey.png'), fullPage: true }); }
  await maintenanceBrowserFlow({ page, appUrl, pageUrl, api, screenshots: previewScreens });

  // The existing incident journey also browses beyond the firstListPage visible page.
  const tiedAt = new Date(Date.now() + 60_000).toISOString();
  for (let index = 0; index < 51; index++) await api('/api/app/incidents', 'POST', {
    title: `synthetic-lamp-page-${index}`, openedAt: tiedAt,
    components: [{ componentId: component.id, state: 'Major outage', relationship: 'Primary' }],
  });
  const firstListPage = await api('/api/app/incidents?group=active&limit=50');
  const next = await api(`/api/app/incidents?group=active&limit=50&cursor=${encodeURIComponent(firstListPage.nextCursor)}`);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${appUrl}/app/incidents`); await operatorHydrated(page);
  const activeSection = page.getByRole('region', { name: 'Active incidents', exact: true });
  const activePages = activeSection.getByRole('navigation', { name: 'Active incidents pages' });
  await activeSection.getByText(`${firstListPage.total} total`, { exact: true }).waitFor();
  assert.deepEqual(await activeSection.locator('.record-ref').allTextContents(), firstListPage.incidents.map(row => row.reference));
  assert.equal(await activePages.getByRole('button', { name: 'Previous Active incidents', exact: true }).isDisabled(), true);
  await activePages.getByRole('button', { name: 'Next Active incidents', exact: true }).click();
  await activeSection.locator('.record-ref').filter({ hasText: next.incidents[0].reference }).waitFor();
  assert.deepEqual(await activeSection.locator('.record-ref').allTextContents(), next.incidents.map(row => row.reference));
  assert.ok((await activePages.innerText()).includes(`51–${50 + next.incidents.length} of ${firstListPage.total}`));
  await activePages.getByRole('button', { name: 'Previous Active incidents', exact: true }).click();
  await activeSection.locator('.record-ref').filter({ hasText: firstListPage.incidents[0].reference }).waitFor();
  assert.deepEqual(await activeSection.locator('.record-ref').allTextContents(), firstListPage.incidents.map(row => row.reference));
  if (process.env.LAMP_INCIDENT_LIST_PROOF) {
    await mkdir(process.env.LAMP_INCIDENT_LIST_PROOF, { recursive: true });
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.screenshot({ path: join(process.env.LAMP_INCIDENT_LIST_PROOF, `incidents-${width}.png`), fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await activeSection.locator('a.incident-list-row').first().click();
  await page.waitForURL(`${appUrl}/app/incidents/${firstListPage.incidents[0].id}`);
  await operatorHydrated(page);
  const suggestionRequests = aiRequests.length;
  await wordingFindingsFlow({
    page, browser, appUrl, pageUrl, api, component, nextUpdate: await localInput(60 * 60 * 1000),
    screens: previewScreens, waitForPublicIncident,
  });
  assert.equal(aiRequests.length, suggestionRequests, 'wording checks do not request a model');
  await assertPublicationAfterAiTimeout(1440, t);
});

test('INCIDENT-001 AGENT-004 MOBILE-001 — 390-wide owner sign-in, alert review, publication, resolution and maintenance smoke', { timeout: 600_000 }, async t => {
  await phoneDeskFlow({ page, appUrl, pageUrl, appFetch, signInLink: async () => execFileSync(process.execPath, [resolve('scripts/signin-link.mjs'), '--email', 'operator@example.test', '--origin', appUrl, '--config', configPath, '--persist-to', statePath], { cwd: terminalDirectory, env: process.env, encoding: 'utf8' }).trim() });
  await assertPublicationAfterAiTimeout(390, t);
});


test('AUD-001 — an operator configures status pages and publishes to the selected pages', { timeout: 300_000 }, async t => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await audiencePagesBrowserFlow({ page, browser, appUrl, pageUrl, api, localInput, screenshots: previewScreens, diagnostic: message => t.diagnostic(message) });
  await page.goto(`${appUrl}/app/settings#notifications`);
  await operatorHydrated(page);
  const email = page.getByRole('region', { name: 'Notification email', exact: true });
  const pageSetting = email.getByRole('combobox', { name: 'Status page', exact: true });
  const publicPrefix = '[Dispatch public]';
  const publicSaved = page.waitForResponse(response => new URL(response.url()).pathname === '/api/app/page-settings' && response.request().method() === 'PUT');
  await email.getByLabel('Subject prefix', { exact: true }).fill(publicPrefix);
  assert.equal((await publicSaved).status(), 200);
  await pageSetting.selectOption('staff-browser');
  const inherit = email.getByRole('checkbox', { name: 'Use deployment branding' });
  assert.equal(await inherit.isChecked(), true);
  await inherit.uncheck();
  await email.getByLabel('Subject prefix', { exact: true }).fill('[Dispatch staff]');
  await email.getByRole('textbox', { name: /^Email header/ }).fill('Internal dispatch desk');
  await email.getByRole('button', { name: 'Save email branding' }).click();
  await email.getByText('Email branding saved.', { exact: true }).waitFor();
  await pageSetting.selectOption('partners-browser');
  assert.equal(await inherit.isChecked(), true);
  await email.getByRole('button', { name: 'Preview saved branding' }).click();
  const sample = email.getByRole('region', { name: 'Sample email' });
  await sample.getByRole('heading', { name: `${publicPrefix} Partner operations: Service update`, exact: true }).waitFor();
  assert.ok(!(await sample.innerText()).includes('[Dispatch staff]'));

  await page.reload();
  await operatorHydrated(page);
  await pageSetting.selectOption('staff-browser');
  assert.equal(await email.getByLabel('Subject prefix', { exact: true }).inputValue(), '[Dispatch staff]');
  await email.getByRole('button', { name: 'Preview saved branding' }).click();
  await sample.getByRole('heading', { name: /^\[Dispatch staff\] Staff operations:/ }).waitFor();
  await sample.frameLocator('iframe').getByText('Internal dispatch desk', { exact: true }).waitFor();
  if (process.env.LAMP_AUDIENCE_EMAIL_PROOF) {
    await mkdir(process.env.LAMP_AUDIENCE_EMAIL_PROOF, { recursive: true });
    await email.getByRole('button', { name: 'Hide sample email' }).click();
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await email.screenshot({ path: join(process.env.LAMP_AUDIENCE_EMAIL_PROOF, `notification-email-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
  }
  await inherit.check();
  await email.getByRole('button', { name: 'Save email branding' }).click();
  await email.getByText('Email branding saved.', { exact: true }).waitFor();
  const restored = await api('/api/app/status-pages/staff-browser/email-branding');
  assert.equal(restored.branding, null);
  assert.ok(restored.preview.subject.startsWith(publicPrefix));
});

test('THEME-001 — owner publishes branded themes and layouts within the page budget', { timeout: 600_000 }, async t => {
  await themeOwnerJourney({ appFetch, appUrl, pageUrl, sessionId, cookieName: sessionCookieName(appUrl), diagnostic: message => t.diagnostic(message) });
});

test('DEP-001 DEP-002 — owner configures upstream reports under Settings', { timeout: 300_000 }, async () => {
  const buyer=(await api('/api/app/components','POST',{name:'synthetic-lamp-dependent-service',description:'',groupId:null,internal:false,displayOrder:0,note:''})).component;
  const template=(await api('/api/app/incident-templates','POST',{name:'synthetic-lamp-upstream-template',lifecycle:'Investigating',affectedAudience:'synthetic-lamp-customers',customerImpact:'synthetic-lamp-review-impact',whatStillWorks:'synthetic-lamp-other-service',details:'synthetic-lamp-review-first',nextUpdateOffsetMinutes:60,components:[{componentId:buyer.id,state:'Major outage',relationship:'Dependent'}]})).template;
  await page.setViewportSize({width:1440,height:1000});
  await page.goto(appUrl+'/app/settings#dependencies');await operatorHydrated(page);
  await page.getByRole('heading',{name:'Follow vendor status',exact:true}).waitFor();
  await page.getByLabel('Vendor',{exact:true}).selectOption('aws');
  await page.getByLabel('Vendor component name',{exact:true}).fill('synthetic-lamp-cloud-compute');
  await page.getByRole('button',{name:'Follow vendor status',exact:true}).click();
  const row=page.getByRole('article',{name:'synthetic-lamp-cloud-compute',exact:true});
  await row.waitFor();
  assert.equal(await row.getByLabel('Dependency behavior',{exact:true}).inputValue(),'show');
  assert.ok((await row.innerText()).includes('Reported by AWS'));
  assert.equal(await row.getByRole('link',{name:'AWS',exact:true}).getAttribute('href'),'https://status.aws.amazon.com/');
  await row.getByText('State mapping',{exact:true}).click();
  assert.ok((await row.innerText()).includes('Major outage'));
  await row.getByLabel('Dependency behavior',{exact:true}).selectOption('draft');
  await row.getByLabel('Upstream-provider template',{exact:true}).selectOption(template.id);
  await row.getByLabel(buyer.name,{exact:true}).check();
  await row.getByRole('button',{name:'Save dependency behavior',exact:true}).click();
  await row.getByText('Dependency behavior saved.',{exact:true}).waitFor();
  await page.reload();await operatorHydrated(page);await row.waitFor();
  assert.equal(await row.getByLabel('Dependency behavior',{exact:true}).inputValue(),'draft');
  assert.equal(await row.getByLabel('Upstream-provider template',{exact:true}).inputValue(),template.id);
  assert.equal(await row.getByLabel(buyer.name,{exact:true}).isChecked(),true);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const fieldSizes=await row.locator('input,select,button,p').evaluateAll(elements=>elements.map(element=>parseFloat(getComputedStyle(element).fontSize)));
  assert.ok(fieldSizes.every(size=>size>=13));
  if(process.env.LAMP_DEP_SCREENSHOTS) {
    await mkdir(process.env.LAMP_DEP_SCREENSHOTS,{recursive:true});
    for(const width of [1440,390]) {await page.setViewportSize({width,height:1000});await page.screenshot({path:join(process.env.LAMP_DEP_SCREENSHOTS,`settings-dependencies-${width}.png`),fullPage:true});}
    await page.setViewportSize({width:1440,height:1000});
  }
  await row.getByLabel('Dependency behavior',{exact:true}).selectOption('rollup');
  await row.getByRole('button',{name:'Save dependency behavior',exact:true}).click();
  await row.getByText('Dependency behavior saved.',{exact:true}).waitFor();
  const persisted=(await api('/api/app/dependencies')).dependencies.find(value=>value.name==='synthetic-lamp-cloud-compute');
  assert.equal(persisted.mode,'rollup');
  await row.getByRole('button',{name:'Stop following',exact:true}).click();
  await row.waitFor({state:'detached'});
  await page.setViewportSize({width:1440,height:1000});
});

test('Owner incident communication — manual resolution, customer email and timeline correction', { timeout: 240_000 }, async () => {
  await (await import('./helpers/incident-owner-journey.mjs')).incidentOwnerJourney({ page, browserContext, appUrl, pageUrl, api });
});

test('Sorry templates — both collections stay complete in Settings and private composers', { timeout: 600_000 }, async () => {
  await (await import('./helpers/sorry-template-browser-flow.mjs')).sorryTemplateBrowserFlow({ page, appUrl, appFetch, api, screens: previewScreens });
});

test('SETUP-001 — Overview checks the page without expecting an email form when local mail is suppressed', { timeout: 180_000 }, async () => {
  await api('/api/app/prelaunch', 'PATCH', { enabled: false });
  const name = 'Checkout payments';
  const { components } = await api('/api/app/components');
  if (!components.some(component => !component.internal)) {
    await api('/api/app/components', 'POST', { name, groupId: null, description: '', internal: false, displayOrder: 0, note: '' });
  }
  const reader = await page.goto(`${pageUrl}/`);
  assert.equal(reader?.status(), 200);
  assert.equal(await page.locator('form[action="/subscribe"]').count(), 0);

  const { live } = await api('/api/app/overview/live');
  assert.equal(live.sender.state, 'local');
  assert.equal(live.page.ok, true);
  assert.equal(live.subscribe, null, 'a suppressed form is not a failed check');
  await page.goto(`${appUrl}/app`);
  await operatorHydrated(page);
  const strip = page.getByRole('region', { name: 'Your public page', exact: true });
  const [publishedPage] = await Promise.all([
    page.waitForEvent('popup'),
    strip.getByRole('link', { name: 'View status page' }).click(),
  ]);
  try {
    await publishedPage.waitForURL(`${pageUrl}/`);
    await publishedPage.locator('main').waitFor();
  } finally {
    await publishedPage.close();
  }
  assert.equal(await strip.locator('.is-failing').count(), 0);
  await previewScreens(page, 'local-overview');
  await strip.getByRole('link', { name: 'Review page' }).click();
  const checks = page.getByRole('region', { name: 'What Lamp checked' });
  await checks.waitFor();
  assert.equal(await checks.getByText('Subscribe form working').count(), 0);
  assert.equal(await page.getByRole('link', { name: 'Subscribe with your email' }).count(), 0);
  await previewScreens(page, 'local-page-settings');

  const { openStatusJourney } = await import('./helpers/status-journey.mjs');
  // Every page Lamp serves names its snapshot; the check tells Lamp's page from another service's by it.
  const lampPage = { 'Content-Type': 'text/html', 'X-Lamp-Snapshot-Version': '1' };
  let answerPublicPage = () => new Response('<h1>Checkout status</h1>', { headers: lampPage });
  const hosted = await openStatusJourney({ providerEdge(request) {
    const url = new URL(request.url);
    if (url.hostname === 'status.example.test') return answerPublicPage();
    if (url.hostname === 'api.resend.com' && url.pathname === '/domains') return Response.json({ data: [{ name: 'example.test', status: 'verified' }] });
  } });
  try {
    await hosted.component(name);
    const { live } = await hosted.json('/api/app/overview/live');
    assert.equal(live.sender.state, 'verified');
    assert.equal(live.page.ok, true);
    assert.equal(live.subscribe.ok, false, 'a hosted page with working mail still warns when its form is missing');
    assert.match(live.subscribe.reason, /subscribe form/i);

    const recheck = async () => {
      await hosted.db.prepare("DELETE FROM setup_readiness WHERE step='page-check'").run();
      return (await hosted.json('/api/app/overview/live')).live;
    };
    answerPublicPage = () => {
      const body = 'error code: 1042\n';
      return new Response(body, { status: 404, headers: {
        'Server': 'cloudflare', 'Content-Type': 'text/plain', 'Content-Length': String(body.length),
      } });
    };
    const refused = await recheck();
    assert.equal(refused.page.ok, null, 'a Cloudflare subrequest refusal says nothing about the page');
    assert.equal(refused.subscribe, null);

    answerPublicPage = () => new Response('Service unavailable', { status: 503 });
    assert.equal((await recheck()).page.ok, false, 'an error response from the page is a failed check');

    answerPublicPage = () => new Response('<form action="/subscribe" method="post"><input name="email"><button>Subscribe</button></form>', {
      headers: lampPage,
    });
    const recovered = await recheck();
    assert.equal(recovered.page.ok, true);
    assert.equal(recovered.subscribe.ok, true);
  } finally { await hosted.close(); }
});

test('HIST-002 — a report awaiting the reader page stops polling and offers a page-build retry', { timeout: 180_000 }, async () => {
  const { reportRecoveryBrowserFlow } = await import('./helpers/report-recovery-browser-flow.mjs');
  await reportRecoveryBrowserFlow({ page, appUrl, pageUrl, api, screenshots: previewScreens });
});
