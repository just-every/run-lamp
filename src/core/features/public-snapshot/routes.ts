import { aliasArtifactKey, isImportAliasPath, isLampPermalink } from "../statuspage-import/public-addresses";
import { isSorryHistoryMonthPath, isSorryMovedPath, sorryNoticeAlias } from "../statuspage-import/public-paths.mjs";
import { SORRY_MOVED_KEY } from "./import-aliases";
import type { Context, Hono } from "hono";

import { createTrafficStorage } from "../traffic-alerts/storage";
import { countsAsVisit } from "../traffic-alerts/visitor";
import type { TrafficSurface } from "../traffic-alerts/surfaces";
import type { AppEnv } from "../../app/types";
import { installedSignIn } from "./installed-signin";
import { escapeHtml, escapeXml } from "./format";
import { applyPublicIsolationHeaders } from "./headers";
import type { PublicSnapshotService } from "./service";
import { incidentPublicationStatus } from "./incident-publication-status";
import { nativeApiArtifact } from "./native-api";
import { componentFeedArchiveKey, feedArchiveKey, historyArchiveKey } from "./archive";
import { PRELAUNCH_ROBOTS_KEY, PRELAUNCH_ROBOTS_TAG } from "../prelaunch/policy";
import { preparePublicSubscribeDocument, wantsNativeSubscribeForm } from "../subscribers/public-subscribe-markup";

// Stable public URLs are selectors, not immutable artifacts. Revalidate the
// generation on every reuse; downstream stale-while-revalidate can otherwise
// hide a newly published pointer for longer than the publication guarantee.
// Bytes remain cacheable using the generation validator below. Outage retention
// is explicit in the DO/edge cache, where responses can be labelled stale.
const CACHE_CONTROL = "public, max-age=0, stale-if-error=3600";
function installedSignInUrl(context: Context<AppEnv>) {
  const target = new URL("/signin", context.req.url);
  target.hostname = context.env.LAMP_APP_HOST.trim().toLowerCase();
  return target.href;
}

const MAINTENANCE_OVERRUN_MS = 15 * 60_000;
function isMaintenanceOverrunning(state: string | null | undefined, endsAt: string | null | undefined, now: number) {
  const end = endsAt ? Date.parse(endsAt) : Number.NaN;
  return state === "In progress" && Number.isFinite(end) && end + MAINTENANCE_OVERRUN_MS <= now;
}
export function applyPublicHeaders(headers: Headers, origin: string, cacheable = true) {
  if (cacheable) headers.set("Cache-Control", CACHE_CONTROL);
  applyPublicIsolationHeaders(headers, origin);
  // Public snapshot bytes contain no credentials or private data. Owner-browser
  // cutover checks must read the real redirect and final response across hosts.
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
}

function publicResponse(body: BodyInit, contentType: string, requestUrl: string, status = 200, cacheable = true, download = false) {
  const headers = new Headers({ "Content-Type": contentType });
  if (download) headers.set("Content-Disposition", "attachment");
  applyPublicHeaders(headers, new URL(requestUrl).origin, cacheable);
  return new Response(body, { status, headers });
}

function unavailable(requestUrl: string) {
  return publicResponse("The last known public status snapshot is unavailable. No current state is being inferred.", "text/plain; charset=utf-8", requestUrl, 503);
}

// Outage copies carry the withdrawal digest of the generation they came from (withdrawals.ts). One marker per
// edge location holds the newest digest any read there has seen; a copy that does not match it is never served.
const WITHDRAWALS_HEADER = "X-Lamp-Withdrawals";
const markerRequest = (origin: string) => new Request(`${origin}/.lamp/outage-withdrawals`, { method: "GET" });
let seenWithdrawals: string | undefined;

/** Record a selected generation's withdrawal digest for this edge location. Never moves back to an older generation. */
export async function noteWithdrawals(cache: Cache | null, origin: string, generation: number, withdrawals: string | undefined) {
  if (!cache || !withdrawals) return;
  const value = `${generation}:${withdrawals}`;
  if (seenWithdrawals === value) return;
  try {
    const current = await cache.match(markerRequest(origin));
    const recorded = current ? await current.text() : "";
    if (recorded && Number(recorded.split(":")[0]) >= generation) { seenWithdrawals = recorded === value ? value : seenWithdrawals; return; }
    // Outlives every outage copy (one hour), so a copy never outlives the marker that retires it.
    await cache.put(markerRequest(origin), new Response(value, { headers: { "Cache-Control": "public, max-age=7200" } }));
    seenWithdrawals = value;
  } catch { /* The marker is best effort only in the sense that a missing one retires nothing new. */ }
}

