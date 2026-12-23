import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { readDeployEnvFile } from "@runeditrun/rer/internal/modules/deploy-kit/env-file.mjs";
import { withStateLock } from "@runeditrun/rer/internal/modules/deploy-kit/owner.mjs";
import { readArchive } from "./archive-validation.mjs";
import { assertMailDns } from "./mail-dns.mjs";
import { deploymentOwnership } from "./deployment-ownership.mjs";
import { nativeWorkerCpuLimit } from "./deployment-cpu-limit.mjs";
import { inZonePageRoute } from "./page-host-zone.mjs";
import { plannedAddresses } from "./installed-addresses.mjs";
import { assertWorkersDevRoutes } from "./workers-dev-routes.mjs";

import { applyOwnerMigrations } from "./owner-migrations.mjs";
import { applyFreshMigrations, applyShippedMigrations } from "./setup-migrations.mjs";
import { setupPlan } from "./setup-plan.mjs";
import { routeManagedCloudflare, wrangler } from "./checkout-wrangler.mjs";
import { deriveWorkersDevHosts, readWorkersDevSubdomain } from "./workers-dev-hosts.mjs";
import { deploymentConfig, deploymentRecordPath, parseArgs, resourceNames, pageDeploymentBindingsStatement, setupPageSettingsStatement, stageFirstRunStatement, writeDeploymentRecord, writeGeneratedWrangler } from "./ops-config.mjs";


function d1Id(record) {
  const id = record.uuid ?? record.database_id ?? record.id;
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/i.test(id)) throw new Error("Cloudflare did not return a valid D1 database ID.");
  return id;
}

async function ensureD1(ownership, resources) {
  let created = false;
  const row = await ownership.resource('d1', resources.database,
    async () => (await ownership.api.list('/d1/database')).find(row => row.name === resources.database),
    async () => {
      const database = await ownership.api.request('/d1/database', { method: 'POST', body: { name: resources.database } });
      created = true;
      return database;
    });
  return { databaseId: d1Id(row), created };
}

async function ensureBucket(ownership, resources) {
  await ownership.resource('r2', resources.bucket, async () => {
    try { return await ownership.api.request(`/r2/buckets/${resources.bucket}`); }
    catch (error) { if (error.status === 404) return null; throw error; }
  }, () => ownership.api.request('/r2/buckets', { method: 'POST', body: { name: resources.bucket } }));
}

async function ensureQueue(ownership, resources) {
  await ownership.resource('queues', resources.queue,
    async () => (await ownership.api.list('/queues')).find(row => row.queue_name === resources.queue),
    () => ownership.api.request('/queues', { method: 'POST', body: { queue_name: resources.queue } }));
}

async function checkWorkersDevSetup(api, config, names) {
  const subdomain = await readWorkersDevSubdomain(api);
  if (config.appHost !== `${names.worker}.${subdomain}.workers.dev`) {
    throw new Error(`The configured workers.dev hosts do not match this Cloudflare account. Set LAMP_APP_HOST=${names.worker}.${subdomain}.workers.dev and LAMP_PAGE_HOST=${names.publicWorker}.${subdomain}.workers.dev, or omit them to derive both.`);
  }
  await assertWorkersDevRoutes(api, [names.worker, names.publicWorker], config);
}

async function main() {
  const flags = parseArgs(process.argv.slice(2));
  if (flags.get("local")) throw new Error("scripts/setup.mjs provisions deployable Cloudflare resources; use rer dev for local development.");
  // The same private input file as rer deploy; its values override exported ones.
  if (flags.get("env-file")) Object.assign(process.env, await readDeployEnvFile(process.cwd(), flags.get("env-file")));
  // Owner migrations and a --restore-from import start Wrangler with this environment.
  routeManagedCloudflare();
  const environment = flags.get("environment") ?? "production";
  const dryRun = flags.get("dry-run");
  const derived = await deriveWorkersDevHosts(process.env, environment);
  if (!dryRun && derived.length) console.log(`Lamp derived ${derived.join(" and ")} from the Worker names and your account's workers.dev subdomain.`);
  const config = deploymentConfig(process.env, environment, { claimsOwner: false });
  const names = resourceNames(config.environment, config.resourcePrefix, config.pageWorker);
  const restoreFrom = flags.get("restore-from");
  if (restoreFrom) await readArchive(resolve(restoreFrom));
  if (dryRun) {
    if (config.hosting === "workers-dev") await checkWorkersDevSetup(deploymentOwnership(config).api, config, names);
    console.log(JSON.stringify(setupPlan(config, names), null, 2));
    return;
  }

  if (!["none", "rer"].includes(config.mailProvider)) await assertMailDns(config);
  const recordPath = deploymentRecordPath(config.environment);
  await withStateLock(recordPath, () => provision(config, names, recordPath, restoreFrom));
}

async function provision(config, names, recordPath, restoreFrom) {
  const ownership = deploymentOwnership(config);
  const api = ownership.api;
  const cpuLimitMs = await nativeWorkerCpuLimit(api);
  if (config.hosting === "workers-dev") await checkWorkersDevSetup(api, config, names);
  await ownership.checkWorkers();
  const addresses = await plannedAddresses(ownership, config);
  for (const note of addresses.notes) console.log(note);
  config = addresses.config;
  const zoneRoute = config.hosting === "custom-domain" && config.attach?.page !== false && !config.pageHostRoute ? await inZonePageRoute(api, config.pageHost) : undefined;
  if (zoneRoute) {
    console.log(`Page host ${config.pageHost} already has its own DNS record in ${zoneRoute.zone}, where Cloudflare refuses a custom domain: Lamp attaches it as the Workers route ${config.pageHost}/* on ${zoneRoute.zone}.`);
    config = { ...config, pageHostRoute: { zone: zoneRoute.zone } };
  }
  const { databaseId, created } = await ensureD1(ownership, names);
  await ensureBucket(ownership, names);
  await ensureQueue(ownership, names);
  const resources = { ...names, databaseId };
  await writeGeneratedWrangler(resolve("wrangler.toml"), config, resources, { cpuLimitMs });
  await writeDeploymentRecord(recordPath, { environment: config.environment, accountId: api.accountId, pageHost: config.pageHost, appHost: config.appHost, resources, configuredAt: new Date().toISOString() });
  if (restoreFrom) {
    const imported = spawnSync(process.execPath, ["scripts/import.mjs", "--remote", "--environment", config.environment, "--from", resolve(restoreFrom)], { stdio: "inherit" });
    if (imported.status !== 0) throw new Error("Restore did not complete. The Worker has not been deployed; preserve the archive and use a fresh environment for recovery.");
  }
  if (created && !restoreFrom) await applyFreshMigrations(api, databaseId);
  else applyShippedMigrations(wrangler, "wrangler.toml");
  await applyOwnerMigrations("wrangler.toml", ["--remote"]);
  wrangler(["d1", "execute", "DB", "--remote", "--config", "wrangler.toml", "--command", `${setupPageSettingsStatement(config)} ${stageFirstRunStatement(config.firstRun, config.firstRunExplicit || config.firstRunCompany, { preserveReview: !config.firstRunExplicit })} ${pageDeploymentBindingsStatement(config)}`]);
  if (!existsSync("wrangler.toml")) throw new Error("Setup did not generate wrangler.toml.");
  console.log(`Provisioned ${names.worker}; migrations and page settings are initialized.`);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
