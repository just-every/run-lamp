# Lamp 1.11.90

Move in accounts for each Sorry subscriber once. The dry run shows the proposed email mappings and component choices. View report checks a saved import against current Lamp subscriptions and flags changed scope. Conflicting source preferences stay unresolved and an opt-out takes precedence over another row for the same address. The move sends no mail and cannot establish relay delivery.

### Updating an existing installation

Install v1.11.90 with `pnpm install --frozen-lockfile` and retain the database, import history, pairing and deployment inputs. No migration is required.

### Putting back

Restore v1.11.89 with the same database and inputs. Use the recorded Worker version on a custom domain or redeploy v1.11.89 on Managed and workers.dev hosting. Keep the import journal and all later opt-outs.
