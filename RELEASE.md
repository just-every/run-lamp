# Lamp 1.11.95

With `lamp:read` and drafting rights, call `lamp.incidents.inspect` with an incident ID. Only the operator who owns an untouched alert intake can read its initial revision. Edited drafts stay private and publication still requires the existing approvals.

Follow the public incident through resolution. Pass each published update ID to `lamp.incidents.reach` as `update_id` alongside the incident ID. Only delivered counts confirm delivery. A provider can accept a notification while delivery is still pending.

### Updating an existing installation

Use rer 0.2.251 with frozen dependencies. No migration is required. Keep the database, settings, backups and deployment records. Inspect a public update and check reach again as receipts arrive.

### Putting back

Restore signed v1.11.94 on the same stores. Keep all data, the migration ledger, drafts, snapshots, pending work and delivery history. Reconcile outstanding receipts without replaying publications.
