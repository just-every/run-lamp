# Lamp 1.11.80

Lamp 1.11.80 completes setup and deployment on Run Edit Run's managed hosting. Lamp pins rer 0.2.209, as 1.11.79 did, and adds no migration.

- On managed hosting every Cloudflare call Lamp's own scripts make now goes through the platform's Cloudflare proxy. In 1.11.79 setup's migrations and page settings did, but the Worker uploads (the app Worker and the page Worker), the first-run read after the upload, the version-only update and put-back, a `--restore-from` import, `export --remote` and `signin-link --remote` still called Cloudflare directly, and Cloudflare refused them (Authentication error 10000). Each of those entry points now sets Wrangler's API address to the proxy before its first provider request, so every Wrangler it starts inherits it.
- The managed Worker names are unchanged from 1.11.79: the app Worker `lamp-<environment>` and the page Worker `lamp-page-<environment>` (`LAMP_PAGE_WORKER` still wins), with D1 `lamp-<environment>-db`, R2 `lamp-<environment>-files` and queue `lamp-<environment>-jobs`.
- Nothing changes for an installation on its own Cloudflare account: Lamp uses the proxy only when the platform supplies both its origin (`RER_MANAGED_CLOUDFLARE_ORIGIN`) and a managed Cloudflare lease.

### Upgrading from 1.11.79

1.11.80 adds no migration and changes no data. An installation on its own Cloudflare account behaves exactly as on 1.11.79 and need not update.

1. Record the serving Worker version ID; it is the put-back target. It is `receipt.provider.versionId` in `.rer/deploy/<environment>.json` and must be the only version serving in Cloudflare.
2. Move the checkout to v1.11.80 and run `pnpm install --frozen-lockfile`.
3. A custom-domain installation updates in place with `rer deploy --version-only --environment production --env-file <input file>`; on your own Cloudflare account put `RER_DEPLOY_TRUST=operator-trusted` in front. A workers.dev installation uses the standard `rer deploy`.

On managed hosting, a setup that stopped at the Worker upload on 1.11.79 resumes with the same deploy command from a v1.11.80 checkout: it reuses the D1 database, bucket, queue and deployment records setup already made. A checkout that carries a local change routing `scripts/deploy.mjs` through the proxy can drop it; 1.11.80 does the same for every entry point.

### Putting back to 1.11.79

No schema or data changes, so nothing needs undoing. From this v1.11.80 checkout, before switching its source back, run `rer deploy --put-back <the version ID you recorded> --environment production --env-file <input file>` (with `RER_DEPLOY_TRUST=operator-trusted` in front on your own Cloudflare account), then move the checkout back to v1.11.79 and run `pnpm install --frozen-lockfile`. A workers.dev installation puts back with the standard `rer deploy` from a v1.11.79 checkout. On managed hosting a put-back to 1.11.79 brings back its direct Worker upload, which managed hosting refuses.
