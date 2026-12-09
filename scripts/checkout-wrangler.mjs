import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

// On our managed hosting the Cloudflare key is a Business lease the platform only accepts at its own proxy, and Wrangler talks to
// Cloudflare with its own HTTP client, which the rer deploy preload cannot redirect. Point Wrangler at the proxy for those runs.
export function managedApiBase(env) {
  if (!env.RER_MANAGED_CLOUDFLARE_ORIGIN || !/^bz_cf_/.test(env.CLOUDFLARE_API_TOKEN ?? "")) return undefined;
  return new URL("/api/business/managed-cloudflare", env.RER_MANAGED_CLOUDFLARE_ORIGIN).href.replace(/\/$/, "");
}

// Every Lamp entry that can reach Cloudflare (deploy, setup, import, export, signin-link) calls this before its first
// provider request, so each Wrangler it starts or loads (upload, migrations, D1 reads, remote bindings) inherits the proxy.
// On an owner's own account it changes nothing.
export function routeManagedCloudflare(env = process.env) {
  const base = managedApiBase(env);
  if (base) env.CLOUDFLARE_API_BASE_URL = base;
}

// The checkout's own Wrangler, run by this Node: a restore needs no global pnpm.
export function wrangler(args, options = {}) {
  const env = { ...(options.env ?? process.env) };
  routeManagedCloudflare(env);
  const result = spawnSync(process.execPath, [resolve("node_modules", "wrangler", "bin", "wrangler.js"), ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], ...options, env });
  if (result.status !== 0) throw new Error(`wrangler ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}
