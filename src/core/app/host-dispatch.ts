import { isImportAliasPath } from "../features/statuspage-import/public-addresses";
import { isAgentDoorPath } from "../agent-door/paths";
import { publicAccessibilityReportPath } from "../features/public-snapshot/public-footer";
export type LampSurface = "page" | "app" | "protected-page";

/** A status page read by signed-in people on the app's hostname. `public` is the main page, which its owner can read here
 * while its own hostname still leads to another service; no other page can take that path. */
export function protectedPageAddress(pathname: string) {
  const match = /^\/status-pages\/([a-z0-9]+(?:-[a-z0-9]+)*)(\/.*)?$/.exec(pathname);
  return match && match[1].length <= 48 ? { page: match[1], resource: match[2] ?? "/" } : null;
}

export interface HostDispatchBindings {
  LAMP_PAGE_HOST: string;
  LAMP_APP_HOST: string;
}

const pageExactPaths = new Set([
  "/history",
  "/feed.atom",
  "/maintenance.ics",
  "/feed.rss", "/feed", "/history.atom", "/history.rss", "/badge.svg", "/badge.json", "/embed/script.js", "/api/public/v1",
  "/widget.js",
  "/api/public/status",
  "/api/public/dependencies",
  "/api/public/sms/inbound",
  "/api/public/sms/status",
  "/subscribe",
  "/unsubscribe",
  publicAccessibilityReportPath,
]);
const pagePathPrefixes = ["/subscribe/", "/history/", "/incidents/", "/maintenance/", "/components/", "/api/v2/", "/api/public/v1/", "/assets/", "/manage/", "/unsubscribe/", "/confirm-subscription/"];
/** What tools post to Lamp: alerts and mail receipts. Both hosts answer, because the page's hostname can leave for
 * another status page and the app's does not. */
const intakePathPrefix = "/api/intake/";
// `/lamp` is the landing page's former address; server.ts redirects it to `/` for one release.
// `/docs` and `/docs/` are the product's own docs, public and on the app host only: the page host's paths are the status
// snapshot's. `/setup/state` and `/brand/` serve the Lobby, the app host's home page.
const appExactPaths = new Set(["/setup/status", "/setup/state", "/setup", "/health", "/health/deep", "/signin", "/lamp", "/docs", "/app", "/api/app", "/api/rer/cutover-status", "/api/rer/owner-claim-status", "/api/rer/source-capture", "/rer-theme.css", "/api/chat/slack", "/api/chat/teams"]);
const appPathPrefixes = ["/auth/", "/docs/", "/.well-known/rer-", "/app/", "/app-assets/", "/brand/", "/api/app/", "/api/v1/", "/v1/pages/", "/api/rer/import/", "/api/operator/import/", "/_serverFn/"];
// Vite and TanStack Start request these modules only from `vite dev`. They are
// never enabled by the emitted Worker, which continues to expose only the
// declared app paths above. `/package.json` is the module the landing page reads
// its repository link from; the build inlines it.
const developmentAppPathPrefixes = ["/@id/", "/@tanstack-start/", "/@vite/", "/@fs/", "/@react-refresh", "/node_modules/", "/src/", "/package.json"];
const hostnamePattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function configuredHostname(value: unknown, variableName: string) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${variableName} is required.`);
  }
  const hostname = value.trim().toLowerCase();
  if (!hostnamePattern.test(hostname)) {
    throw new Error(`${variableName} must be a hostname without a protocol or port.`);
  }
  return hostname;
}

function matches(pathname: string, exactPaths: Set<string>, prefixes: string[]) {
  return exactPaths.has(pathname) || prefixes.some((prefix) => pathname.startsWith(prefix));
}

export function isDevelopmentAppPath(pathname: string) {
  return developmentAppPathPrefixes.some((prefix) => pathname.startsWith(prefix));
}

export function isAppAssetPath(pathname: string, development = false) {
  return pathname.startsWith("/app-assets/") || pathname.startsWith("/brand/") || pathname === "/rer-theme.css"
    || (development && isDevelopmentAppPath(pathname));
}

/**
 * Keeps the public status surface and the operator surface on their own
 * hostnames. Each host has its own home page at `/`: the page host's is the
 * public status page, the app host's is the Lobby. One hostname for
 * both would leave `/` ambiguous, so equal hosts fail at startup.
 */
export function createHostDispatch(bindings: HostDispatchBindings) {
  const pageHost = configuredHostname(bindings.LAMP_PAGE_HOST, "LAMP_PAGE_HOST");
  const appHost = configuredHostname(bindings.LAMP_APP_HOST, "LAMP_APP_HOST");
  if (pageHost === appHost) {
    throw new Error("LAMP_PAGE_HOST and LAMP_APP_HOST must be different hostnames: each serves its own home page at /.");
  }

  function surfaceForUrl(method: string, url: URL, { allowDevelopmentAssets = false } = {}): LampSurface | null {
    const { hostname: requestHost, pathname } = url;

    if (protectedPageAddress(pathname)) return requestHost === appHost ? "protected-page" : null;
    if (pathname === "/") {
      if (requestHost === pageHost) return "page";
      if (requestHost === appHost) return "app";
      return null;
    }
    // Both hosts have a robots.txt: the page host's is the snapshot's, the app host's exists only while pre-launch is on.
    if (pathname === "/robots.txt") return requestHost === pageHost ? "page" : requestHost === appHost ? "app" : null;
    // The page host answers the same /health as the app host: it is one Worker, and the answer holds no
    // secret (ok, the last check time, and the deployment's source, fingerprint and version ids).
    if (pathname === "/health" && requestHost === pageHost) return "page";
    if (pathname.startsWith(intakePathPrefix)) return requestHost === pageHost ? "page" : requestHost === appHost ? "app" : null;
    // Mail keeps its links when the page gets another name. Wherever the former name still leads here, unsubscribing works:
    // the signed token in the path says who stops, not the host.
    if (pathname.startsWith("/unsubscribe/") && requestHost !== appHost) return "page";
    if (matches(pathname, pageExactPaths, pagePathPrefixes)) {
      return requestHost === pageHost ? "page" : null;
    }
    if (isAgentDoorPath(pathname) || matches(pathname, appExactPaths, appPathPrefixes) || (allowDevelopmentAssets && isDevelopmentAppPath(pathname))) {
      return requestHost === appHost ? "app" : null;
    }
    return requestHost === pageHost && (method === "GET" || method === "HEAD") && isImportAliasPath(pathname) ? "page" : null;
  }

  return {
    surfaceForUrl,
    surfaceFor: (request: Request, options?: { allowDevelopmentAssets?: boolean }) => surfaceForUrl(request.method, new URL(request.url), options),
  };
}
