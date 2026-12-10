# Lamp 1.11.85

Lamp 1.11.85 enforces acknowledged Business access revocations on the next agent request. A signed revocation retires one bearer. Other valid bearers keep their current access.

### Updating an existing installation

Keep the deployment records, hosting inputs, pairing configuration and serving Worker version. Install v1.11.85 with `pnpm install --frozen-lockfile` and deploy to the original environment using rer 0.2.230. The deployment applies migration 0109 before activating the Worker. A custom-domain installation can use `rer deploy --version-only`. Managed and workers.dev installations use the standard deploy.

Verify signed owner access and scoped reads in a disposable installation using synthetic credentials. Confirm both synthetic bearers can read, then revoke one and confirm it receives 401 while the other still reads. Repeat delivery and check both results again.

### Putting back

Before serving an earlier release, wait for all acknowledged revoked bearers to expire or close Business access on Lamp. Keep access closed until the affected bearers expire or a version that checks revocations serves again. Keep the migration and its rows on the same database.

For custom domains, run `rer deploy --put-back VERSION_ID --environment production --env-file FILE` from the v1.11.85 checkout with the recorded working Worker version. For Managed or workers.dev hosting, deploy the last working checkout with the original records and inputs.