async function servableOutageCopy(cache: Cache, origin: string, cached: Response) {
  const marker = await cache.match(markerRequest(origin)).catch(() => undefined);
  if (!marker) return true;
  const digest = (await marker.text()).split(":").slice(1).join(":");
  return cached.headers.get(WITHDRAWALS_HEADER) === digest;
}

export async function cacheResponse(cache: Cache | null, request: Request, response: Response, withdrawals?: string) {
  if (!cache) return false;
  try {
    const validator = response.headers.get("ETag");
    if (validator) {
      const retained = await cache.match(request);
      if (retained) {
        await retained.body?.cancel();
        if (retained.headers.get("ETag") === validator) return true;
      }
    }
    const headers = new Headers(response.headers);
    // Cache API does not honour stale-if-error. Retain the immutable artifact
    // independently for the promised outage window while keeping the public
    // response's generation-revalidation policy unchanged.
    headers.set("Cache-Control", "public, max-age=3600");
    if (withdrawals) headers.set(WITHDRAWALS_HEADER, withdrawals);
    await cache.put(request, new Response(response.clone().body, { status: response.status, statusText: response.statusText, headers }));
    return true;
  } catch {
    // The cache is an optional stale source. Its write availability must not
    // change the result of a successful immutable R2 snapshot read.
    return false;
  }
}

async function labelledStaleResponse(cached: Response, artifact: string) {
  const headers = new Headers(cached.headers);
  headers.set("Cache-Control", CACHE_CONTROL);
  headers.set("X-Lamp-Snapshot-State", "stale");
  headers.set("X-Lamp-Snapshot-Retained", "true");
  headers.delete("ETag");
  headers.set("Warning", '110 - "Response is stale"');
  const contentType = headers.get("Content-Type") ?? "";
  const message = `Last known state — content generated at ${headers.get("X-Lamp-Snapshot-Generated-At") ?? "unknown"}; current state could not be verified.`;
  if (contentType.includes("text/html")) {
    // Parse HTML rather than reconstructing a tag with a regular expression:
    // a quoted attribute can itself contain a closing angle bracket.
    return new HTMLRewriter().on("body", {
      element(element) {
        element.prepend(`<aside role="status" aria-live="polite" class="snapshot-stale">${escapeHtml(message)}</aside>`, { html: true });
      },
    }).transform(new Response(cached.body, { status: cached.status, headers }));
  }
  if (contentType.includes("atom+xml")) {
    // These feeds are generated snapshot artifacts. Preserve their title bytes
    // whole and insert only escaped text, without matching/rebuilding XML tags.
    const body = (await cached.clone().text()).replace("</title>", () => `</title><subtitle>${escapeXml(message)}</subtitle>`);
    return new Response(body, { status: cached.status, headers });
  }
  if (contentType.includes("rss+xml")) {
    const xml = await cached.clone().text();
    const opening = xml.indexOf("<description>");
    const start = opening + "<description>".length;
    const end = xml.indexOf("</description>", start);
    const body = opening < 0 || end < 0 ? xml : xml.slice(0, start) + escapeXml(message) + xml.slice(end);
    return new Response(body, { status: cached.status, headers });
  }
  if (artifact === "status.json" && contentType.includes("application/json")) {
    const payload = JSON.parse(await cached.clone().text()) as Record<string, unknown>;
    return new Response(JSON.stringify({ ...payload, snapshotState: "stale" }), { status: cached.status, headers });
  }
  if ((artifact === "widget.js" || artifact === "embed/script.js") && contentType.includes("javascript")) {
    const body = `${await cached.clone().text()};(()=>{const n=document.currentScript?.nextElementSibling;if(n?.getAttribute('role')==='status'){const l=document.createElement('span');l.textContent=${JSON.stringify(` · Last known state — generated at ${headers.get('X-Lamp-Snapshot-Generated-At') ?? 'unknown'}`)};n.append(l)}})();`;
    return new Response(body, { status: cached.status, headers });
  }
  return new Response(cached.body, { status: cached.status, headers });
}

