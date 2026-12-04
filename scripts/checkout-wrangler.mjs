import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

// The checkout's own Wrangler, run by this Node: a restore needs no global pnpm.
export function wrangler(args, options = {}) {
  const result = spawnSync(process.execPath, [resolve("node_modules", "wrangler", "bin", "wrangler.js"), ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], ...options });
  if (result.status !== 0) throw new Error(`wrangler ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout;
}
