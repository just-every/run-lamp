import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { deploymentConfig, firstRunReviewQuery, mailEnvironmentNames, parseArgs, resourceNames, writeGeneratedWrangler } from "./ops-config.mjs";
import { checkInheritedInputs, ignoredOidcSecretNotice, keptSecrets, replacedSecrets, withDeploymentSecrets } from "./deployment-secrets.mjs";
import { withImportDoor, withPageCheckBinding, withPublicWorkerConfig } from "./native-public-worker.mjs";
import { readOperations } from "./operations.mjs";
import { dryRunInputFailure, realDeployInputFailure, realDeployNotice } from "./deploy-preflight.mjs";
import { buildGeneratedWorker, run } from "./deploy-build.mjs";
import { deployFingerprint, deploySource, identityVars, reportsIdentity } from "./deployment-identity.mjs";
import { predecessor } from './workers-dev-inheritance.mjs';
import { uploadWorkersDev } from './workers-dev-upload.mjs';
import { deploymentOwnership } from './deployment-ownership.mjs';
import { configuredWorkerCpuLimit } from './deployment-cpu-limit.mjs';
import { wranglerDatabase } from './signin-link/database.mjs';
import { routeManagedCloudflare } from './checkout-wrangler.mjs';
import { readFirstRunState } from './installer/first-run-publication.mjs';
import { claimDeploymentOwner } from './installer/deploy-owner.mjs';
import { awaitPageHostSnapshot } from './page-host-readiness.mjs';
import { inZonePageRoute } from './page-host-zone.mjs';
import { answersAsLamp, plannedAddresses } from './installed-addresses.mjs';
import { pairedBindings } from '@runeditrun/rer/internal/modules/deploy-kit/pairing-inputs.mjs';
import { importDoorNotice, ownerPairingVars } from './owner-claim-config.mjs';
import { deriveWorkersDevHosts, derivedHostsNotice, inPlaceFailure, requiredHostInputs, withDryRunHosts } from './workers-dev-hosts.mjs';
import { readArchive } from './archive-validation.mjs';
import { setupPlan } from './setup-plan.mjs';

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  // Setup, the build check, the Worker uploads, version-only and put-back, and the first-run read all start Wrangler.
  routeManagedCloudflare();
  const environment = flags.get("environment") ?? "production";
  const inPlace = inPlaceFailure(process.env, flags, environment);
  if (inPlace) throw new Error(inPlace);
  const { descriptor } = await readOperations(process.cwd());
  // Custom domains need both hosts; in workers-dev mode a blank host is derived below.
  descriptor.requiredEnvironment = [...new Set([...descriptor.requiredEnvironment, ...requiredHostInputs(process.env), ...mailEnvironmentNames(process.env)])];
  const dryRunFailure = flags.get("dry-run") ? dryRunInputFailure(descriptor, process.env) : null;
  if (dryRunFailure) {
    console.error(dryRunFailure);
    process.exitCode = 1;
    return;
  }
  const realDeployFailure = flags.get("dry-run") ? null : realDeployInputFailure(descriptor, process.env);
  if (realDeployFailure) {
    console.error(realDeployFailure);
    process.exitCode = 1;
    return;
  }
  if (flags.get("dry-run")) {
    const notice = derivedHostsNotice(process.env, environment);
    if (notice) console.log(notice);
    withDryRunHosts(process.env, environment);
  } else {
    const derived = await deriveWorkersDevHosts(process.env, environment);
    if (derived.length) console.log(`Lamp derived ${derived.join(" and ")} from the Worker names and your account's workers.dev subdomain.`);
  }
  const config = deploymentConfig(process.env, environment);
  const pairing = ownerPairingVars(config);
  // Wrangler displays text variables, including truncated values that evade full-value redaction.
  const wranglerOptions = pairedBindings.some(name => Object.hasOwn(pairing, name))
    ? { env: { ...process.env, WRANGLER_LOG: 'warn', WRANGLER_WRITE_LOGS: 'false' } } : {};
  if (config.ignoredSettings.length) console.log(`Lamp ignored the setting ${config.ignoredSettings.join(", ")} and does not deploy it, because only MAIL_RECIPIENTS=subscribers uses it.`);
  // An existing installation changes only its serving version (deploy-version.mjs).
  // Loaded only for those flags: they need the rer release that adds Base's native-version steps.
  if (!flags.get("dry-run") && (flags.get("version-only") || flags.get("put-back"))) return (await import("./deploy-version.mjs")).versionOnlyDeploy(flags, config, wranglerOptions);
  const names = resourceNames(config.environment, config.resourcePrefix, config.pageWorker);
  const restoreArgs = flags.get("restore-from") ? ["--restore-from", flags.get("restore-from")] : [];
  if (flags.get("dry-run")) {
    if (restoreArgs.length) await readArchive(resolve(flags.get("restore-from")));
    console.log(JSON.stringify(setupPlan(config, names), null, 2));
    const dryRunConfig = resolve("wrangler.dry-run.toml");
    const cpuLimitMs = await configuredWorkerCpuLimit();
    await writeGeneratedWrangler(dryRunConfig, config, { ...names, databaseId: "00000000-0000-0000-0000-000000000000" }, { cpuLimitMs });
    try {
      const { path: builtConfig, config: builtWorker } = await buildGeneratedWorker(dryRunConfig, config);
      if (builtWorker.limits?.cpu_ms !== cpuLimitMs) throw new Error('The compiled Worker configuration did not retain the configured CPU limit.');
      const identity = identityVars({ source: deploySource(), fingerprint: await deployFingerprint() });
      const validate = path => run("pnpm", ["exec", "wrangler", "deploy", "--dry-run", "--config", path, ...identity], wranglerOptions);
      if (config.hosting === "workers-dev") {
        await withPageCheckBinding(builtConfig, names, validate);
        await withPublicWorkerConfig(builtConfig, names, validate);
      } else validate(builtConfig);
      for (const name of Object.keys(pairing)) console.log(`  ${name} = [set] (Worker variable)`);
    } finally {
      await rm(dryRunConfig, { force: true });
    }
    console.log("Dry run compiled the generated Start Worker configuration and dist/client assets. No Cloudflare resource or deployment was changed.");
    console.log(`Dry run checked the Workers Paid CPU limit (${cpuLimitMs} ms). Cloudflare's account plan is checked during deployment.`);
    const notice = realDeployNotice(process.env);
    if (notice) console.log(notice);
    return;
  }
  const ownership = deploymentOwnership(config);
  const replace = replacedSecrets();
  const workersDev = config.hosting === "workers-dev";
  const app = workersDev && await predecessor(ownership, false);
  const priorPage = workersDev && await predecessor(ownership, true);
  if (priorPage && (!app || app.provider.versionId === priorPage.provider.versionId)) {
    throw new Error("Lamp needs separate app and page Worker identities. Preserve both deployment records.");
  }
  for (const prior of [app, priorPage]) {
    if (prior) checkInheritedInputs(config, prior, replace);
  }
  // An update leaves the installed addresses alone, so a page host that is not Lamp's before it is not checked after it.
  const { kept: keptAddresses } = await plannedAddresses(ownership, config);
  const servedPage = !keptAddresses || Boolean(config.pageHostRoute) || await answersAsLamp(config.pageHost);
  run("pnpm", ["run", "setup:cloudflare", "--", "--environment", config.environment, ...restoreArgs]);
  if (!existsSync("wrangler.toml")) throw new Error("pnpm setup must generate wrangler.toml before deployment.");
  const { path: builtConfig } = await buildGeneratedWorker(resolve("wrangler.toml"), config);
  const identity = { source: deploySource(), fingerprint: await deployFingerprint() };
  const preserveDoor = config.importDoor === undefined || flags.get('import-door-source') === 'saved';
  const updates = [];
  // An "off" this run did not ask for closes imports for a linked owner: say who opens them, and where.
  const sayDoor = door => {
    const notice = config.importDoor === 'off' && !preserveDoor ? null : importDoorNotice(door, config);
    if (notice) console.log(notice);
  };
  if (workersDev) {
    const upload = async (isPage, path, prior) => {
      const worker = ownership.target(isPage).worker;
      const receipt = await ownership.upload(isPage, identity, door => {
        if (!isPage) sayDoor(door);
        return uploadWorkersDev({ path, worker, prior, replace, config, door, identity, options: wranglerOptions });
      }, { requestedDoor: config.importDoor, preserveDoor, prior });
      if (receipt.settingsInheritance) {
        updates.push({ worker, ...receipt.settingsInheritance });
        console.log(`Worker ${worker} inherited its existing secrets from version ${receipt.settingsInheritance.from}. Supplied secret values were not applied.`);
      }
    };
    // Create the unbound app first when the page does not exist. Its second
    // upload inherits from that new app, never from the page or the old app.
    const deployApp = prior => withPageCheckBinding(builtConfig, names, path => upload(false, path, prior));
    if (priorPage) await deployApp(app);
    else await upload(false, builtConfig, app);
    await withPublicWorkerConfig(builtConfig, names, path => upload(true, path, priorPage));
    if (!priorPage) await deployApp(await predecessor(ownership, false));
  } else {
    const kept = keptSecrets(await ownership.heldSecrets(false), replace);
    if (kept.length) console.log(`Kept ${kept.join(", ")} on ${names.worker}, so existing subscriber links, operator sessions and sign-ins in progress keep working.`);
    const ignored = ignoredOidcSecretNotice(config, kept);
    if (ignored) console.log(ignored);
    await withDeploymentSecrets(config, kept, file => ownership.upload(false, identity, door => {
      sayDoor(door);
      const deploy = path => run("pnpm", ["exec", "wrangler", "deploy", "--config", path, "--secrets-file", file, ...identityVars(identity)], wranglerOptions);
      return door === config.importDoor ? deploy(builtConfig) : withImportDoor(builtConfig, door, deploy);
    }, { requestedDoor: config.importDoor, preserveDoor }));
  }
  // A new workers.dev Worker can answer 404 for a few seconds after its first upload.
  let response, health;
  for (const healthDeadline = Date.now() + 90_000; ; await new Promise((resolve) => setTimeout(resolve, 3_000))) {
    response = await fetch(`https://${config.appHost}/health`, { cache: "no-store", signal: AbortSignal.timeout(15_000), redirect: "error" }).catch(() => null);
    health = await response?.json().catch(() => null);
    if ((response?.status === 200 && health?.status === "ok" && reportsIdentity(health, identity)) || Date.now() > healthDeadline) break;
  }
  if (response?.status !== 200 || health?.status !== "ok") throw new Error(`Deployment smoke check failed for https://${config.appHost}/health (HTTP ${response?.status ?? "unreachable"} after 90 seconds).`);
  if (!reportsIdentity(health, identity)) throw new Error(`https://${config.appHost}/health does not name this deployment (source ${identity.source}); another version may be serving.`);
  // Existing installations and restored archives prime the replica from R2;
  // legacy snapshots without a bundle are rebuilt by the minute scheduler.
  // Identity is claimed through Base after its secret bindings are deployed.
  // Existing stores reject bootstrap without changing their owner or settings.
  // The CLI hook claims in its own process so rer observes and links that
  // exchange. Standalone deploy:cloudflare still completes its own bootstrap.
  const [choice] = await wranglerDatabase({ remote: true, config: "wrangler.toml" })(firstRunReviewQuery);
  if (choice?.review !== 0 && choice?.review !== 1) throw new Error("Could not read the installation's first-run choice.");
  const firstRunReview = choice.review === 1;
  // An existing recorded owner needs no new setup token. The bootstrap
  // endpoint requires that token even to answer "already initialized".
  if (app?.claimed) {
    if (!firstRunReview && await readFirstRunState(`https://${config.appHost}`) !== 'claimed') {
      throw new Error('The existing Lamp first run is incomplete. Preserve the deployment and its records.');
    }
  } else if (!flags.get("result-file")) {
    await claimDeploymentOwner(`https://${config.appHost}`, config, firstRunReview);
  }
  // An in-zone page host on a zone route whose record is still DNS-only reaches the record's origin, not Lamp.
  const zoneRoute = config.hosting === "custom-domain" && !config.pageHostRoute && !keptAddresses ? await inZonePageRoute(ownership.api, config.pageHost) : undefined;
  const page = zoneRoute?.proxied === false ? { state: "not-proxied" } : !servedPage ? { state: "elsewhere" } : await awaitPageHostSnapshot(config.pageHost, { target: config.pageHostRoute?.target });
  if (page.state === "not-proxied") console.log(`Page host ${config.pageHost} is the Workers route ${config.pageHost}/* on ${zoneRoute.zone}, but its DNS record is not proxied: skipped.`);
  if (flags.get("result-file")) {
    const result = { deployed: true, environment, firstRunReview, origin: `https://${config.appHost}`, pageHost: config.pageHost };
    if (workersDev) result.workerUploads = updates;
    if (app?.claimed) result.owner = "kept";
    await writeFile(resolve(flags.get("result-file")), JSON.stringify(result) + "\n", { mode: 0o600, flag: "wx" });
  }
  console.log(`Deployment smoke check passed for ${config.appHost}.`);
  const closing = {
    elsewhere: `Sign in at https://${config.appHost} (page host ${config.pageHost} did not answer as Lamp before this update; it was left as it is and not checked).`,
    detached: `Sign in at https://${config.appHost} (page host ${config.pageHost} is detached).`,
    "not-pointed": `Sign in at https://${config.appHost} (page host ${config.pageHost} does not point at ${config.pageHostRoute?.target} yet).`,
    "not-proxied": `Sign in at https://${config.appHost} (page host ${config.pageHost} reaches Lamp once its DNS record in ${zoneRoute?.zone} is proxied).`,
  }[page.state] ?? `Your public status page: https://${config.pageHost} · sign in at https://${config.appHost}`;
  console.log(closing);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
