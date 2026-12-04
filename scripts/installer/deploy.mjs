import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hookState } from '@runeditrun/rer/internal/cli/deploy-hook-record.mjs';
import { accentColor, deploymentConfig } from '../ops-config.mjs';
import { claimDeploymentOwner } from './deploy-owner.mjs';
import { companyFirstRun, savedCompany } from './first-run.mjs';
import { deploymentPostalAddress, installedPostalAddress } from './postal-address.mjs';
import { pageDefaults } from './defaults.mjs';

// Lamp serves two hostnames, which are separate Workers on workers.dev.
export function lampDeploy() {
 // rer checks local inputs under its checkout lock, before isolating the build.
 // Keep only the legacy postal scalar for this checkout's custom deploy hook.
 let priorSetup;
 const deployPolicy = async ({ root, options }) => {
  priorSetup = undefined;
  if (options.remove || options.setSecret || options.unsetSecret || options.reopenInstallationKey) return;
  // Pinned rer routes installation-key rotation and rotations with a returned
  // kit-state pointer to its owner controller. Private key custody alone does
  // not establish that pointer: the custom upload still needs its postal input.
  if (options.rotateSecret && (options.rotateSecret.split(',').includes('INSTALLATION_KEY')
    || await hookState(root, options.environment ?? 'production'))) return;
  priorSetup = { root, postal: await installedPostalAddress(root) };
 };
 const deploy = async ({ root, options, input = {}, answerInput, store, signal, operationToken }) => {
  const fields = ['SETUP_OPERATOR_EMAIL', 'OWNER_DISPLAY_NAME', ...Object.keys(pageDefaults), 'LAMP_FIRST_RUN', 'MAIL_RECIPIENTS', 'MAIL_SUBSCRIBE_SITE_KEY'];
  const accepted = { ...input, ...answerInput?.answers };
  const answers = Object.fromEntries(fields.filter(name => typeof accepted[name] === 'string').map(name => [name, accepted[name]]));
  const env = {
   ...(answers.SETUP_OPERATOR_EMAIL ? pageDefaults : {}), ...answers, ...process.env,
   LAMP_ACCENT_COLOR: accentColor(process.env.LAMP_ACCENT_COLOR, answerInput?.answers.LAMP_ACCENT_COLOR ?? answers.LAMP_ACCENT_COLOR),
   RER_LOCAL_OPERATION: operationToken, RER_ROTATE_SECRETS: options.rotateSecret ?? '',
  };
  if (options.ownerName !== undefined) env.OWNER_DISPLAY_NAME = input.OWNER_DISPLAY_NAME;
  const environment = options.environment ?? 'production';
  if (!options.dryRun && env.LAMP_RESOURCE_PREFIX?.trim() && env.LAMP_RESOURCE_PREFIX.trim() !== `lamp-${environment}`)
   throw Error('LAMP_RESOURCE_PREFIX cannot be combined with the deploy owner claim; remove it and name this copy with --environment instead.');
  const companyAnswers = answerInput?.company ?? await savedCompany(root);
  const postalAddress = await deploymentPostalAddress(root, env.MAIL_PHYSICAL_ADDRESS, answerInput?.postalAddress, companyAnswers?.address, priorSetup?.root === root ? priorSetup.postal : undefined);
  priorSetup = undefined;
  if (postalAddress) {
   store.addSecrets?.([postalAddress]);
   env.MAIL_PHYSICAL_ADDRESS = postalAddress;
  }
  const company = companyAnswers && await companyFirstRun(root, companyAnswers);
  if (company) env.LAMP_FIRST_RUN_COMPANY = JSON.stringify(company);
  const temporary = await mkdtemp(join(tmpdir(), 'lamp-deploy-'));
  const resultFile = join(temporary, 'result.json');
  try {
   const args = ['run', 'deploy:cloudflare', '--', '--environment', environment, '--result-file', resultFile, ...(options.dryRun ? ['--dry-run'] : [])];
   await store.run(options.dryRun ? 'Validating the Lamp deployment locally' : 'Deploying Lamp to Cloudflare', 'pnpm', args, { cwd: root, signal, env });
   if (options.dryRun) {
    store.report('deploy: dry run complete; no deployment occurred and no provider request was made.');
    return { dryRun: true, deployed: false };
   }
   const deployed = JSON.parse(await readFile(resultFile, 'utf8'));
   const config = deploymentConfig(env, environment);
   // Rer observes the native bootstrap here and retires the temporary session.
   const owner = await claimDeploymentOwner(deployed.origin, config, deployed.firstRunReview, signal);
   return { ...deployed, owner };
  } finally {
   await rm(temporary, { recursive: true, force: true });
  }
 };
 return Object.assign(deploy, { acceptsDeployAnswers: true, deployPolicy });
}
