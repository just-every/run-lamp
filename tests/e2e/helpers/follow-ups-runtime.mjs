import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { unstable_splitSqlQuery } from "wrangler";
import { setupPageSettingsStatement, stageFirstRunStatement } from "../../../scripts/ops-config.mjs";
import { ownerMigrationFiles } from "../../../scripts/owner-migrations.mjs";
import { withDraftVersion } from "../draft-version-helper.mjs";
import { startMiniflare } from "../worker-startup.mjs";

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve("wrangler"));
const { Miniflare, convertV4MiniflareOptions } = wranglerRequire("miniflare");
const { build } = wranglerRequire("esbuild");
export const pageOrigin = "https://status.example.test";

export async function eventuallyFollowUp(read, predicate, description) {
  let last;
  for (let attempt = 0; attempt < 100; attempt++) {
    last = await read();
    if (predicate(last)) return last;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail(`${description}: ${JSON.stringify(last)}`);
}

/** Disposable migrated Worker. Only the email/webhook network edges are fake;
 * Queue outage injection is the existing queue-outage.worker.ts boundary. */
export async function openFollowUpsRuntime({ resendWebhookSecret, webhookReceiver, pageHost = "status.example.test", appHost, extraBindings = {}, providerEdge, builtWorker = false, installation, company, signInInitially = true, workerEntry = "tests/e2e/helpers/follow-ups-worker.ts" } = {}) {
  const state = await mkdtemp(join(tmpdir(), "lamp-follow-ups-"));
  const setupToken = "synthetic-lamp-setup-1".repeat(4);
  const messages = [], webhookRequests = [], channelRequests = [], mailReceipts = [];
  let runtime, db, webhookOutage = true, cookie;
  // A journey may check a response by its status alone. Past 64 KiB, an unread
  // body keeps its connection open, and dispose() waits for every connection.
  const responses = new Set();
  const disposeRuntime = async () => {
    const unread = [...responses].map(held => held.deref()).filter(response => response?.body && !response.bodyUsed);
    responses.clear();
    await Promise.allSettled(unread.map(response => response.body.cancel()));
    await runtime?.dispose();
  };
  const sessions = new Map();
  const consumedSignInMessages = new Set();
  try {
    let production = builtWorker ? await (await import('./reach-built-worker.mjs')).reachBuiltWorkerOptions() : null;
    const built = production ? null : await build({
      entryPoints: [workerEntry], bundle: true,
      format: "esm", platform: "browser", write: false,
      external: ["cloudflare:workers", "node:*"],
      define: { "import.meta.env.DEV": "false" },
      plugins: [{ name: "vite-assets", setup(builder) {
        builder.onResolve({ filter: /\?(inline|raw)$/ }, args => ({ path: resolve(args.resolveDir, args.path.split("?")[0]), namespace: args.path.endsWith("?raw") ? "raw" : "inline" }));
        builder.onLoad({ filter: /.*/, namespace: "raw" }, async args => ({ contents: `export default ${JSON.stringify(await readFile(args.path, "utf8"))}`, loader: "js" }));
        builder.onLoad({ filter: /.*/, namespace: "inline" }, async args => ({ contents: `export default ${JSON.stringify("data:application/octet-stream;base64," + (await readFile(args.path)).toString("base64"))}`, loader: "js" }));
      } }],
    });
    let appPort, appOrigin;
    const miniflareOptions = (bindingOverrides = {}) => {
      const native = {
      name: "lamp-follow-ups-test", modules: true, ...(built ? { script: built.outputFiles[0].text } : {}),
      port: appPort, inspectorPort: 0, compatibilityDate: "2026-09-08", compatibilityFlags: ["nodejs_compat"],
      bindings: {
        LAMP_PAGE_HOST: pageHost, LAMP_APP_HOST: appHost ?? "127.0.0.1",
        AUTH_ORIGIN: appOrigin, AUTH_LOCAL: appHost ? "false" : "true", SETUP_OPERATOR_EMAIL: "synthetic-lamp-owner@example.test",
        SESSION_SECRET: "synthetic-lamp-session-1".repeat(4), SETUP_TOKEN: setupToken,
        SUBSCRIBER_TOKEN_SECRET: "synthetic-lamp-subscriber-1".repeat(4),
        WEBHOOK_SIGNING_SECRET: "synthetic-lamp-webhook-1".repeat(4),
        ...(company ? { MAIL_PROVIDER: "none" } : {
          MAIL_PROVIDER: "resend", MAIL_PROVIDER_API_KEY: "synthetic-lamp-mail-1",
          MAIL_FROM_ADDRESS: "synthetic-lamp-sender@example.test",
        }),
        ...(resendWebhookSecret ? { RESEND_WEBHOOK_SECRET: resendWebhookSecret } : {}),
        ...(pageHost === "localhost" ? { LAMP_LOCAL_ORIGIN: appOrigin } : {}),
        ...extraBindings, ...bindingOverrides,
      },
      d1Databases: installation ? { DB: installation.databaseId } : ["DB"],
      r2Buckets: installation ? { SNAPSHOTS: installation.bucketName } : ["SNAPSHOTS"],
      durableObjects: { SNAPSHOT_CACHE: { className: "SnapshotCache", useSQLite: true },
        ...(production ? { MOVE_IN_WORKER: { className: "MoveInWorker", useSQLite: true } } : {}) },
      queueProducers: { JOBS: "lamp-follow-ups-jobs" },
      queueConsumers: { "lamp-follow-ups-jobs": { maxBatchTimeout: 0 } },
      resourcePersistencePath: installation ? join(installation.root, ".wrangler/state/v3") : join(state, "storage"),
      outboundService: async request => {
        const intercepted = await providerEdge?.(request);
        if (intercepted) return intercepted;
        const url = new URL(request.url);
        if (url.origin === "https://api.resend.com" && url.pathname === "/emails") {
          const message = await request.json();
          messages.push(message);
          if (message.to.includes("synthetic-lamp-rejected@example.test") && !message.text.includes("/confirm-subscription/")) {
            return Response.json({ message: "Synthetic Lamp provider rejected this notification" }, { status: 400 });
          }
          const id = `synthetic-lamp-mail-${messages.length}`;
          mailReceipts.push({ id, idempotencyKey: request.headers.get("Idempotency-Key") });
          return Response.json({ id });
        }
        if (url.href === "https://relay.example.test/api/managed-mail/send") {
          const message = await request.json();
          messages.push(message);
          return Response.json({ messageId: `<synthetic-lamp-relay-${messages.length}@relay.example.test>` }, { status: 202 });
        }
        if (url.origin === "https://receiver.example.test" && ["/synthetic-lamp-1", "/synthetic-lamp-components"].includes(url.pathname)) {
          const wireBytes = Buffer.from(await request.arrayBuffer());
          const rawBody = wireBytes.toString("utf8");
          const captured = { wireBytes, rawBody, body: JSON.parse(rawBody), headers: Object.fromEntries(request.headers) };
          webhookRequests.push(captured);
          if (webhookOutage) return new Response(null, { status: 500 });
          return webhookReceiver ? await webhookReceiver(captured) : new Response(null, { status: 204 });
        }
        if (url.origin === "https://hooks.slack.com" && url.pathname === "/services/synthetic-lamp-1/synthetic-lamp-2/synthetic-lamp-3") {
          channelRequests.push(await request.json());
          return new Response("invalid_payload", { status: 400 });
        }
        if (production && [appOrigin, `http://localhost:${appPort}`].includes(url.origin)) return runtime.dispatchFetch(request);
        throw new Error(`Unexpected follow-up fixture network edge: ${url.origin}${url.pathname}`);
      },
      };
      if (!production && !appHost) return convertV4MiniflareOptions(native);
      const { port, inspectorPort, resourcePersistencePath, modules, ...bindings } = native;
      const { externalWorkers, ...worker } = production ?? { modules, externalWorkers: [] };
      return convertV4MiniflareOptions({ port, inspectorPort, resourcePersistencePath, workers: [
        { ...worker, ...bindings, bindings: { ...worker.bindings, ...bindings.bindings } }, ...externalWorkers,
        // Cloudflare hands the Worker the host somebody asked for. Miniflare hands it its own, so this stands before an app host.
        ...(appHost ? [{ name: "synthetic-edge", modules: true, compatibilityDate: "2026-09-08", routes: [`${appHost}/*`], serviceBindings: { LAMP: bindings.name },
          script: "export default { fetch(request, env) { const headers = new Headers(request.headers); headers.set('Host', new URL(request.url).host); if (/form-urlencoded/.test(headers.get('Content-Type'))) headers.set('Sec-Fetch-Mode', 'navigate'); return env.LAMP.fetch(new Request(request, { headers })); } }" }] : []),
      ] });
    };
    const startRuntime = (bindingOverrides, firstPort) => startMiniflare({
      label: "follow-ups Worker",
      firstPort,
      create(port) {
        appPort = port;
        appOrigin = appHost ? `https://${appHost}` : `http://127.0.0.1:${port}`;
        return new Miniflare(miniflareOptions(bindingOverrides));
      },
    });
    runtime = await startRuntime();
    db = await runtime.getD1Database("DB");
    const execute = sql => db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)));
    if (!installation) {
      for (const migration of (await readdir("migrations/core")).filter(name => name.endsWith(".sql")).sort()) await execute(await readFile(join("migrations/core", migration), "utf8"));
      for (const migration of await ownerMigrationFiles()) {
        await execute(await readFile(join("migrations/ext", migration), "utf8"));
      }
    }
    if (company) {
      await execute(setupPageSettingsStatement({
        pageName: company.name, pageHost, pageTagline: "Service status",
        pageAccentColor: "#16794C", pageTimezone: "UTC", mailFromAddress: "",
      }));
      await execute(stageFirstRunStatement({ components: company.components, groups: [] }));
    } else if (!installation) {
      // Existing journeys start with an installed owner and page.
      await execute(`INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES ('01J00000000000000000000091','${['synthetic-lamp-owner', 'example.test'].join('@')}','Synthetic Lamp owner','owner','active',${Date.now()});
      INSERT INTO oa_bootstrap(singleton,claim_id,claimed_at) VALUES(1,'01J00000000000000000000091',${Date.now()});
      INSERT INTO page_settings(id,page_name,tagline,accent_color,timezone,hostname,feed_id,mail_from_address,created_at,updated_at) VALUES('default','Synthetic Lamp follow-ups','Durable obligation fixture','#16794C','UTC','${pageHost}','synthetic-lamp-feed-1','synthetic-lamp-sender@example.test','2026-10-01','2026-10-01');
      INSERT INTO setup_readiness(step,evidence_key,checked_at) VALUES('first-run','complete','2026-10-01');`);
    }
    const raw = async (path, init = {}) => {
      const url = new URL(path, appOrigin), headers = new Headers(init.headers);
      headers.set("Host", url.host);
      const response = await runtime.dispatchFetch(url.href, { redirect: "manual", ...init, headers });
      responses.add(new WeakRef(response));
      return response;
    };
    const request = async (path, init = {}) => {
      init = await withDraftVersion(path, init, read => raw(read, { headers: { Cookie: cookie ?? "" } }));
      const headers = new Headers(init.headers);
      headers.set("Origin", appOrigin);
      if (cookie) headers.set("Cookie", cookie);
      if (typeof init.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      return raw(path, { ...init, headers });
    };
    const api = async (path, init = {}) => {
      const response = await request(path, init);
      const text = await response.text();
      return { status: response.status, body: text ? JSON.parse(text) : null, text };
    };
    const post = (path, body = {}) => api(path, { method: "POST", body: JSON.stringify(body) });
    async function signIn(email = "synthetic-lamp-owner@example.test", { fresh = false } = {}) {
      if (fresh) sessions.delete(email);
      if (sessions.has(email)) { cookie = sessions.get(email); return; }
      const anonymous = async (path, value) => raw(path, { method: "POST", headers: { "Content-Type": "application/json", Origin: appOrigin }, body: JSON.stringify(value) });
      let ownerMail = messages.find(message => message.to.includes(email) && /invite/i.test(message.subject) && !consumedSignInMessages.has(message));
      if (!ownerMail) {
        const before = messages.length;
        const linkRequest = await anonymous("/auth/magic-link", { email });
        assert.ok(linkRequest.status >= 200 && linkRequest.status < 300, await linkRequest.clone().text());
        ownerMail = await eventuallyFollowUp(() => messages.slice(before).find(message => message.to.includes(email)), Boolean, "owner sign-in mail crosses the real Resend serializer");
      }
      const token = new URL(ownerMail.text.match(/https?:\/\/[^\s]+/)[0]).searchParams.get("token");
      const confirmed = await anonymous("/auth/confirm", { token });
      assert.equal(confirmed.status, 303, await confirmed.clone().text());
      cookie = confirmed.headers.get("set-cookie").split(";")[0];
      sessions.set(email, cookie);
      consumedSignInMessages.add(ownerMail);
    }
    if (company) {
      const response = await raw("/auth/bootstrap", {
        method: "POST",
        headers: { Origin: appOrigin, "Content-Type": "application/json", "X-Lamp-Resume-First-Run": "1" },
        body: JSON.stringify({ token: setupToken, displayName: `${company.name} owner` }),
      });
      assert.equal(response.status, 303, await response.clone().text());
      cookie = response.headers.get("set-cookie").split(";")[0];
      await response.body?.cancel();
    } else if (signInInitially) await signIn();
    return {
      get runtime() { return runtime; }, get db() { return db; },
      /** A new Worker over the same storage; `bindings` replace the ones it started with, as a deploy does. */
      async restart({ bindings = {}, dist } = {}) {
        await disposeRuntime();
        runtime = undefined;
        if (dist) production = await (await import('./reach-built-worker.mjs')).reachBuiltWorkerOptions(dist);
        runtime = await startRuntime(bindings, appPort);
        db = await runtime.getD1Database("DB");
      },
      execute, get cookie() { return cookie; }, get appOrigin() { return appOrigin; }, get publicOrigin() { return pageHost === "localhost" ? `http://localhost:${appPort}` : `https://${pageHost}`; }, api, post, request, raw, messages, mailReceipts, webhookRequests, channelRequests, signIn,
      recoverWebhook() { webhookOutage = false; },
      async close() { try { await disposeRuntime(); } finally { await rm(state, { recursive: true, force: true }); } },
    };
  } catch (cause) {
    try { await disposeRuntime(); } finally { await rm(state, { recursive: true, force: true }); }
    throw cause;
  }
}
