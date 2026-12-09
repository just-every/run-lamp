import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { deploymentConfig, firstRunReviewQuery, mailEnvironmentNames, parseArgs, resourceNames, writeGeneratedWrangler } from "./ops-config.mjs";
import { ignoredOidcSecretNotice, keptSecrets, replacedSecrets, withDeploymentSecrets } from "./deployment-secrets.mjs";
import { withPageCheckBinding, withPublicWorkerConfig } from "./native-public-worker.mjs";
import { readOperations } from "./operations.mjs";
import { dryRunInputFailure, realDeployInputFailure, realDeployNotice } from "./deploy-preflight.mjs";
import { buildGeneratedWorker, run } from "./deploy-build.mjs";
import { deployFingerprint, deploySource, identityVars, reportsIdentity } from "./deployment-identity.mjs";
import { deploymentOwnership } from './deployment-ownership.mjs';
import { configuredWorkerCpuLimit } from './deployment-cpu-limit.mjs';
import { wranglerDatabase } from './signin-link/database.mjs';
import { routeManagedCloudflare } from './checkout-wrangler.mjs';
import { claimDeploymentOwner } from './installer/deploy-owner.mjs';
import { awaitPageHostSnapshot } from './page-host-readiness.mjs';
import { inZonePageRoute } from './page-host-zone.mjs';
import { importDoor, pairedBindings } from '@runeditrun/rer/internal/modules/deploy-kit/pairing-inputs.mjs';
import { ownerPairingVars } from './owner-claim-config.mjs';
import { deriveWorkersDevHosts, derivedHostsNotice, requiredHostInputs, withDryRunHosts } from './workers-dev-hosts.mjs';
import { readArchive } from './archive-validation.mjs';
import { setupPlan } from './setup-plan.mjs';

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  // Setup, the build check, the Worker uploads, version-only and put-back, and the first-run read all start Wrangler.
  routeManagedCloudflare();
  const environment = flags.get("environment") ?? "production";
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
  run("pnpm", ["run", "setup:cloudflare", "--", "--environment", config.environment, ...restoreArgs]);
  if (!existsSync("wrangler.toml")) throw new Error("pnpm setup must generate wrangler.toml before deployment.");
  const { path: builtConfig } = await buildGeneratedWorker(resolve("wrangler.toml"), config);
  const identity = { source: deploySource(), fingerprint: await deployFingerprint() };
  const ownership = deploymentOwnership(config);
  const replace = replacedSecrets();
  const preserveDoor = config.importDoor === undefined || flags.get('import-door-source') === 'saved';
  // Each Worker keeps the signing secrets it already holds (deployment-secrets.mjs).
  const upload = async (page, deploy) => {
    const kept = keptSecrets(await ownership.heldSecrets(page), replace);
    if (kept.length) console.log(`Kept ${kept.join(", ")} on ${page ? names.publicWorker : names.worker}, so existing subscriber links, operator sessions and sign-ins in progress keep working.`);
    const ignored = ignoredOidcSecretNotice(config, kept);
    if (ignored) console.log(ignored);
    await withDeploymentSecrets(config, kept, file => ownership.upload(page, identity, door => deploy(file, door), { requestedDoor: config.importDoor, preserveDoor }));
  };
  const deployWorker = (page, path) => upload(page, (file, door) => {
    const doorOverride = door === config.importDoor ? [] : ['--var', `${importDoor}:${door}`];
    run("pnpm", ["exec", "wrangler", "deploy", "--config", path, "--secrets-file", file, ...doorOverride, ...identityVars(identity)], wranglerOptions);
  });
  if (config.hosting === "workers-dev") {
    // The page needs the app's Durable Objects, and the app can only bind an
    // existing page Worker. A fresh install first creates the unbound app.
    const pageExists = (await ownership.read(true)).owned.worker?.status === 'created';
    const deployApp = () => withPageCheckBinding(builtConfig, names, path => deployWorker(false, path));
    if (pageExists) await deployApp();
    else await deployWorker(false, builtConfig);
    await withPublicWorkerConfig(builtConfig, names, path => deployWorker(true, path));
    if (!pageExists) await deployApp();
  } else await deployWorker(false, builtConfig);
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
  if (!flags.get("result-file")) {
    await claimDeploymentOwner(`https://${config.appHost}`, config, firstRunReview);
  }
  // An in-zone page host on a zone route whose record is still DNS-only reaches the record's origin, not Lamp.
  const zoneRoute = config.hosting === "custom-domain" && !config.pageHostRoute ? await inZonePageRoute(ownership.api, config.pageHost) : undefined;
  const page = zoneRoute?.proxied === false ? { state: "not-proxied" } : await awaitPageHostSnapshot(config.pageHost, { target: config.pageHostRoute?.target });
  if (page.state === "not-proxied") console.log(`Page host ${config.pageHost} is the Workers route ${config.pageHost}/* on ${zoneRoute.zone}, but its DNS record is not proxied: skipped.`);
  if (flags.get("result-file")) await writeFile(resolve(flags.get("result-file")), JSON.stringify({ deployed: true, environment, firstRunReview, origin: `https://${config.appHost}`, pageHost: config.pageHost }) + '\n', { mode: 0o600, flag: 'wx' });
  console.log(`Deployment smoke check passed for ${config.appHost}.`);
  const closing = {
    detached: `Sign in at https://${config.appHost} (page host ${config.pageHost} is detached).`,
    "not-pointed": `Sign in at https://${config.appHost} (page host ${config.pageHost} does not point at ${config.pageHostRoute?.target} yet).`,
    "not-proxied": `Sign in at https://${config.appHost} (page host ${config.pageHost} reaches Lamp once its DNS record in ${zoneRoute?.zone} is proxied).`,
  }[page.state] ?? `Your public status page: https://${config.pageHost} · sign in at https://${config.appHost}`;
  console.log(closing);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
