import { cloudflare } from '@runeditrun/rer/internal/modules/deploy-kit/provider.mjs';
import { resourceNames } from './ops-config.mjs';
import { providerDetail } from './workers-dev-routes.mjs';

// In workers-dev mode each address is its Worker's name under the account's
// workers.dev subdomain, so the deploy works both out from the key it holds.
// An explicit LAMP_APP_HOST or LAMP_PAGE_HOST always wins.
const hostInputs = ['LAMP_APP_HOST', 'LAMP_PAGE_HOST'];
const blank = (env, name) => typeof env[name] !== 'string' || !env[name].trim();
const option = value => value?.trim() || undefined;

// A dry run makes no provider request. A linked Lamp's pairing already names its app address, so the dry run reads the
// subdomain there; without one it compiles against a placeholder. The compiled configuration is discarded.
const placeholder = 'subdomain';
function dryRunSubdomain(env, environment) {
  const { worker } = resourceNames(environment, option(env.LAMP_RESOURCE_PREFIX), option(env.LAMP_PAGE_WORKER));
  const [prefix, suffix] = [`https://${worker}.`, '.workers.dev'], origin = env.RER_OWNER_CLAIM_APP_ORIGIN?.trim() ?? '';
  const subdomain = origin.startsWith(prefix) && origin.endsWith(suffix) ? origin.slice(prefix.length, -suffix.length) : '';
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain) ? subdomain : placeholder;
}

/** `--version-only` and `--put-back` change one Worker, and a workers.dev installation has two. A dry run refuses it like the deploy. */
export function inPlaceFailure(env, flags, environment) {
  const flag = ['version-only', 'put-back'].find(name => flags.get(name));
  if (!flag || env.LAMP_HOSTING?.trim() !== 'workers-dev') return null;
  return `--${flag} is for a Lamp on your own domain. On workers.dev, run rer deploy --environment ${environment} --env-file <your input file> without it. To go back there, run the same command from the earlier release's source. Nothing was changed.`;
}

/** The host inputs this deploy derives itself: the blank ones, in workers-dev mode only. */
export function derivedHostInputs(env) {
  return env.LAMP_HOSTING?.trim() === 'workers-dev' ? hostInputs.filter(name => blank(env, name)) : [];
}

function workersDevHosts(env, environment, subdomain) {
  const names = resourceNames(environment, option(env.LAMP_RESOURCE_PREFIX), option(env.LAMP_PAGE_WORKER));
  return { LAMP_APP_HOST: `${names.worker}.${subdomain}.workers.dev`, LAMP_PAGE_HOST: `${names.publicWorker}.${subdomain}.workers.dev` };
}

/** The host inputs a deploy needs from its operator: none in workers-dev mode, both with custom domains. */
export function requiredHostInputs(env) {
  return env.LAMP_HOSTING?.trim() === 'workers-dev' ? [] : hostInputs;
}

/** What a dry run says in place of refusing: which hosts the real deploy derives, and from what. */
export function derivedHostsNotice(env, environment) {
  const derived = derivedHostInputs(env);
  if (!derived.length) return null;
  const subdomain = dryRunSubdomain(env, environment), known = subdomain !== placeholder;
  const hosts = workersDevHosts(env, environment, known ? subdomain : '<subdomain>');
  return [
    `${derived.join(' and ')} will be derived by the real deploy from your Cloudflare account's workers.dev subdomain:`,
    ...derived.map(name => `  ${name}=${hosts[name]}`),
    known ? `This dry run makes no Cloudflare request. It took ${subdomain} from RER_OWNER_CLAIM_APP_ORIGIN.`
      : `This dry run makes no Cloudflare request, so it compiles with ${placeholder} in place of <subdomain>.`,
  ].join('\n');
}

/** Fills each derived host with its placeholder-subdomain form, for a local build or input check. */
export function withDryRunHosts(env, environment) {
  const hosts = workersDevHosts(env, environment, dryRunSubdomain(env, environment));
  for (const name of derivedHostInputs(env)) env[name] = hosts[name];
}

export async function readWorkersDevSubdomain(api) {
  const registered = await api.request('/workers/subdomain').catch(error => {
    if (error?.status === 404) return null;
    throw new Error(`Lamp could not read this Cloudflare account's workers.dev subdomain (${providerDetail(error)}). Check the Cloudflare account ID and deploy key, then try again.`, { cause: error });
  });
  const subdomain = registered?.subdomain;
  if (typeof subdomain !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain)) {
    throw new Error("This Cloudflare account has no workers.dev subdomain yet. In the Cloudflare dashboard open Workers & Pages and choose one, then try again. See docs/deploy.md, step 3.");
  }
  return subdomain;
}

/** Reads the account's workers.dev subdomain and sets each blank host input. Returns the derived NAME=value lines. */
export async function deriveWorkersDevHosts(env, environment) {
  const derived = derivedHostInputs(env);
  if (!derived.length) return [];
  const api = cloudflare({ accountId: env.CLOUDFLARE_ACCOUNT_ID, token: env.CLOUDFLARE_API_TOKEN });
  const subdomain = await readWorkersDevSubdomain(api);
  const hosts = workersDevHosts(env, environment, subdomain);
  for (const name of derived) env[name] = hosts[name];
  return derived.map(name => `${name}=${hosts[name]}`);
}
