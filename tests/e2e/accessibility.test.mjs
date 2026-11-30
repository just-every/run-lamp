import { applyOwnerMigrations } from "../../scripts/owner-migrations.mjs";
import { requestHeaders } from "../helpers/request-headers.mjs";
import { assertAppliedStyles } from "../helpers/applied-styles.mjs";
import { withDraftVersion } from "./draft-version-helper.mjs";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createHash, createHmac } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "playwright";

import { insertRealOperatorSession } from "./real-session-helper.mjs";
import { appOrigin, pageOrigin } from "./helpers/hosts.mjs";
import { reservePort, waitForWorker } from "./worker-startup.mjs";
import { accessibilityFailure, analyzeScriptFreePage, newScriptFreePage, observeAuditPage } from "./subscriber-audit-helper.mjs";
import { baseline } from "../baseline/e2e-baseline/case.mjs";
import { isolatedWranglerConfig } from "../helpers/wrangler-config.mjs";
import { sessionCookieName } from "../helpers/session-cookie.mjs";

const WCAG_22_AA_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const wranglerConfig = resolve("wrangler.jsonc");
const subscriberTokenSecret = "synthetic-accessibility-test-subscriber-token-secret";

let appUrl = "";
let pageUrl = "";
let embedUrl = "";
let statePath;
let viteCachePath;
let fixtureConfig;
let configPath;
let worker;
let embedServer;
let sessionId;
let browser;
let context;
let incidentId;
let incidentReference;
let manageToken;
let unsubscribeToken;
let confirmTokens = [];

async function appFetch(path, init = {}) {
  init = await withDraftVersion(path, init, appFetch);
  return fetch(`${appUrl}${path}`, {
    ...init,
    headers: requestHeaders({ Cookie: `${sessionCookieName(appUrl)}=${sessionId}`, "Content-Type": "application/json" }, init.headers),
  });
}

async function executeLocalSql(statement) {
  // Keep HTTP socket-close events flowing while Wrangler writes fixture rows.
  // A synchronous child can leave an expired keepalive socket in the fetch pool.
  await promisify(execFile)("pnpm", ["exec", "wrangler", "d1", "execute", "DB", "--local", "--config", wranglerConfig, "--persist-to", statePath, "--command", statement], {
    cwd: process.cwd(),
    stdio: "pipe",
  });
}

function subscriberToken(id, scope) {
  const signature = createHmac("sha256", subscriberTokenSecret).update(`lamp-subscriber-token.v1.${scope}.${id}`).digest("base64url");
  const token = `v1.${scope}.${id}.${signature}`;
  return { id, token, hash: createHash("sha256").update(token).digest("base64url") };
}

async function waitForPublicContent(path, expected) {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const response = await fetch(`${pageUrl}${path}`);
    if (response.status === 200 && (await response.text()).includes(expected)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`${path} did not contain ${expected} after the local snapshot rebuild.`);
}

async function currentSettings() {
  const response = await appFetch("/api/app/page-settings");
  assert.equal(response.status, 200);
  return (await response.json()).settings;
}

async function allowWidgetAt(origin) {
  const current = await currentSettings();
  const response = await appFetch("/api/app/page-settings", {
    method: "PUT",
    body: JSON.stringify({
      pageName: current.pageName,
      tagline: current.tagline,
      accentColor: current.accentColor,
      timezone: current.timezone,
      hostname: current.hostname,
      footerCreditEnabled: current.footerCreditEnabled,
      mailFromAddress: current.mailFromAddress,
      widgetAllowedOrigins: [origin],
    }),
  });
  assert.equal(response.status, 200);
}

