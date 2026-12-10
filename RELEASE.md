# Lamp 1.11.86

Lamp opens on Overview with a direct link to your published status page. Incident reporting and maintenance scheduling are available from their own cards, alongside the latest page check.

### Updating an existing installation

Install v1.11.86 with `pnpm install --frozen-lockfile` and deploy to the original environment with the same database, pairing, deployment records and hosting inputs. No new migration is required. Open Lamp as the owner and follow View status page to the company's public page. Check that Report an incident opens the incident form.

### Putting back

Restore v1.11.85 using the same deployment records and inputs. Use the recorded Worker version for a custom-domain put-back or redeploy v1.11.85 for managed and workers.dev hosting.
