# Lamp 1.11.94

Paired agents with `lamp:read` can call `lamp.incidents.reach` with an incident ID and update ID to check aggregate email and webhook outcomes for one public update. Provider acceptance can overlap pending and delivered counts. Unconfirmed mail submissions appear separately from failures.

### Updating an existing installation

Use rer 0.2.251 with frozen dependencies. No migration is required. Keep the database, settings, backups and deployment records. Recheck the same update as receipts arrive. Never resend an uncertain notification.

### Putting back

Restore signed v1.11.93 on the same stores. Keep delivery history, pending work and unsubscribe records. Use the operator log to reconcile outstanding receipts without replaying publications.
