import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJsonc } from '@runeditrun/rer/internal/modules/deploy-kit/jsonc.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

// Rer validates the resulting file. Refuse ambiguous inputs before parsing or
// joining their mappings could silently choose one of two declarations.
function readDeclaration(file) {
  const source = readFileSync(join(root, file), 'utf8');
  const fields = new Set();
  parseJsonc(source, path => {
    const field = JSON.stringify(path);
    if (fields.has(field)) throw Error(`${file} repeats a JSON field.`);
    fields.add(field);
  });
  const declaration = JSON.parse(source);
  const names = declaration.secrets.map(item => item.binding);
  if (new Set(names).size !== names.length) throw Error(`${file} repeats a secret binding.`);
  return declaration;
}

// The native uploader accepts absent credentials for these opt-in integrations.
const optionalNative = new Set([
  'AI_PROVIDER_API_KEY', 'RER_MAIL_RELAY_SECRET', 'AUTH_PROVIDERS', 'OIDC_TRANSACTION_SECRET',
  'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM_NUMBER', 'TWILIO_MESSAGING_SERVICE',
]);

export function hostedCheckDeclaration() {
  return process.env.MAIL_PROVIDER?.trim() === 'rer' ? 'hosted-check-managed.json' : 'hosted-check.json';
}

function customWorker(environment) {
  try {
    const { worker } = JSON.parse(readFileSync(join(root, '.rer', 'deploy', `${environment}.json`), 'utf8'));
    return typeof worker === 'string' && worker !== `lamp-${environment}`;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

export function deployDeclaration() {
  const args = process.argv.slice(2);
  if (args.includes('--demo')) return 'deploy.json';
  const check = hostedCheckDeclaration();
  if (['verify', 'size'].includes(args[0])) return check;

  const at = args.indexOf('--environment');
  const environment = at < 0 ? 'production' : args[at + 1];
  if (!/^[a-z][a-z0-9-]{0,39}$/.test(environment ?? '')) return 'deploy.json'; // rer reports the invalid target.

  const declaration = readDeclaration('deploy.json');
  const preflight = readDeclaration(check);
  // Use Lamp's complete resource contract for the native hook. Only the binding
  // names and native environment aliases cross from the mail preflight. Its
  // proof hosts, sender and verification stand-ins belong to hosted checks.
  const mappings = new Map(declaration.secrets.map(secret => [
    secret.binding, optionalNative.has(secret.binding) ? { ...secret, optional: true } : secret,
  ]));
  for (const { verifyStandIn, ...secret } of preflight.secrets) {
    if (secret.binding.startsWith('MAIL_')) mappings.set(secret.binding, { ...mappings.get(secret.binding), ...secret });
  }
  // The kit rotates only lamp-<environment>. Refuse before changing custody
  // if the existing Lamp deployment recorded a different Worker.
  const custom = customWorker(environment);
  if (custom) mappings.delete('INSTALLATION_KEY_PREVIOUS');
  declaration.secrets = [...mappings.values()];
  // rer uploads the page Worker only on the isolated route. This hook deploys its own page Worker
  // (and custom domains), and its hosts are its own settings again.
  delete declaration.publicWorker;
  declaration.publicSettings.push(...preflight.publicSettings.filter(name => !declaration.publicSettings.includes(name)));

  const mode = check === 'hosted-check-managed.json' ? 'managed' : 'direct';
  const file = join('.seed', 'deployment', `${environment}.owner-${mode}${custom ? '-custom' : ''}.json`);
  const path = join(root, file);
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(declaration, null, 2) + '\n', { mode: 0o600 });
  renameSync(temporary, path);
  return file;
}
