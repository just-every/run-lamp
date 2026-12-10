# Lamp 1.11.88

Managed Lamp exports refresh and retry an object that changes during the copy. If the object disappears or remains unreadable after the allowed attempts, export exits with the affected key in private stderr and leaves the archive incomplete. A successful export records the downloaded sizes and SHA-256 checksums. A live copy can miss concurrent writes.

### Updating an existing installation

Install v1.11.88 with `pnpm install --frozen-lockfile` and deploy to the original environment with the same database, pairing, deployment records and hosting inputs. No new migration is required. Run the Managed export into a new private empty directory and verify that it exits successfully with a complete manifest, zero skipped objects and matching sizes and checksums.

### Putting back

Restore v1.11.87 using the same deployment records and inputs. Use the recorded Worker version for a custom-domain put-back or redeploy v1.11.87 for Managed and workers.dev hosting.
