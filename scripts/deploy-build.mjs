import { spawnSync } from "node:child_process";

import { resourceNames } from "./ops-config.mjs";
import { readBuiltWorkerArtifact } from "./build-output.mjs";
import { ownerPairingVars } from "./owner-claim-config.mjs";
import { ownerPairingSettings } from '@runeditrun/rer/internal/modules/deploy-kit/pairing-inputs.mjs';

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed.`);
}

/** Build the Start Worker from a generated Wrangler config and check that the emitted
 * configuration kept this deployment's name, runtime settings and bindings. */
export async function buildGeneratedWorker(configPath, expected) {
  run("pnpm", ["run", "build:app"], { env: { ...process.env, LAMP_WRANGLER_CONFIG: configPath } });
  const built = await readBuiltWorkerArtifact();
  const worker = resourceNames(expected.environment, expected.resourcePrefix, expected.pageWorker).worker;
  if (built.config.name !== worker) throw new Error(`Vite emitted ${built.config.name ?? "an unnamed Worker"} instead of ${worker}.`);
  if (built.config.compatibility_date !== "2026-09-08" || !["nodejs_compat", "global_fetch_strictly_public"].every(flag => built.config.compatibility_flags?.includes(flag))) throw new Error("The compiled Worker configuration did not retain the required Start compatibility settings.");
  if (built.config.vars?.LAMP_PAGE_HOST !== expected.pageHost || built.config.vars?.LAMP_APP_HOST !== expected.appHost || built.config.vars?.MAIL_PROVIDER !== expected.mailProvider || built.config.vars?.MAIL_FROM_ADDRESS !== (expected.mailProvider === "none" ? undefined : expected.mailFromAddress)) throw new Error("The compiled Worker configuration did not retain the generated deployment bindings.");
  if (built.config.vars?.MAIL_RECIPIENTS !== (expected.mailRecipients === "any" ? undefined : expected.mailRecipients)
    || built.config.vars?.MAIL_SUBSCRIBE_SITE_KEY !== expected.mailSubscribeSiteKey) throw new Error("The compiled Worker configuration did not retain MAIL_RECIPIENTS.");
  if (expected.mailProvider === "rer" && (built.config.vars?.MAIL_FROM !== expected.mailFromAddress || built.config.vars?.MAIL_RELAY_URL !== expected.mailRelayUrl)) throw new Error("The compiled Worker configuration did not retain managed mail bindings.");
  const pairing = ownerPairingVars(expected);
  for (const name of ownerPairingSettings) {
    if (built.config.vars?.[name] !== pairing[name]) throw new Error(`The compiled Worker configuration did not retain the intended ${name} binding.`);
  }
  return built;
}
