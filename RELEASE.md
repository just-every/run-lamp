# Lamp 1.11.89

A Managed Lamp export stops immediately when Platform reports that the hosting grant parent is unavailable. Private export diagnostics can include a Platform reason and request reference. Object conflicts and validator changes still use bounded per-key recovery.

### Updating an existing installation

Install v1.11.89 with `pnpm install --frozen-lockfile` and keep the existing deployment records and hosting inputs. No new migration is required.

### Putting back

Restore v1.11.88 with the same deployment records and inputs. Use the recorded Worker version for a custom-domain put-back or redeploy v1.11.88 for Managed and workers.dev hosting.
