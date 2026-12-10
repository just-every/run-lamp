# Lamp 1.11.81

Lamp 1.11.81 lets the company's agent join Lamp to the company's Uptime without anyone signing in. Lamp pins rer 0.2.209, as 1.11.80 did, and adds no migration.

- Two new agent tools do what Settings › Connected tools › Uptime does, on the Business grant of an owner or admin (the same people who may make an alert source in the console), with scope `lamp:publish` and policy class live. `lamp.alerts.connect_uptime` makes the Uptime source: the agent supplies the address key (32 random bytes, base64url) and may pick each Uptime monitor's component up front; Lamp returns `address_base`, keeps only the key's hash, and the Uptime address is `address_base`, a slash and the key. `lamp.alerts.map_uptime_monitors` replaces an Uptime source's monitor picks.
- Uptime 0.5.62's `uptime.destinations.connect_lamp` takes that address, so a company's manager joins the two tools end to end with no owner sign-in. Alerts still open private drafts only; alert rules that claim or publish stay the owner's to approve.

### Upgrading from 1.11.80

1.11.81 adds no migration and changes no data.

1. Record the serving Worker version ID; it is the put-back target. It is `receipt.provider.versionId` in `.rer/deploy/<environment>.json` and must be the only version serving in Cloudflare.
2. Move the checkout to v1.11.81 and run `pnpm install --frozen-lockfile`.
3. A custom-domain installation updates in place with `rer deploy --version-only --environment production --env-file <input file>`; on your own Cloudflare account put `RER_DEPLOY_TRUST=operator-trusted` in front. A workers.dev installation, and one on managed hosting, uses the standard `rer deploy`.

### Putting back to 1.11.80

No schema or data changes, so nothing needs undoing. An Uptime source an agent made stays and keeps working on 1.11.80; only the two tools go away. From this v1.11.81 checkout, before switching its source back, run `rer deploy --put-back <the version ID you recorded> --environment production --env-file <input file>` (with `RER_DEPLOY_TRUST=operator-trusted` in front on your own Cloudflare account), then move the checkout back to v1.11.80 and run `pnpm install --frozen-lockfile`. A workers.dev or managed installation puts back with the standard `rer deploy` from a v1.11.80 checkout.