function maintenanceOverrunState(html: string, now: number) {
  return [...html.matchAll(/<p class="maintenance-window"([^>]*)>/g)].map(([, attributes]) => {
    const state = attributes.match(/\bdata-maintenance-state="([^"]*)"/)?.[1];
    const endsAt = attributes.match(/\bdata-maintenance-ends-at="([^"]*)"/)?.[1];
    return isMaintenanceOverrunning(state, endsAt, now) ? "1" : "0";
  }).join("");
}

function currentMaintenanceOverruns(response: Response, now: number) {
  if (!response.headers.get("Content-Type")?.includes("text/html")) return response;
  return new HTMLRewriter()
    .on("p.maintenance-window[data-maintenance-state] span.overrun", { element(element) { element.remove(); } })
    .on("p.maintenance-window", {
      element(element) {
        const state = element.getAttribute("data-maintenance-state");
        const endsAt = element.getAttribute("data-maintenance-ends-at");
        if (!isMaintenanceOverrunning(state, endsAt, now)) return;
        element.onEndTag((endTag) => { endTag.before(' <span class="overrun">Running longer than planned</span>', { html: true }); });
      },
    }).transform(response);
}

/** A page read by signed-in people under the app's hostname. `notice` heads every document of it. */
interface ProtectedPage { path: string; prefix: string; accentColor: string | null; notice: string | null }