function startEmbedServer() {
  return new Promise((resolveStarted, reject) => {
    const server = createHttpServer((request, response) => {
      if (request.url !== "/") {
        response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        response.end("Not found.");
        return;
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Widget accessibility fixture</title></head><body><main><h1>Embedded status</h1><script src="${pageUrl}/widget.js"></script></main></body></html>`);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("Could not start the widget accessibility fixture."));
      embedServer = server;
      embedUrl = `http://127.0.0.1:${address.port}`;
      resolveStarted();
    });
  });
}

function violationsText(violations) {
  return violations.map((violation) => violation.id).join(", ");
}

async function assertWcag22Aa(page, surface, selector) {
  const audit = new AxeBuilder({ page }).withTags(WCAG_22_AA_TAGS);
  if (selector) audit.include(selector);
  const results = await audit.analyze();
  assert.equal(results.violations.length, 0, `${surface} violates automated WCAG 2.2 AA checks: ${violationsText(results.violations)}`);
}

async function startWorker() {
  worker = spawn("pnpm", ["exec", "wrangler", "dev", "--local", "--config", configPath, "--persist-to", statePath, "--ip", "127.0.0.1", "--port", new URL(appUrl).port, "--inspector-port", "0", "--show-interactive-dev-session=false"], {
    cwd: process.cwd(),
    detached: true,
    stdio: "pipe",
    env: {
      ...process.env,
      LAMP_DISABLE_INSPECTOR: "true",
      LAMP_WORKERS_STATE_PATH: statePath,
      LAMP_VITE_CACHE_DIR: viteCachePath,
      LAMP_WRANGLER_CONFIG: configPath,
    },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  await waitForWorker({ origin: appUrl, child: worker, output: () => "Accessibility Worker diagnostics withheld because they may contain private links.", label: "accessibility Worker" });
}

before(async () => {
  const workerPort = await reservePort({ label: "accessibility Worker" });
  appUrl = appOrigin(workerPort);
  pageUrl = pageOrigin(workerPort);
  statePath = await mkdtemp(resolve(".lamp-accessibility-d1-"));
  // Vite serves an in-root cache through its relative path. Keep that path
  // inside the native development-asset boundary used for optimized modules.
  viteCachePath = await mkdtemp(resolve("node_modules/.lamp-accessibility-vite-"));
  // A checkout's `.dev.vars` would override the fixture's subscriber token secret and make every token this test signs fail verification.
  fixtureConfig = isolatedWranglerConfig(config => ({ ...config, main: resolve("dist/server/index.js"), assets: { directory: resolve("dist/client"), binding: "ASSETS", run_worker_first: true }, vars: { ...config.vars, SUBSCRIBER_TOKEN_SECRET: subscriberTokenSecret } }));
  configPath = fixtureConfig.path;
  execFileSync("pnpm", ["exec", "wrangler", "d1", "migrations", "apply", "DB", "--local", "--config", configPath, "--persist-to", statePath], {
    cwd: process.cwd(),
    maxBuffer: 8 * 1024 * 1024,
    stdio: "pipe",
  });
  await applyOwnerMigrations(configPath, ["--local", "--persist-to", statePath]);
  await startWorker();

  const neutralPublicPage = await fetch(`${pageUrl}/`);
  assert.equal(neutralPublicPage.status, 503, "an unconfigured public page stays unavailable until owner setup is complete");
  sessionId = await insertRealOperatorSession({ persistTo: statePath, pageSettings: true });
  const component = await appFetch("/api/app/components", {
    method: "POST",
    body: JSON.stringify({
      groupId: null,
      name: "Accessibility test service",
      description: "A real component created only by the local accessibility fixture.",
      internal: false,
      displayOrder: 1,
      note: "",
    }),
  });
  assert.equal(component.status, 201);
  const initialPublicPage = await fetch(`${pageUrl}/`);
  assert.equal(initialPublicPage.status, 200, "the owner's component mutation publishes the configured accessibility page");
  const componentId = (await component.json()).component.id;
  const incident = await appFetch("/api/app/incidents", {
    method: "POST",
    body: JSON.stringify({
      title: "Accessibility fixture incident",
      components: [{ componentId, state: "Degraded performance", relationship: "Primary" }],
    }),
  });
  assert.equal(incident.status, 201);
  const incidentRecord = (await incident.json()).incident;
  incidentId = incidentRecord.id;
  incidentReference = incidentRecord.reference;
  const initialUpdate = {
    lifecycle: "Identified",
    affectedAudience: "Accessibility test readers.",
    customerImpact: "The fixture service is slower than expected.",
    whatStillWorks: "The public status page remains available.",
    details: "A test-owned incident supplies the permanent public page and history record.",
    nextUpdateAt: new Date(Date.now() + 60 * 60_000).toISOString(),
  };
  const savedInitial = await appFetch(`/api/app/incidents/${incidentId}/draft`, { method: "PUT", body: JSON.stringify(initialUpdate) });
  assert.equal(savedInitial.status, 200);
  const publishedInitial = await appFetch(`/api/app/incidents/${incidentId}/publish`, { method: "POST", body: JSON.stringify({ channels: [] }) });
  assert.equal(publishedInitial.status, 200);
  const savedResolution = await appFetch(`/api/app/incidents/${incidentId}/draft`, {
    method: "PUT",
    body: JSON.stringify({ ...initialUpdate, lifecycle: "Resolved", customerImpact: "The fixture service is operating normally." }),
  });
  assert.equal(savedResolution.status, 200);
  const publishedResolution = await appFetch(`/api/app/incidents/${incidentId}/publish`, { method: "POST", body: JSON.stringify({ channels: [] }) });
  assert.equal(publishedResolution.status, 200);
  await waitForPublicContent(`/incidents/${incidentReference}`, "Accessibility fixture incident");
  await waitForPublicContent("/history", "Accessibility fixture incident");

  const manage = subscriberToken("01J00000000000000000000081", "manage");
  const unsubscribe = subscriberToken("01J00000000000000000000082", "unsubscribe");
  confirmTokens = [
    subscriberToken("01J00000000000000000000087", "confirm"),
    subscriberToken("01J00000000000000000000088", "confirm"),
    subscriberToken("01J00000000000000000000089", "confirm"),
  ];
  manageToken = manage.token;
  ({ token: unsubscribeToken } = unsubscribe);
  const timestamp = new Date().toISOString();
  const confirmationRows = confirmTokens.map((confirm, index) => `('01J0000000000000000000008${index + 4}','email','accessibility-confirm-${index}@example.test',NULL,'pending','all','accessibility-confirm-legacy-${index}',NULL,NULL,'${timestamp}','${timestamp}')`).join(",");
  const confirmationTokenRows = confirmTokens.map((confirm, index) => `('${confirm.id}','01J0000000000000000000008${index + 4}','confirm','${confirm.hash}','2035-01-01T00:00:00.000Z',NULL,'${timestamp}','${timestamp}')`).join(",");
  await executeLocalSql(`INSERT INTO subscribers (id,channel,destination,contact_email,state,selection_mode,token_hash,deactivation_reason,deactivated_at,created_at,updated_at) VALUES ('01J00000000000000000000080','email','accessibility-reader@example.test',NULL,'active','selected','accessibility-legacy-token',NULL,NULL,'${timestamp}','${timestamp}'),${confirmationRows}; INSERT INTO subscriber_components (id,subscriber_id,component_id,created_at,updated_at) VALUES ('01J00000000000000000000083','01J00000000000000000000080','${componentId}','${timestamp}','${timestamp}'); INSERT INTO subscriber_tokens (id,subscriber_id,scope,token_hash,expires_at,revoked_at,created_at,updated_at) VALUES ('${manage.id}','01J00000000000000000000080','manage','${manage.hash}',NULL,NULL,'${timestamp}','${timestamp}'),('${unsubscribe.id}','01J00000000000000000000080','unsubscribe','${unsubscribe.hash}',NULL,NULL,'${timestamp}','${timestamp}'),${confirmationTokenRows};`);
  await startEmbedServer();
  await allowWidgetAt(embedUrl);

  browser = await chromium.launch({ headless: true, executablePath: process.env.LAMP_CHROMIUM_PATH, args: ["--no-sandbox"] });
  context = await browser.newContext({ timezoneId: "Australia/Brisbane", viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: sessionCookieName(appUrl), value: sessionId, url: appUrl }]);
});

after(async () => {
  await context?.close();
  await browser?.close();
  if (embedServer) await new Promise((resolve) => embedServer.close(resolve));
  if (worker?.pid && worker.exitCode === null) {
    const stopped = new Promise((resolve) => worker.once("exit", resolve));
    try { process.kill(-worker.pid, "SIGTERM"); } catch { /* Worker already exited. */ }
    await stopped;
  }
  await Promise.all([
    rm(statePath, { recursive: true, force: true }),
    rm(viteCachePath, { recursive: true, force: true }),
    fixtureConfig?.cleanup(),
  ]);
});

async function auditRoute(origin, path, surface, readySelector, options = {}) {
  const routeContext = options.anonymous ? await browser.newContext({ timezoneId: "Australia/Brisbane", viewport: { width: 1440, height: 900 } }) : context;
  const page = await routeContext.newPage();
  const diagnostics = { phase: "navigation", surface };
  observeAuditPage(page, diagnostics);
  try {
    if (options.viewport) await page.setViewportSize(options.viewport);
    const response = await page.goto(`${origin}${path}`);
    assert.equal(response?.status(), 200, `${surface} must be reachable in the local Worker fixture.`);
    diagnostics.phase = "ready content";
    await page.locator(readySelector).first().waitFor();
    if (options.footerCreditToggle) {
      diagnostics.phase = "footer credit toggle";
      const toggle = page.getByRole("checkbox", { name: "Show the Powered by Lamp footer credit" });
      await toggle.waitFor();
      assert.equal(await toggle.isChecked(), true, "the footer credit remains enabled by default");
    }
    if (options.noHorizontalOverflow) {
      diagnostics.phase = "horizontal overflow";
      const layout = await page.evaluate(() => ({ documentWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
      assert.ok(layout.documentWidth <= layout.viewportWidth, `${surface} must not overflow a ${layout.viewportWidth}px viewport: ${JSON.stringify(layout)}.`);
    }
    diagnostics.phase = "Axe";
    await assertWcag22Aa(page, surface, options.selector);
  } catch (cause) {
    throw accessibilityFailure(cause, "Accessibility route", diagnostics);
  } finally {
    await page.close();
    if (options.anonymous) await routeContext.close();
  }
}

baseline("BASE-PUBLIC-003", "Axe WCAG 2.2 AA passes real local public, operator, and widget surfaces", async () => {
  for (const [path, surface, selector] of [
    ["/", "Public status page", "main.root-page"],
    [`/incidents/${incidentReference}`, "Permanent public incident page", "main.page"],
    ["/history", "Public incident history", "main.page"],
    [`/manage/${manageToken}`, "Subscriber management page", "main"],
    [`/unsubscribe/${unsubscribeToken}`, "Subscriber unsubscribe page", "form"],
  ]) {
    await auditRoute(pageUrl, path, surface, selector);
  }

  await auditRoute(appUrl, "/signin", "Unauthenticated sign-in page", "main", { anonymous: true });
  for (const [path, surface, options] of [
    ["/app", "Operator overview"],
    ["/app/incidents", "Operator incidents"],
    [`/app/incidents/${incidentId}`, "Operator incident detail"],
    ["/app/components", "Operator components"],
    ["/app/maintenance", "Operator maintenance", { noHorizontalOverflow: true, viewport: { width: 1440, height: 900 } }],
    ["/app/subscribers", "Operator subscribers", { noHorizontalOverflow: true, viewport: { width: 1440, height: 900 } }],
    ["/app/subscribers?view=log", "Operator delivery log"],
    ["/app/settings", "Operator settings"],
    ["/app/settings#look", "Operator settings look", { footerCreditToggle: true, ready: 'main.operator-main h1:text-is("Look")' }],
    ["/app/settings#tools", "Operator connected tools", { ready: 'main.operator-main h1:text-is("Connected tools")' }],
    ["/app/settings#sign-in", "Operator sign-in settings", { ready: 'main.operator-main h1:text-is("Sign-in")' }],
  ]) {
    await auditRoute(appUrl, path, surface, options?.ready ?? "main.operator-main h1", options);
  }

  await scriptFreeSubscriptionJourney();

  const widgetPage = await context.newPage();
  try {
    await widgetPage.goto(`${embedUrl}/`);
    await widgetPage.locator("section[role=status]").waitFor();
    await assertWcag22Aa(widgetPage, "Allow-listed status widget", "section[role=status]");
  } finally {
    await widgetPage.close();
  }
});

async function scriptFreeSubscriptionJourney() {
  const viewports = [{ width: 1440, height: 900 }];
  const surfaces = [
    ["/", "Public status page", "main.root-page"],
    [`/incidents/${incidentReference}`, "Permanent public incident page", "main.page"],
    ["/history", "Public incident history", "main.page"],
    [`/manage/${manageToken}`, "Subscriber management", "main.subscriber-page"],
    [`/unsubscribe/${unsubscribeToken}`, "Subscriber unsubscribe", "main.subscriber-page"],
  ];

  for (const [index, viewport] of viewports.entries()) {
    const routeContext = await browser.newContext({
      timezoneId: "America/New_York",
      javaScriptEnabled: false,
      viewport,
    });
    const page = await newScriptFreePage(routeContext);
    const diagnostics = { phase: "new page", width: viewport.width };
    observeAuditPage(page, diagnostics);
    try {
      for (const [path, surface, selector] of surfaces) {
        diagnostics.surface = surface;
        diagnostics.phase = "navigation";
        const response = await page.goto(`${pageUrl}${path}`, { waitUntil: "networkidle" });
        assert.equal(response?.status(), 200, `${surface} must load at ${viewport.width}px.`);
        diagnostics.phase = "document and stylesheet";
        await page.locator(selector).first().waitFor();
        await assertAppliedStyles(page);
        diagnostics.phase = "horizontal overflow";
        const layout = await page.evaluate(() => ({ documentWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
        assert.ok(layout.documentWidth <= layout.viewportWidth, `${surface} must not overflow ${viewport.width}px: ${JSON.stringify(layout)}.`);
        diagnostics.phase = "Axe";
        const results = await analyzeScriptFreePage(page, WCAG_22_AA_TAGS);
        const serious = results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact));
        diagnostics.axeRules = serious.map(violation => violation.id);
        assert.equal(serious.length, 0, `${surface} has serious or critical Axe violations at ${viewport.width}px: ${violationsText(serious)}`);

        if (viewport.width === 390 && surface === "Public status page") {
          diagnostics.phase = "first incident position";
          const firstIncident = page.locator(".history-timeline .timeline-entry.timeline-incident, .history-timeline .timeline-entry.timeline-resolved").first();
          await firstIncident.waitFor();
          const top = await firstIncident.evaluate((node) => node.getBoundingClientRect().top + window.scrollY);
          assert.ok(top < 2 * viewport.height, `The first incident must start within the second screen at 390px: ${top}.`);
        }
      }

      diagnostics.surface = "Subscription confirmation";
      diagnostics.phase = "navigation";
      const confirmation = await page.goto(`${pageUrl}/confirm-subscription/${confirmTokens[index].token}`, { waitUntil: "networkidle" });
      assert.equal(confirmation?.status(), 200, `Subscription confirmation must load at ${viewport.width}px.`);
      diagnostics.phase = "document and stylesheet";
      await page.locator("main.subscriber-page").waitFor();
      await assertAppliedStyles(page);
      diagnostics.phase = "horizontal overflow";
      const confirmLayout = await page.evaluate(() => ({ documentWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
      assert.ok(confirmLayout.documentWidth <= confirmLayout.viewportWidth, `Subscription confirmation must not overflow ${viewport.width}px: ${JSON.stringify(confirmLayout)}.`);
      diagnostics.phase = "Axe";
      const confirmationAxe = await analyzeScriptFreePage(page, WCAG_22_AA_TAGS);
      const confirmationSerious = confirmationAxe.violations.filter((violation) => ["serious", "critical"].includes(violation.impact));
      diagnostics.axeRules = confirmationSerious.map(violation => violation.id);
      assert.equal(confirmationSerious.length, 0, `Subscription confirmation has serious or critical Axe violations at ${viewport.width}px: ${violationsText(confirmationSerious)}`);
    } catch (cause) {
      throw accessibilityFailure(cause, "Script-free public surface", diagnostics);
    } finally {
      await routeContext.close();
    }
  }
}

// The header band takes the business's brand colour; its text ink is chosen from that colour, so a dark and a pale
// brand both leave every header word readable on the band, which is the plain brand colour edge to edge.
test("PAGE-012 — automatic header contrast and the owner’s header text choice reach the public page", async () => {
  const relative = (channel) => { const unit = channel / 255; return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4; };
  const luminance = ([red, green, blue]) => 0.2126 * relative(red) + 0.7152 * relative(green) + 0.0722 * relative(blue);
  const ratio = (left, right) => { const [light, dark] = [luminance(left), luminance(right)].sort((a, b) => b - a); return (light + 0.05) / (dark + 0.05); };
  const rgb = (value) => value.match(/[\d.]+/g).slice(0, 3).map(Number);
  const current = await currentSettings();
  const decoder = await context.newPage();
  try {
    for (const { accentColor, headerText } of [
      { accentColor: "#1B2340" },
      { accentColor: "#FFD84D" },
      { accentColor: "#00B8E6", headerText: "white" },
      { accentColor: "#767676", headerText: "dark" },
    ]) {
      const saved = await appFetch("/api/app/page-settings", { method: "PUT", body: JSON.stringify({ pageName: current.pageName, tagline: "Service updates for customers", accentColor, timezone: current.timezone, hostname: current.hostname, footerCreditEnabled: current.footerCreditEnabled, mailFromAddress: current.mailFromAddress, theme: headerText ? { ...current.theme, headerText } : undefined }) });
      assert.equal(saved.status, 200);
      assert.equal((await currentSettings()).theme.headerText, headerText);
      await waitForPublicContent("/assets/status-page.css", `--accent:${accentColor}`);
      for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
        const page = await browser.newPage({ viewport });
        try {
          assert.equal((await page.goto(`${pageUrl}/`, { waitUntil: "networkidle" }))?.status(), 200);
          // The band as painted at its top-left and top-right corners: one flat brand colour, no shapes over it.
          const pixel = async (x, y) => decoder.evaluate(async (png) => {
            const image = new Image();
            image.src = `data:image/png;base64,${png}`;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const drawing = canvas.getContext("2d");
            drawing.drawImage(image, 0, 0);
            return [...drawing.getImageData(0, 0, 1, 1).data.slice(0, 3)];
          }, (await page.screenshot({ clip: { x, y, width: 1, height: 1 } })).toString("base64"));
          const brand = [1, 3, 5].map((offset) => Number.parseInt(accentColor.slice(offset, offset + 2), 16));
          const band = await pixel(2, 2);
          for (const [corner, painted] of [["left", band], ["right", await pixel(await page.evaluate(() => document.documentElement.clientWidth) - 3, 2)]]) {
            assert.ok(painted.every((channel, index) => Math.abs(channel - brand[index]) <= 2), `the band's top ${corner} paints ${accentColor} at ${viewport.width}px, not rgb(${painted})`);
          }
          const header = await page.locator(".masthead .brand span, .masthead .tagline, .masthead .status-utilities a").evaluateAll((elements) => elements.map((element) => {
            const style = getComputedStyle(element);
            return { text: element.textContent.trim(), color: style.color, background: style.backgroundColor, current: element.getAttribute("aria-current") === "page" };
          }));
          assert.equal(header.length, 5, "page name, tagline and the three header links are on the band");
          const subscribe = header.pop();
          assert.deepEqual(rgb(subscribe.color), [255, 255, 255], "Subscribe uses white text independently of the header");
          assert.ok(ratio(rgb(subscribe.color), rgb(subscribe.background)) >= 4.5, "Subscribe reads at AA");
          for (const item of header) {
            const ink = rgb(item.color);
            // The current tab is a pale pill in the brand colour's writing, read on its own pill below.
            if (item.current) assert.notEqual(item.background, "rgba(0, 0, 0, 0)", "the current tab is a pill");
            else if (headerText === "white") assert.deepEqual(ink, [255, 255, 255], "the owner's white choice wins on cyan");
            else if (headerText === "dark") assert.ok(luminance(ink) < luminance(brand), "the owner's dark choice wins on grey");
            const surface = item.background === "rgba(0, 0, 0, 0)" ? band : rgb(item.background);
            const contrast = ratio(ink, surface);
            const target = headerText === "white" && !item.current ? ratio(ink, band) : 4.5;
            assert.ok(contrast >= target, `"${item.text}" reads at ${contrast.toFixed(2)}:1 on ${accentColor} at ${viewport.width}px`);
          }
        } finally {
          await page.close();
        }
      }
    }
  } finally {
    await decoder.close();
  }
});
