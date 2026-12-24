# Hostnames and your own domain

Lamp serves the public status page and operator app on two different hostnames.
The app host contains the landing page, sign-in and operator workspace; the
page host serves the public page and its feed and widget.

## Use a custom domain

The zones for both hostnames must be active in the Cloudflare account used for
setup. You can use one zone or separate zones. If another provider currently
hosts DNS, review and import its existing records into Cloudflare, then point
the registrar's nameservers to the nameservers assigned by Cloudflare and wait
for the zone to become active. The registrar can remain elsewhere; DNS authority
must be Cloudflare.

Set `LAMP_PAGE_HOST` and `LAMP_APP_HOST` in the private deployment inputs, using
distinct names, then follow [Deploy Lamp](deploy.md). Cloudflare provisions the
Worker custom domains and TLS certificates. After deployment, open the public
page and check `/health` on the app host.

When you give the page another name later, mail that Lamp sent before still names the
former one. As long as the former name leads to this Lamp, the unsubscribe link in that
mail works there; everything else on it answers **Not found**. Keep the former name on
Lamp while people may still use old mail. Once it has gone, remove whoever writes to
you about it under **Subscribers** yourself.

Later deploys leave both addresses as they are. See [Update an existing installation in
place](deployment-reference.md#update-an-existing-installation-in-place).

### A page host that already has its own DNS record

Cloudflare does not put a custom domain on a name that already has its own CNAME, A or AAAA record
(error 100117) unless it may replace that record. That is the usual case when you move an existing status address, such as
`status.example.com` with a CNAME to your previous provider and CAA records beside it, to Lamp. Lamp reads
this from your account when it attaches the page host, at the first deploy or when you change the host: when it is in a zone the account holds, has its own address record and is
not already a Workers custom domain, `rer deploy` attaches it as the Workers route `status.example.com/*` on
that zone instead. The record, its CAA rows and the zone's existing certificate serve the page; no certificate
is issued and no record is changed. There is no setting for this.

- Visitors reach Lamp once the record is **proxied** (orange cloud). While it is DNS-only, the deploy still
  completes, logs `its DNS record is not proxied: skipped` and skips the page check; proxy the record to move
  visitors, and unproxy it to move them back.
- To attach it, the deploy token needs DNS read and Workers Routes edit on that zone. Without DNS read, Lamp asks
  for a custom domain, which can replace the address record of that name. Give the token DNS read before you
  attach an address that is in use. An update of an installed Lamp needs neither.
- A page host with no record of its own still gets a custom domain, which creates its record and certificate.
- While such a route sends the page host to Lamp's Worker, a deploy with `LAMP_HOSTING=workers-dev` is refused:
  that Worker would then answer only its workers.dev name, and the page would answer 404. Unproxy the record
  and delete the route first. Lamp reads the zones' Workers routes only when the deploy moves an installed Worker
  onto workers.dev, and then needs Zone **Workers Routes: Read** on the account's zones; a key without it is
  refused before anything changes. A fresh workers.dev install, or one already on its workers.dev hosts, needs no
  zone permission.

For `workers.dev` hostnames, see the [deployment
reference's hostname lookup and examples](deployment-reference.md#find-your-workersdev-hostnames).
Both hostname inputs are still required and must match the Worker names under
the registered account subdomain. You do not need custom DNS for this mode.

## A page host whose DNS is in another Cloudflare account or elsewhere

Use this when the public page must stay on a name whose DNS zone you cannot move, such as
`status.example.org` in a zone another Cloudflare account (or another DNS provider) controls. The page host
is served through [Cloudflare for SaaS](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/):
a **provider zone** in the Cloudflare account Lamp deploys to (here `lamp-provider.test`) accepts the page host as
a custom hostname, and Lamp attaches the page host to the Worker as a Worker route on that zone instead of a
custom domain. Cloudflare does not allow a custom domain on a zone you do not own, which is why the default
setup stops with "Could not find zone" for such a name. The app host stays a custom domain in the deploy account.

1. **Enable Cloudflare for SaaS** on the provider zone: the zone's **SSL/TLS** → **Custom Hostnames** → **Enable**.
   Cloudflare may ask for billing details.
2. **Add two proxied records** on the provider zone. The first is the fallback origin, for example
   `fallback.lamp-provider.test` as `AAAA 100::`, which you designate as the zone's **fallback origin** (Custom
   Hostnames, Fallback Origin); wait until it reports active. The second is the target the page host's owner
   points at, for example `domains.lamp-provider.test` as a `CNAME` to `fallback.lamp-provider.test`.
   `LAMP_PAGE_HOST_TARGET` names the second.
3. **Add the page host as a custom hostname** (`status.example.org`) with TXT certificate validation. The page
   host's owner adds the `_acme-challenge` TXT records Cloudflare returns, and the ownership TXT record if
   Cloudflare offers one, then waits until the hostname reports `ssl.status: active`. Adding the records changes
   nothing visitors see.
4. **Point the page host at the target** with a **DNS-only CNAME that is not flattened**: `status.example.org`
   CNAME `domains.lamp-provider.test`, grey cloud. Cloudflare's CNAME flattening returns addresses instead of the
   CNAME, and custom-hostname validation looks for a CNAME to the provider zone ("Custom hostname does not CNAME
   to this zone"). If the page host's zone flattens all CNAMEs, validation may not complete. To go back, point the
   record at its previous service.
5. **Expect a short gap for a hostname whose zone is already on Cloudflare.** Cloudflare cannot pre-validate such a
   hostname, so it validates only after the CNAME in step 4 exists. Until the hostname is active, send no-change
   `PATCH` requests to the custom hostname (the same `ssl` settings, every few seconds) to prompt validation. The
   page is not served until it is active.
6. **Check CAA.** The CAA records that apply to the page host must allow the authority Cloudflare picks: Let's
   Encrypt (`letsencrypt.org`), Google Trust Services (`pki.goog`) or SSL.com (`ssl.com`). Cloudflare reports
   "CAA records block issuance" when they do not. A page host with no CAA records needs no change.
7. **Set the two settings** in the private deployment inputs, next to `LAMP_PAGE_HOST` (here `status.example.org`):

   ```
   LAMP_PAGE_HOST_ROUTE_ZONE=lamp-provider.test
   LAMP_PAGE_HOST_TARGET=domains.lamp-provider.test
   ```

   Both must be set together, with `LAMP_HOSTING` absent or `custom-domain`. The route zone and target must be
   bare lowercase hostnames, the target must be the zone or a name under it, and the page host must be outside
   the zone. Run `rer deploy`. The deploy attaches `status.example.org/*` as a Worker route on the provider
   zone. While the page host's DNS still points somewhere else, the deploy logs
   `Page host status.example.org does not point at domains.lamp-provider.test yet: skipped.` and completes; it
   ends with `Sign in at https://<LAMP_APP_HOST> (page host status.example.org does not point at
   domains.lamp-provider.test yet).` You can run this step before or after steps 3 to 5.
8. **Deploy again once the CNAME exists.** When the page host's CNAME chain contains the target (or its
   addresses equal the target's), the deploy checks the page like any other: it must answer with the retained
   snapshot or the deploy fails.

Every deploy also stores `LAMP_PAGE_HOST` as the page's hostname, so the public API's page hostname and the
theme's origin follow the name in the route. Leave both settings out for the ordinary case: they exist only for
a page host in a zone outside the deploy account.
