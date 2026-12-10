# Lamp 1.11.84

Lamp 1.11.84 restores signed owner verification for paired Business installations. The deployed Worker returns Lamp's native owner decision, including the current owner mailbox, revoked keys and the installation's import settings.

### Updating an existing installation

Keep the deployment records, hosting inputs and serving Worker version. Install v1.11.84 with `pnpm install --frozen-lockfile` and deploy to the original environment. Before accepting the update, run `app.verify_owner`, obtain `lamp:read` through `app.access` and read `lamp.components.list`. The update requires no migration or new pairing identity.

### Putting back

For custom domains, use `rer deploy --put-back VERSION_ID --environment production --env-file FILE` with the recorded working Worker version. For Managed or workers.dev hosting, deploy the last working checkout with the original records and inputs. Use v1.11.82 for an installation affected by the v1.11.83 owner-check fault.
