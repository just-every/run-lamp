# Lamp 1.11.92

On workers.dev, Lamp now updates the operator app and public page using each Worker's own existing secrets. A successful code update returns two entries in `workerUploads`. Each names the Worker and links its prior version to the uploaded version. A dry run, first installation or explicit secret replacement cannot establish both links.

### Updating an existing installation

Use rer 0.2.251 and run `pnpm install --frozen-lockfile`. Keep the database, saved settings, deployment records and private backups. No migration is required. A code update ignores new values for existing secrets and stops if an integration needs a secret the Worker lacks. If either record is incomplete or an upload is uncertain, stop and preserve both records, including any pending upload.

### Putting back

Reverting the source leaves deployed Workers unchanged. Do not redeploy v1.11.91 to recover workers.dev secrets. Before considering recovery, verify each Worker's serving version, settings and upload history independently. A later change can invalidate an earlier link.
