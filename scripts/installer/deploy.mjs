import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { savedSecrets, savedSecretsFile } from '@runeditrun/rer/internal/cli/deploy-secrets.mjs';
import { rememberSetupAnswers, savedSetupAnswers } from '@runeditrun/rer/internal/cli/setup-answers.mjs';
import { importDoor, pairedBindings, savedPairing } from '@runeditrun/rer/internal/modules/deploy-kit/pairing-inputs.mjs';
import { accentColor, deploymentConfig } from '../ops-config.mjs';
import { claimDeploymentOwner } from './deploy-owner.mjs';
import { companyFirstRun } from './first-run.mjs';
import { pageDefaults } from './defaults.mjs';

// Lamp serves two hostnames, which are separate Workers on workers.dev.
export function lampDeploy() {
 const deploy = async ({ root, adapter, setupSeed, options, input = {}, answerInput, store, signal, operationToken }) => {
  // The setup's hosting answer selects workers-dev, where the deploy derives both hosts.
  const fields = ['SETUP_OPERATOR_EMAIL', 'OWNER_DISPLAY_NAME', ...Object.keys(pageDefaults), 'LAMP_FIRST_RUN', 'LAMP_HOSTING'];
  // rer hands this hook the `--answers` file and saves none of it, and passes no input to a version-only update or put-back.
  const given = { ...await savedSetupAnswers({ root }, { safeKeys: fields }), ...input, ...answerInput?.answers };
  const answers = Object.fromEntries(fields.filter(name => typeof given[name] === 'string').map(name => [name, given[name]]));
  const env = {
   ...(answers.SETUP_OPERATOR_EMAIL ? pageDefaults : {}), ...answers, ...process.env,
   LAMP_ACCENT_COLOR: accentColor(process.env.LAMP_ACCENT_COLOR, answers.LAMP_ACCENT_COLOR),
   RER_LOCAL_OPERATION: operationToken, RER_ROTATE_SECRETS: options.rotateSecret ?? '',
  };
  if (options.ownerName !== undefined) env.OWNER_DISPLAY_NAME = input.OWNER_DISPLAY_NAME;
  const environment = options.environment ?? 'production';
  // The native deploy hook runs outside rer's hosted-owner controller.
  const { fill, blank } = savedPairing(env, await savedSecrets(root, environment));
  if (blank.length) {
   throw Error(`${blank.join(', ')} must be unset or populated. Remove blank settings to keep the Business pairing in ${savedSecretsFile(environment)}.`);
  }
  Object.assign(env, fill);
  const privatePairing = pairedBindings.map(name => env[name]).filter(Boolean);
  if (privatePairing.length) store.addSecrets(privatePairing);
  // The dry run refuses what the real deploy would: rer's owner claim targets lamp-<environment>.
  if (env.LAMP_RESOURCE_PREFIX?.trim() && env.LAMP_RESOURCE_PREFIX.trim() !== `lamp-${environment}`)
   throw Error('LAMP_RESOURCE_PREFIX cannot be combined with the deploy owner claim; remove it and name this copy with --environment instead.');
  const company = await companyFirstRun(root, answerInput?.company);
  if (company) env.LAMP_FIRST_RUN_COMPANY = JSON.stringify(company);
  const temporary = await mkdtemp(join(tmpdir(), 'lamp-deploy-'));
  const resultFile = join(temporary, 'result.json');
  try {
   const args = ['run', 'deploy:cloudflare', '--', '--environment', environment, '--result-file', resultFile, ...(options.dryRun ? ['--dry-run'] : [])];
   if (Object.hasOwn(fill, importDoor)) args.push('--import-door-source', 'saved');
   // An existing installation changes only its serving version (scripts/deploy-version.mjs).
   const existing = options.dryRun ? [] : [
    ...(options.versionOnly ? ['--version-only'] : []),
    ...(options.putBack ? ['--put-back', options.putBack] : []),
   ];
   args.push(...existing);
   await store.run(options.dryRun ? 'Validating the Lamp deployment locally' : options.putBack ? 'Putting back the recorded Lamp version' : options.versionOnly ? 'Updating the Lamp version in place' : 'Deploying Lamp to Cloudflare', 'pnpm', args, { cwd: root, signal, env });
   if (options.dryRun) {
    store.report('deploy: dry run complete; no deployment occurred and no provider request was made.');
    return { dryRun: true, deployed: false };
   }
   const deployed = JSON.parse(await readFile(resultFile, 'utf8'));
   // Its owner is already claimed: rer reads the record back and checks the served version.
   if (existing.length) return deployed;
   // The native deploy derives blank workers.dev hosts; its result names the ones it used.
   const config = deploymentConfig({ ...env, LAMP_APP_HOST: new URL(deployed.origin).hostname, LAMP_PAGE_HOST: deployed.pageHost }, environment);
   // Rer observes the native bootstrap here and retires the temporary session.
   const owner = deployed.owner === 'kept' ? 'kept' : await claimDeploymentOwner(deployed.origin, config, deployed.firstRunReview, signal);
   // A later deploy from this checkout, with only its env file, needs the same answers.
   if (answerInput) await rememberSetupAnswers({ root, adapter, setupSeed }, { ...await savedSetupAnswers({ root }, setupSeed.model), ...answers });
   return { ...deployed, owner };
  } finally {
   await rm(temporary, { recursive: true, force: true });
  }
 };
 return Object.assign(deploy, { acceptsDeployAnswers: true, acceptsVersionOnly: true, acceptsPutBackVersion: true });
}
