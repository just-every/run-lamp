# Lamp 1.11.83

Lamp 1.11.83 pins rer 0.2.230 and uses scoped reads for Managed backups. It adds no migrations.

- A new D1 database applies the shipped core migrations in ordered batches and confirms both migration ledgers before setup continues.
- A custom-domain update waits for Cloudflare to make the uploaded Worker version readable before activation. It verifies the exact version before it switches traffic.
- An existing Business installation can apply its trust file with `rer deploy --pair`. Pairing checks the installation identity and preserves the public page Worker and its deployed settings.
- A Managed backup reads D1 and R2 through the installation's lease. The lease must allow D1 queries, R2 listing, and individual R2 object reads. A refused read or a still-listed object with missing bytes leaves the archive incomplete. Managed export also refuses keys that the provider URL would normalize.

### Upgrading from 1.11.82

1. Keep the deployment records and record the currently serving Worker version ID from `.rer/deploy/<environment>.json`.
2. Update to v1.11.83 and run `pnpm install --frozen-lockfile`.
3. With your own Cloudflare account and custom domains, use `rer deploy --version-only --environment production --env-file FILE`. On workers.dev and Managed hosting, use the standard deploy on the original environment. Keep the existing `LAMP_PAGE_WORKER` and its matching hostname in the hosting inputs if configured.

### Putting back to 1.11.82

With custom domains, use `rer deploy --put-back VERSION_ID --environment production --env-file FILE` from the updated checkout before switching source back. Use the Worker version ID you recorded before the update. On workers.dev or Managed hosting, use the standard deploy from the v1.11.82 checkout with the original deployment records and hosting inputs.
