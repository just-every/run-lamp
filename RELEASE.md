# Lamp 1.11.91

Paired agents with `lamp:read` can compare component groups and traverse published incident history. `lamp.components.list` includes group membership and order. `lamp.incidents.list` returns active and resolved public incidents with ordered updates. Follow each cursor until it is null. The existing private draft read is unchanged.

### Updating an existing installation

Install v1.11.91 with `pnpm install --frozen-lockfile`. Preserve the database, pairing, policy and deployment inputs. No migration is required.

### Putting back

Restore the recorded Worker version on a custom domain or redeploy signed v1.11.90 on Managed and workers.dev hosting. Keep the database and pairing. The earlier release lacks these paired comparison fields and history.
