import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { nativePutBack, nativeVersionUpdate, servedVersion, versionText } from "@runeditrun/rer/internal/modules/deploy-kit/native-version.mjs";
import { importDoor, pairedBindings } from "@runeditrun/rer/internal/modules/deploy-kit/pairing-inputs.mjs";
import { resourceNames, writeGeneratedWrangler } from "./ops-config.mjs";
import { importDoorNotice, ownerPairingVars } from "./owner-claim-config.mjs";
import { deploymentOwnership } from "./deployment-ownership.mjs";
import { nativeWorkerCpuLimit } from "./deployment-cpu-limit.mjs";
import { replacedSecrets } from "./deployment-secrets.mjs";
import { deployFingerprint, deploySource, identityVars, reportsIdentity } from "./deployment-identity.mjs";
import { buildGeneratedWorker, run } from "./deploy-build.mjs";
import { applyShippedMigrations } from "./setup-migrations.mjs";
import { applyOwnerMigrations } from "./owner-migrations.mjs";
import { wrangler } from "./checkout-wrangler.mjs";

/* `rer deploy --version-only` and `rer deploy --put-back VERSION_ID` for an existing custom-domain
 * installation. The standard deploy runs setup and `wrangler deploy`, which reconciles the
 * generated routes and custom domain and writes page and first-run settings. This path changes
 * only what serves: it applies the release's migrations to the installation's own D1, uploads
 * a Worker version that is not yet deployed, and activates exactly that version through Base's
 * native-version steps, which journal the change and keep rer's ownership record. Routes, the
 * custom domain, cron, queue consumer, workers.dev setting, held secrets, Business pairing and
 * import setting stay as they are. A put-back names the recorded version to serve.
 *
 * One pairing change crosses this path: the first Business trust (all five settings `app.pair`
 * returns) applied to a version that holds none of them, and the named put-back across it. Every
 * other trust difference, a partial set or a replaced Business, needs the standard deploy. */

const HEALTH_WAIT_MS = 180_000;

// Both hostnames must serve the recorded version: rer's record, Cloudflare and /health agree.
async function servedEverywhere(config, { source, fingerprint, versionId }) {
  for (const host of [config.appHost, config.pageHost]) {
    let response, health;
    for (const deadline = Date.now() + HEALTH_WAIT_MS; ; await new Promise(next => setTimeout(next, 3_000))) {
      response = await fetch(`https://${host}/health`, { cache: "no-store", signal: AbortSignal.timeout(15_000), redirect: "error" }).catch(() => null);
      health = await response?.json().catch(() => null);
      if ((response?.status === 200 && reportsIdentity(health, { source, fingerprint }) && health.deployment.versionId === versionId) || Date.now() > deadline) break;
    }
    if (response?.status !== 200 || health?.deployment?.versionId !== versionId || !reportsIdentity(health, { source, fingerprint }))
      throw new Error(`Worker version ${versionId} is active, but https://${host}/health did not name it within ${HEALTH_WAIT_MS / 1000} seconds (HTTP ${response?.status ?? "unreachable"}, version ${health?.deployment?.versionId ?? "unknown"}).`);
    console.log(`https://${host}/health serves Worker version ${versionId} (commit ${source.slice(0, 12)}).`);
  }
}

