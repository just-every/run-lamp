// How an installed Worker's app and page hosts reach it, and what a custom-domain deploy may write there.
//
// `wrangler deploy` replaces what it is given: a listed custom domain takes over the name's DNS record when nobody is
// there to ask, and a listed route or domain drops the others of its kind. Without a `routes` list it leaves all of
// them alone. So only a first install, a changed host or a newly named provider zone writes addresses. Every other
// deploy of an installed Worker leaves its routes, domains and DNS records as they are, also when the key cannot read them.
import { activeWorker } from '@runeditrun/rer/internal/modules/deploy-kit/worker.mjs';
import { heldZone } from './page-host-zone.mjs';
import { providerDetail } from './workers-dev-routes.mjs';

const hostVar = (live, name) => live.version.resources.bindings?.find(row => row.type === 'plain_text' && row.name === name)?.text;

/** Whether a Workers route pattern (`status.example.com/*`, `*.example.com/*`) covers every path of `host`. */
export function routeCovers(pattern, host) {
  const [name, ...path] = pattern.replace(/^https?:\/\//, '').split('/');
  if (path.join('/') !== '*') return false;
  return name.startsWith('*') ? host.endsWith(name.slice(1)) : name === host;
}

/** `{ kind }` of one host now: `domain`, `route` (with its pattern and zone), `none`, or `unread` with why. */
async function attachment(api, worker, host, zoneHost = host) {
  let refused;
  const read = async (path, zone = false) => {
    try { return await (zone ? api.zoneRequest(path) : api.request(path)); }
    catch (error) {
      if (!error?.status && !error?.providerTransport) throw error;
      refused ??= providerDetail(error);
      return [];
    }
  };
  const domains = await read(`/workers/domains?hostname=${host}`);
  if (domains.some(row => row?.hostname === host && row.service === worker)) return { kind: 'domain' };
  let zone;
  try { zone = await heldZone(api, zoneHost); }
  catch (error) {
    if (!error?.status && !error?.providerTransport) throw error;
    refused ??= providerDetail(error);
  }
  const routes = zone ? await read(`/zones/${zone.id}/workers/routes`, true) : [];
  const route = routes.find(row => row?.script === worker && routeCovers(row.pattern ?? '', host));
  if (route) return { kind: 'route', pattern: route.pattern, zone: zone.name };
  if (refused) return { kind: 'unread', why: refused };
  return zone ? { kind: 'none' } : { kind: 'unread', why: `this key sees no zone for ${zoneHost}` };
}

const described = (host, worker, found) => ({
  domain: `${host} is a custom domain of Worker ${worker}.`,
  route: `${host} is the Workers route ${found.pattern} on ${found.zone}.`,
  none: `${host} is neither a route nor a custom domain of Worker ${worker}. To send it to Lamp, add it to that Worker in Cloudflare under Domains & Routes.`,
  unread: `Lamp could not read what serves ${host} (${found.why}).`,
})[found.kind];

/**
 * The deployment config with what this deploy writes: `attach.app` and `attach.page` are false for an address it
 * leaves alone. `kept` is true when it writes none, and `notes` says what serves each address.
 */
export async function plannedAddresses(ownership, config) {
  const { api } = ownership, { worker } = ownership.target(false);
  const live = config.hosting === 'custom-domain' && (await ownership.read(false)).receipt ? await activeWorker(api, worker) : null;
  // Without a completed deploy the addresses may never have been attached: attach them as a first install does.
  if (!live) return { config, kept: false, notes: [] };
  const same = { app: hostVar(live, 'LAMP_APP_HOST') === config.appHost, page: hostVar(live, 'LAMP_PAGE_HOST') === config.pageHost };
  const app = same.app ? await attachment(api, worker, config.appHost) : null;
  const page = same.page ? await attachment(api, worker, config.pageHost, config.pageHostRoute?.zone) : null;
  // The two provider-zone settings ask for a route on that zone, also for a page host that keeps its name.
  const zoneAsked = page && config.pageHostRoute && !['route', 'unread'].includes(page.kind);
  const notes = [app && described(config.appHost, worker, app), page && !zoneAsked && described(config.pageHost, worker, page)].filter(Boolean);
  if (app && page && !zoneAsked) {
    return { config: { ...config, attach: { app: false, page: false } }, kept: true,
      notes: [...notes, 'This update leaves both addresses as they are: it writes no route, custom domain or DNS record.'] };
  }
  // Writing one address rewrites the list, so the other one has to be listed as it is.
  const unread = [[config.appHost, app], [config.pageHost, zoneAsked ? null : page]].find(([, found]) => found?.kind === 'unread');
  if (unread) throw new Error(`These settings change an address of Worker ${worker}, but Lamp could not read what serves ${unread[0]} (${unread[1].why}), so it cannot leave that one as it is. Nothing was changed. Use a deploy key with Zone · Workers Routes on the zone, or keep the installed LAMP_APP_HOST and LAMP_PAGE_HOST.`);
  const kept = found => found?.kind === 'route' ? { zone: found.zone, pattern: found.pattern } : undefined;
  return { kept: false, notes, config: { ...config,
    appHostRoute: kept(app),
    pageHostRoute: zoneAsked ? config.pageHostRoute : kept(page) ?? (page ? undefined : config.pageHostRoute),
    attach: { app: app?.kind !== 'none', page: zoneAsked || page?.kind !== 'none' } } };
}

/** Whether `host` answers as a Lamp now. A kept page host that did not is somebody else's to judge. */
export async function answersAsLamp(host, { fetchImpl = fetch, attempts = 3, sleep = ms => new Promise(next => setTimeout(next, ms)) } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetchImpl(`https://${host}/health`, { cache: 'no-store', signal: AbortSignal.timeout(15_000), redirect: 'error' }).catch(() => null);
    const health = await response?.json().catch(() => null);
    if (typeof health?.deployment === 'object' && health.deployment) return true;
    if (response?.ok || attempt >= attempts) return false;
    await sleep(2_000);
  }
}
