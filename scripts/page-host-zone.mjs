// How the page host attaches in custom-domain hosting, read from the deploy account.
//
// Cloudflare refuses a Workers custom domain over a name that already has its own address record
// (error 100117), with or without the record proxied. A company that moves its existing status
// name to Lamp keeps that record (a proxied CNAME, often beside CAA rows), so Lamp attaches such a
// page host as a zone Workers route `{ pattern = "<host>/*", zone_name = "<zone>" }` on the zone the
// account holds: the record and the zone's certificate serve it, and no certificate is issued.
// Every other page host keeps the custom domain, which creates its record and certificate.
// This is for an address that is being attached. An installed one stays as it is (installed-addresses.mjs).

const ADDRESS_TYPES = new Set(["CNAME", "A", "AAAA"]);
// A token can list a zone without reading its records; the read is made only where the token holds it.
const grants = (zone, permission) => Array.isArray(zone?.permissions) && zone.permissions.includes(permission);

/** The zone the deploy account holds for `host`: the longest suffix of `host` that is a zone in the account. */
export async function heldZone(api, host) {
  const labels = host.split(".");
  for (let index = 0; index < labels.length - 1; index += 1) {
    const name = labels.slice(index).join(".");
    const zones = await api.zoneRequest(`/zones?name=${name}&account.id=${api.accountId}`);
    const zone = zones.find(row => row?.name === name && row.account?.id === api.accountId);
    if (zone) return zone;
  }
  return undefined;
}

/**
 * `{ zone, proxied }` when `pageHost` is under a zone the account holds, has a CNAME, A or AAAA record
 * of its own and no Workers custom domain; undefined otherwise (the custom-domain path), and also when
 * the deploy token cannot read that zone's DNS records.
 * `proxied` is false when none of its address records is proxied: the route is then on, but visitors
 * still reach the record's origin.
 */
export async function inZonePageRoute(api, pageHost) {
  const zone = await heldZone(api, pageHost);
  if (!grants(zone, "#dns_records:read")) return undefined;
  const domains = await api.request(`/workers/domains?hostname=${pageHost}`);
  if (domains.some(row => row?.hostname === pageHost)) return undefined;
  const records = (await api.zoneRequest(`/zones/${zone.id}/dns_records?name=${pageHost}`))
    .filter(row => row?.name === pageHost && ADDRESS_TYPES.has(row.type));
  if (!records.length) return undefined;
  return { zone: zone.name, proxied: records.some(row => row.proxied === true) };
}