// Wrangler names the version it uploaded in its machine-readable output. It sends no secret and keeps every held one, so
// the version inherits the serving version's: rer needs that recorded before it puts the serving version back.
async function uploadVersion(builtConfig, identity, wranglerOptions, served) {
  const directory = await mkdtemp(join(tmpdir(), "lamp-version-"));
  const output = join(directory, "wrangler.jsonl");
  try {
    run("pnpm", ["exec", "wrangler", "versions", "upload", "--config", builtConfig, ...identityVars(identity)],
      { env: { ...process.env, ...wranglerOptions.env, WRANGLER_OUTPUT_FILE_PATH: output } });
    const uploads = (await readFile(output, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(entry => entry.type === "version-upload");
    if (uploads.length !== 1 || typeof uploads[0].version_id !== "string") throw new Error("Wrangler did not report the uploaded Worker version.");
    return { versionId: uploads[0].version_id, inheritedFrom: served.versionId };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function versionOnlyDeploy(flags, config, wranglerOptions = {}) {
  const putBack = flags.get("put-back");
  const flag = putBack ? "--put-back" : "--version-only";
  if (flags.get("version-only") && putBack) throw new Error("Use --version-only and --put-back on separate runs.");
  if (flags.get("restore-from")) throw new Error(`${flag} keeps the installation's data; a restore needs a fresh environment.`);
  if (config.hosting === "workers-dev") throw new Error(`${flag} keeps a custom-domain installation's routes. A workers.dev installation updates with the standard rer deploy.`);
  if (replacedSecrets().length) throw new Error(`${flag} keeps the secrets the Worker holds. Rotate them with the standard rer deploy.`);
  const names = resourceNames(config.environment, config.resourcePrefix, config.pageWorker);
  const ownership = deploymentOwnership(config);
  const [target, statePath] = [ownership.target(false), ownership.path(false)];
  const recorded = (await ownership.read(false)).owned.d1[names.database];
  const command = `rer deploy ${flag}${putBack ? ` ${putBack}` : ""} --environment ${config.environment}`;
  const commands = {
    again: command, deploy: `rer deploy --environment ${config.environment}`,
    install: `Install it with rer deploy --environment ${config.environment}, or run ${command} from the checkout that installed it.`,
  };
  const pairing = ownerPairingVars(config);
  // The trust is one unit: an input holding all five settings may meet a version that holds none.
  const fullTrust = pairedBindings.every(name => pairing[name] !== undefined);
  const unpaired = version => !version.bindings.some(row => pairedBindings.includes(row.name));
  const wrongPairing = (version, names) => Object.assign(new Error(`Worker ${target.worker} version ${version.versionId} has different installed pairing or import settings (${names.join(", ")}). Use matching deployment settings and a version that preserves them. A version-only update and its put-back cross only a first Business trust, all five of ${pairedBindings.join(", ")}, on a version that holds none; change any other pairing or import setting with the standard rer deploy.`), { code: "wrong-installation" });
  // Check the serving version before preparation and each candidate before activation. A version
  // without trust passes under a full trust input (`initial`): the serving version an update pairs,
  // and either side of a put-back across that pairing. An updated candidate must hold the trust.
  let trustChange; // "applied" or "removed" once a candidate crosses the first trust
  const check = (version, serving, { initial = true } = {}) => {
    const expected = { DB: recorded?.id, LAMP_APP_HOST: config.appHost, LAMP_PAGE_HOST: config.pageHost };
    const found = { DB: version.bindings.find(row => row.type === "d1" && row.name === "DB")?.id, LAMP_APP_HOST: versionText(version, "LAMP_APP_HOST"), LAMP_PAGE_HOST: versionText(version, "LAMP_PAGE_HOST") };
    const wrong = Object.keys(expected).filter(name => !expected[name] || found[name] !== expected[name]);
    if (wrong.length) throw Object.assign(new Error(`Worker ${names.worker} version ${version.versionId} is not the installation these deployment settings describe (${wrong.map(name => `${name} is ${found[name] ?? "unset"}, expected ${expected[name] ?? "a recorded database"}`).join("; ")}), so nothing was changed. Use the settings and checkout this installation was deployed with.`), { code: "wrong-installation" });
    const wrongTrust = pairedBindings.filter(name => {
      const binding = version.bindings.find(row => row.name === name);
      return binding ? binding.type !== "plain_text" || typeof binding.text !== "string" || binding.text !== pairing[name] : pairing[name] !== undefined;
    });
    if (wrongTrust.length && !(initial && fullTrust && unpaired(version))) throw wrongPairing(version, wrongTrust);
    if (serving) trustChange = unpaired(version) === unpaired(serving) ? undefined : unpaired(version) ? "removed" : "applied";
    const door = version.bindings.find(row => row.name === importDoor);
    const held = door?.text;
    // This path keeps the setting. A request to close imports it cannot meet is refused; one to open them is answered below.
    if ((door && (door.type !== "plain_text" || (held !== "on" && held !== "off")))
      || (config.importDoor === "off" && (putBack ? held ?? "off" : held) !== "off")
      || (serving && held !== versionText(serving, importDoor))) throw wrongPairing(version, [importDoor]);
    return held;
  };
  const base = { api: ownership.api, target, statePath, commands, check, notice: line => console.log(line) };
  let receipt;
  if (putBack) receipt = await nativePutBack({ ...base, versionId: putBack });
  else {
    if (recorded?.status !== "created") throw new Error(`This checkout has no recorded D1 database for ${names.worker}, so there is no installation to update and nothing was changed. ${commands.install}`);
    // Read-only, before building: the serving version must be this installation's. The update repeats it under the record's lock.
    const deployment = { ...config, importDoor: check(await servedVersion(ownership.api, names.worker)) };
    const cpuLimitMs = await nativeWorkerCpuLimit(ownership.api);
    await writeGeneratedWrangler(resolve("wrangler.toml"), deployment, { ...names, databaseId: recorded.id }, { cpuLimitMs });
    const { path: builtConfig, config: built } = await buildGeneratedWorker(resolve("wrangler.toml"), deployment);
    const identity = { source: deploySource(), fingerprint: await deployFingerprint() };
    // A version upload cannot add Durable Object classes; that release needs the standard deploy.
    // Cloudflare names a script's applied migration tag only in the account's script list.
    const installedTag = (await ownership.api.request("/workers/scripts")).find(row => row.id === names.worker)?.migration_tag;
    const releaseTag = built.migrations?.at(-1)?.tag;
    if (releaseTag !== installedTag) throw new Error(`This release's Durable Object migration ${releaseTag ?? "none"} differs from the installation's ${installedTag ?? "none"}; a version upload cannot apply it, so nothing was changed. Use the standard rer deploy.`);
    receipt = await nativeVersionUpdate({
      ...base, fingerprint: identity.fingerprint, receipt: { origin: target.origin, source: { sha: identity.source } },
      check: (version, serving) => {
        if (check(version, serving, { initial: !serving }) !== deployment.importDoor) throw wrongPairing(version, [importDoor]);
      },
      prepare: async () => {
        const count = applyShippedMigrations(wrangler, "wrangler.toml");
        await applyOwnerMigrations("wrangler.toml", ["--remote"]);
        console.log(`The installation's D1 holds all ${count} core migrations of this release.`);
      },
      upload: served => uploadVersion(builtConfig, identity, wranglerOptions, served),
    });
  }
  const doorHeld = versionText(await servedVersion(ownership.api, names.worker), importDoor);
  const notice = importDoorNotice(doorHeld, config);
  if (notice) console.log(notice);
  else if (!putBack && config.importDoor === "on" && doorHeld === undefined) console.log(`RER_IMPORT_DOOR=on was not applied, because ${flag} keeps the import setting. A Lamp linked to its Business does not need it: imports are open until the owner turns them off at https://${config.appHost}/agents.`);
  const served = { source: receipt.source.sha, fingerprint: receipt.fingerprint, versionId: receipt.provider.versionId };
  await servedEverywhere(config, served);
  if (flags.get("result-file")) await writeFile(resolve(flags.get("result-file")), JSON.stringify({ deployed: true, environment: config.environment, origin: `https://${config.appHost}`, versionId: served.versionId, ...(receipt.unchanged ? { unchanged: true } : {}) }) + "\n", { mode: 0o600, flag: "wx" });
  console.log(`${receipt.unchanged ? "Already serving" : putBack ? "Put back" : "Activated"} Worker ${names.worker} version ${served.versionId} (deployment ${receipt.provider.deploymentId}). ${trustChange ? `Kept routes, custom domain, schedule, queue consumer, secrets and import setting, and ${trustChange} the Business trust.` : "Kept routes, custom domain, schedule, queue consumer, secrets, Business pairing and import setting."}`);
}
