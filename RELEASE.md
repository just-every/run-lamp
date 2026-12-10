# Lamp 1.11.87

A paired Lamp manager can prepare a hidden component for a service discovered after installation and use it in an Uptime monitor mapping. The owner can publish it from Components by clearing **Hidden from the public page** and saving.

### Updating an existing installation

Install v1.11.87 with `pnpm install --frozen-lockfile` and deploy to the original environment with the same database, pairing, deployment records and hosting inputs. No new migration is required. Check that the paired manager can prepare a hidden component and that the signed-out status page shows it after the owner saves it as visible.

### Putting back

Restore v1.11.86 using the same deployment records and inputs. Use the recorded Worker version for a custom-domain put-back or redeploy v1.11.86 for managed and workers.dev hosting.