export function snapshotArtifactRoute(
  service: Pick<PublicSnapshotService, "readArtifact" | "prelaunch" | "hasCurrentSnapshot">,
  protectedPage?: ProtectedPage,
) {
  // While the page is pre-launch every answer from the page host asks search engines to stay away.
  const answerArtifact = (artifact: (context: Context<AppEnv>) => string, download: boolean, missingArtifacts: string[], seen: { prelaunch?: boolean }) => async (context: Context<AppEnv>): Promise<Response> => {
    // Only the fixed surface crosses this boundary: never the request, path,
    // query, cookie, address or user agent. Counting cannot delay public bytes.
    const key = artifact(context);
    const surface: TrafficSurface = key === 'page.html' ? 'page' : key.startsWith('history/') || key === 'history.html' || key.startsWith('aliases/') ? 'history' : key.startsWith('incidents/') ? 'incident' : key.startsWith('maintenance/') || key === 'maintenance.ics' ? 'maintenance' : key.startsWith('feed.') || key.startsWith('history.') ? 'feed' : key === 'widget.js' || key === 'embed/script.js' ? 'widget' : key === 'status.json' ? 'status' : key.startsWith('assets/') ? 'asset' : key.startsWith('badge.') ? 'badge' : key.startsWith('components/') ? 'component' : 'public-api';
    if (countsAsVisit(context.req.raw)) context.executionCtx.waitUntil(createTrafficStorage(context.env.SNAPSHOTS).increment(surface, Date.now()));
    const cache = await caches.open("lamp-public-snapshot-fallback").catch(() => null);
    const cacheUrl = new URL(context.req.url);
    cacheUrl.search = ""; // Public artifacts do not vary by query parameters.
    if (cacheUrl.pathname.startsWith("/api/public/v1/") || key.startsWith("archive/")) cacheUrl.searchParams.set("artifact", key);
    const cacheRequest = new Request(cacheUrl, { method: "GET" });
    try {
      const object = await service.readArtifact(artifact(context));
      if (object) seen.prelaunch = object.prelaunch;
      if (object) {
        const redirect = object.contentType === "application/vnd.lamp.redirect+json" ? JSON.parse(new TextDecoder().decode(object.bytes)).target : null;
        const path = new URL(context.req.url).pathname;
        const historyRedirect = (redirect === "/history/" && (path === "/history" || path === "/notices" || isSorryHistoryMonthPath(path)))
          // Previously retained Sorry snapshots used /history as canonical.
          || (redirect === "/history" && ["/notices", "/history/"].includes(path));
        if (redirect !== null && (typeof redirect !== "string" || !(isLampPermalink(redirect) || historyRedirect))) throw new Error("Invalid snapshot redirect.");
        let response = publicResponse(redirect ? "" : object.bytes, redirect ? "text/plain; charset=utf-8" : object.contentType, context.req.url, redirect ? 301 : 200, true, download);
        if (redirect) response.headers.set("Location", redirect);
        response.headers.set("X-Lamp-Snapshot-Generated-At", object.generatedAt);
        response.headers.set("X-Lamp-Snapshot-Version", object.version);
        const servedAt = Date.now();
        // HTML also varies with its serving-time action and full installed URL.
        // Version that transformation so an old validator cannot retain a
        // header sign-in link after an upgrade of the same stored artifact.
        const isHtml = object.contentType.includes("text/html");
        const signIn = isHtml ? installedSignInUrl(context) : "";
        const prepared = object.home?.signIn === signIn && object.home.explicitFooter === true;
        const overrunState = isHtml && (!prepared || object.home?.maintenance)
          ? maintenanceOverrunState(new TextDecoder().decode(object.bytes), servedAt) : "";
        const representation = isHtml
          ? `installed-signin-footer-v4:${signIn}${overrunState.includes("1") ? `:maintenance-overrun-v1:${overrunState}` : ""}`
          : context.env?.LAMP_APP_HOST ?? "";
        const etag = `W/"${encodeURIComponent(object.version)}/${encodeURIComponent(artifact(context))}/${encodeURIComponent(representation)}"`;
        response.headers.set("ETag", etag);
        if (isHtml && !prepared) response = installedSignIn(response, signIn);
        if (overrunState) response = currentMaintenanceOverruns(response, servedAt);
        if (object.retainedReady) response.headers.set("X-Lamp-Snapshot-Retained", "true");
        if (object.generation !== undefined) await noteWithdrawals(cache, cacheUrl.origin, object.generation, object.withdrawals);
        await cacheResponse(cache, cacheRequest, response, object.withdrawals);
        if (object.stale) return labelledStaleResponse(response, artifact(context));
        // Only a verified current generation can return 304. An outage must
        // deliver the stale-labelled body even if the visitor has these bytes.
        const validators = context.req.header("If-None-Match")?.split(",").map((value) => value.trim().replace(/^W\//, ""));
        if (response.status === 200 && !wantsNativeSubscribeForm(context.req.raw) && validators?.some((value) => value === "*" || value === etag.replace(/^W\//, ""))) {
          await response.body?.cancel();
          return new Response(null, { status: 304, headers: response.headers });
        }
        return response;
      }
      // The selected generation no longer holds this address (a withdrawal, a privacy change). Drop the outage
      // copy so a later storage failure cannot serve the earlier bytes as the last known state.
      await cache?.delete(cacheRequest).catch(() => false);
      // The first stored stand-in answers. The moved-from-Sorry page is the answer for that address, so it is a 200.
      for (const missingArtifact of missingArtifacts) {
        const notFound = await service.readArtifact(missingArtifact);
        if (!notFound) continue;
        seen.prelaunch = notFound.prelaunch;
        const response = installedSignIn(publicResponse(notFound.bytes, notFound.contentType, context.req.url, missingArtifact === SORRY_MOVED_KEY ? 200 : 404), installedSignInUrl(context));
        response.headers.set("X-Lamp-Snapshot-Generated-At", notFound.generatedAt);
        if (notFound.retainedReady) response.headers.set("X-Lamp-Snapshot-Retained", "true");
        return notFound.stale ? labelledStaleResponse(response, missingArtifact) : response;
      }
      const response = (await service.hasCurrentSnapshot())
        ? publicResponse("The requested public status artifact was not found.", "text/plain; charset=utf-8", context.req.url, 404)
        : unavailable(context.req.url);
      if (response.status === 200) await cacheResponse(cache, cacheRequest, response);
      return response;
    } catch {
      const cached = await cache?.match(cacheRequest).catch(() => undefined);
      // A copy from before a withdrawal this location has since seen is not the last known state.
      if (cached && await servableOutageCopy(cache!, cacheUrl.origin, cached)) {
        return labelledStaleResponse(currentMaintenanceOverruns(installedSignIn(cached, installedSignInUrl(context)), Date.now()), artifact(context));
      }
      return unavailable(context.req.url);
    }
  };

  return (artifact: (context: Context<AppEnv>) => string, download = false, missingArtifact?: string | string[]) => {
    const missingArtifacts = missingArtifact === undefined ? [] : Array.isArray(missingArtifact) ? missingArtifact : [missingArtifact];
    return async (context: Context<AppEnv>) => {
      if (protectedPage) return answerProtectedArtifact(service, artifact(context), context.req.url, protectedPage, missingArtifacts.at(-1));
      // The artifact read already carries the generation's pre-launch flag, so a served page reads the pointer once;
      // only an answer that never reached a stored artifact asks the service again.
      const seen: { prelaunch?: boolean } = {};
      const response = await answerArtifact(artifact, download, missingArtifacts, seen)(context);
      if (seen.prelaunch ?? await service.prelaunch()) response.headers.set("X-Robots-Tag", PRELAUNCH_ROBOTS_TAG);
      return preparePublicSubscribeDocument(response, context.req.raw, context.env);
    };
  };
}

export function registerPublicSnapshotRoutes(app: Hono<AppEnv>, service: PublicSnapshotService, protectedPage?: ProtectedPage) {
  const serve = snapshotArtifactRoute(service, protectedPage);

  // Today's answer for this path is the Worker's plain 404; only a pre-launch page has a robots.txt.
  app.get("/robots.txt", async context => {
    const object = await service.readArtifact(PRELAUNCH_ROBOTS_KEY).catch(() => null);
    if (!object?.prelaunch) return new Response("Not found.", { status: 404 });
    const response = publicResponse(object.bytes, object.contentType, context.req.url);
    response.headers.set("X-Robots-Tag", PRELAUNCH_ROBOTS_TAG);
    return response;
  });
  app.get("*", async (context, next) => {
    const path = new URL(context.req.url).pathname;
    if (protectedPage) return next();
    if (["/history.atom", "/history.rss"].includes(path)) return next();
    if (!isImportAliasPath(path)) return next();
    // Every valid Sorry month shares the retained collection redirect. Its
    // absence after undo yields 404, even for a month never previously visited.
    // A Sorry address with no record here (a notice posted on Sorry after the move,
    // Sorry's subscribe or manage pages) gets the moved page, which a Sorry import stores.
    return serve(() => aliasArtifactKey(isSorryHistoryMonthPath(path) ? "/notices" : sorryNoticeAlias(path)), false, isSorryMovedPath(path) ? [SORRY_MOVED_KEY, "not-found.html"] : "not-found.html")(context);
  });
  app.get("/maintenance/:reference", serve((context) => `maintenance/${encodeURIComponent(context.req.param("reference") ?? "")}.html`, false, "not-found.html"));
  app.get("/", serve(() => "page.html"));
  app.get("/history/:month", serve(context => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(context.req.param("month") ?? "") ? historyArchiveKey(context.req.param("month"), context.req.query("cursor")) : "history/invalid.html", false, "not-found.html"));
  app.get("/history", serve(context => historyArchiveKey(undefined, context.req.query("cursor")), false, "not-found.html"));
  app.get("/incidents/:reference/publication", context => incidentPublicationStatus(context, service, protectedPage?.path ?? "public"));
  app.get("/incidents/:reference", serve((context) => `incidents/${encodeURIComponent(context.req.param("reference") ?? "")}.html`, false, "not-found.html"));
  app.get("/maintenance.ics", serve(() => "maintenance.ics"));
  app.get("/feed.atom", serve(context => feedArchiveKey("atom", context.req.query("cursor"))));
  app.get("/feed.rss", serve(context => feedArchiveKey("rss", context.req.query("cursor"))));
  // Better Stack's public pages publish their RSS feed here; readers of a moved hostname keep asking for it.
  app.get("/feed", serve(context => feedArchiveKey("rss", context.req.query("cursor"))));
  app.get("/history.atom", serve(context => context.req.query("cursor") ? feedArchiveKey("atom", context.req.query("cursor")) : "history.atom"));
  app.get("/history.rss", serve(context => context.req.query("cursor") ? feedArchiveKey("rss", context.req.query("cursor")) : "history.rss"));
  app.get("/badge.svg", serve(() => "badge.svg"));
  app.get("/badge.json", serve(() => "badge.json"));
  for (const resource of ["feed.atom", "feed.rss", "badge.svg", "uptime.svg"]) {
    app.get(`/components/:slug/${resource}`, serve(context => resource === "feed.atom" || resource === "feed.rss" ? componentFeedArchiveKey(context.req.param("slug") ?? "", resource === "feed.atom" ? "atom" : "rss", context.req.query("cursor")) : `components/${encodeURIComponent(context.req.param("slug") ?? "")}/${resource}`));
  }
  app.get("/api/v2/*", serve(context => new URL(context.req.url).pathname.slice(1)));
  for (const path of ["/api/public/v1", "/api/public/v1/", "/api/public/v1/summary.json"]) app.get(path, serve(() => "api/public/v1/summary.json"));
  app.get("/api/public/v1/*", serve(context => nativeApiArtifact(new URL(context.req.url).pathname, context.req.query("cursor"))));
  app.get("/widget.js", serve(() => "widget.js"));
  app.get("/embed/script.js", serve(() => "embed/script.js"));
  app.get("/assets/status-page.css", serve(() => "assets/status-page.css"));
  app.get("/assets/status-page.js", serve(() => "assets/status-page.js"));
  // A chosen built-in template's own stylesheet and script; the default page never loads them.
  app.get("/assets/template.css", serve(() => "assets/template.css"));
  app.get("/assets/template.js", serve(() => "assets/template.js"));
  app.get("/assets/theme-font", serve(() => "assets/theme-font", true));
  app.get("/assets/theme-header", serve(() => "assets/theme-header", true));
  app.get("/assets/logo", serve(() => "assets/logo", true));
  app.get("/assets/favicon.svg", serve(() => "assets/favicon.svg"));
  app.get("/assets/mark.svg", serve(() => "assets/mark.svg"));
  app.get("/assets/og.svg", serve(() => "assets/og.svg"));
  app.get("/assets/og.png", serve(() => "assets/og.png"));
  app.get("/api/public/dependencies", serve(() => "api/public/dependencies"));
  app.get("/api/public/status", serve(() => "status.json"));
}

export function protectedSnapshotHeaders(headers = new Headers()) {
  headers.delete("Access-Control-Allow-Origin");
  headers.set("Cache-Control", "private, no-store");
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Robots-Tag", PRELAUNCH_ROBOTS_TAG);
  return headers;
}

async function answerProtectedArtifact(service: Pick<PublicSnapshotService, "readArtifact">, key: string, requestUrl: string, { prefix, accentColor, notice }: ProtectedPage, missing?: string) {
  const headers = protectedSnapshotHeaders();
  applyPublicIsolationHeaders(headers, new URL(requestUrl).origin);
  try {
    let object = await service.readArtifact(key);
    const status = object ? 200 : 404;
    if (!object && missing) object = await service.readArtifact(missing);
    if (!object) return new Response("Status resource not found.", { status, headers });
    headers.set("Content-Type", object.contentType);
    headers.set("X-Lamp-Snapshot-Version", object.version);
    headers.set("X-Lamp-Snapshot-Generated-At", object.generatedAt);
    if (object.retainedReady) headers.set("X-Lamp-Snapshot-Retained", "true");
    let rewriter: HTMLRewriter | undefined;
    if (object.contentType.includes("text/html")) {
      rewriter = new HTMLRewriter();
      // Protected pages have no Subscribe action, so use their saved accent in
      // the masthead. Decorate on read so retained snapshots pick it up too.
      if (accentColor && /^#[0-9a-f]{6}$/i.test(accentColor)) {
        const styles = `.masthead-brand{border-inline-start:4px solid ${accentColor.toUpperCase()};padding-inline-start:12px}`;
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(styles));
        const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
        const policy = headers.get("Content-Security-Policy")!;
        headers.set("Content-Security-Policy", policy.replace("style-src ", `style-src 'sha256-${hash}' `));
        rewriter.on("head", { element(element) { element.append(`<style>${styles}</style>`, { html: true }); } });
      }
      const scopeLink = (attribute: "href" | "src") => ({
        element(element: Element) {
          const value = element.getAttribute(attribute);
          if (value?.startsWith("/") && !value.startsWith("//")
            && !["/signin", "/docs/accessibility/vpat"].includes(value)) element.setAttribute(attribute, prefix + value);
        },
      });
      rewriter.on("a[href], link[href]", scopeLink("href"))
        .on("img[src], script[src]", scopeLink("src"))
        .on("a[data-lamp-signin]", { element(element) { element.remove(); } });
      if (notice) {
        rewriter.on("body", { element(element) { element.prepend(`<aside class="snapshot-stale">${escapeHtml(notice)}</aside>`, { html: true }); } })
          // The forms post to the page's own hostname, which does not answer for Lamp here.
          .on('form[action^="/subscribe"]', { element(element) { element.setAttribute("inert", ""); } });
      }
    }
    let response = new Response(object.bytes, { status, headers });
    if (rewriter) {
      response = rewriter.transform(response);
      response = currentMaintenanceOverruns(response, Date.now());
    }
    if (object.stale) {
      response = await labelledStaleResponse(response, key);
      protectedSnapshotHeaders(response.headers);
    }
    return response;
  } catch {
    return new Response("The last known status snapshot is unavailable.", { status: 503, headers });
  }
}
