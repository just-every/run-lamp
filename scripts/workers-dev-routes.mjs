// Workers-dev hosting answers only the workers.dev names. A zone Workers route that sends a page host to an
// installed Lamp Worker stops serving it once that Worker answers only workers.dev, so a deploy that moves an
// installed Worker onto workers.dev must first establish that no route sends visitors to it.
//
// Only a move needs that read. A fresh install has no Worker for a route to reach, and a Worker already on these
// workers.dev hosts answers a route exactly as it will after the deploy. An account-scoped Workers key (no zone
// scope) can list zones but not read their routes, so the read is made only when a move is in question, and a
// move the key cannot clear is refused before anything changes.

const ROUTES_READ = "Zone · Workers Routes · Read";
const hostVar = (settings, name) => settings?.bindings?.find(binding => binding?.type === "plain_text" && binding.name === name)?.text;
// A token can list a zone without reading its routes; the member's own permissions bound what any of its tokens holds.
const memberReads = zone => Array.isArray(zone?.permissions) && zone.permissions.includes("#worker:read");

/** Cloudflare's call, status and own words, for a refusal or failure the operator has to act on. */
export function providerDetail(error) {
  const call = error?.providerCall?.operation ?? error?.providerRefusal?.operation;
  const said = (error?.providerRefusal?.errors ?? []).map(item => item?.message).filter(Boolean).join("; ");
  const outcome = error?.status ? `HTTP ${error.status}` : error?.providerTransport?.reason ?? error?.message ?? String(error);
  return `${call ? `${call}: ` : ""}${outcome}${said ? ` "${said}"` : ""}`;
}

function unresolved(step, error, moved) {
  return new Error(`Lamp could not ${step} (${providerDetail(error)}), so it cannot tell whether moving ${moved} to workers.dev would leave a page answering 404. Nothing was changed. Run the deploy again; if this repeats, check the Cloudflare API status and the deploy key, or deploy with the custom-domain inputs (LAMP_PAGE_HOST and LAMP_APP_HOST on your own names).`, { cause: error });
}

/** The installed Workers this deploy would move: each answers hosts other than the workers.dev hosts it is given. */
async function movedWorkers(api, workers, { appHost, pageHost }) {
  const moved = [];
  for (const name of workers) {
    let settings;
    try { settings = await api.request(`/workers/scripts/${name}/settings`); }
    catch (error) {
      if (error?.status === 404) continue;
      throw unresolved(`read the installed Worker ${name}`, error, name);
    }
    const hosts = [hostVar(settings, "LAMP_APP_HOST"), hostVar(settings, "LAMP_PAGE_HOST")];
    if (hosts[0] !== appHost || hosts[1] !== pageHost) moved.push({ name, hosts: hosts.filter(Boolean) });
  }
  return moved;
}

/**
 * Refuses LAMP_HOSTING=workers-dev before any write when it would move an installed Worker that a zone route
 * still reaches, or whose zone routes this key cannot read. Returns the Workers it cleared for the move.
 */
export async function assertWorkersDevRoutes(api, workers, hosts) {
  const moved = await movedWorkers(api, workers, hosts);
  if (!moved.length) return [];
  const names = moved.map(worker => worker.name);
  const described = moved.map(worker => worker.hosts.length ? `${worker.name} (now ${worker.hosts.join(" and ")})` : worker.name).join(" and ");
  let zones;
  try { zones = await api.zoneRequest(`/zones?account.id=${api.accountId}`); }
  catch (error) {
    if (error?.status !== 403) throw unresolved("list this account's zones", error, described);
    zones = null;
  }
  const unreadable = [];
  let refusal;
  for (const zone of zones ?? []) {
    if (zone?.account?.id !== api.accountId) continue;
    if (!memberReads(zone)) { unreadable.push(zone.name); continue; }
    let routes;
    try { routes = await api.zoneRequest(`/zones/${zone.id}/workers/routes`); }
    catch (error) {
      if (error?.status !== 403) throw unresolved(`read the Workers routes on ${zone.name}`, error, described);
      unreadable.push(zone.name);
      refusal ??= error;
      continue;
    }
    const route = routes.find(row => names.includes(row?.script));
    if (route) throw new Error(`Refusing LAMP_HOSTING=workers-dev: the zone route ${route.pattern} on ${zone.name} sends visitors to ${route.script}, which would then answer only its workers.dev name, so that page would answer 404. Deploy with the custom-domain inputs (LAMP_PAGE_HOST and LAMP_APP_HOST on your own names), or move the page off the route first (unproxy its record, then delete the route).`);
  }
  if (zones && !unreadable.length) return names;
  const where = zones ? `the Workers routes on ${unreadable.length} zone${unreadable.length === 1 ? "" : "s"} (${unreadable.slice(0, 5).join(", ")}${unreadable.length > 5 ? ", …" : ""})` : "this account's zones";
  throw new Error(`Refusing LAMP_HOSTING=workers-dev: this deploy moves the installed ${described} to workers.dev, and the deploy key cannot read ${where}${refusal ? `: Cloudflare answered ${providerDetail(refusal)}` : ""}. Lamp cannot confirm that no route still sends a page there, and such a page would answer 404 after the move. Nothing was changed. Add ${ROUTES_READ} on this account's zones to the deploy key and deploy again, or keep the current hosts with the custom-domain inputs (LAMP_PAGE_HOST and LAMP_APP_HOST on your own names).`, refusal ? { cause: refusal } : undefined);
}
