# Lamp 1.11.93

Public History now shows the scheduled maintenance window separately from the recorded completion. If a five-hour window starts at 20:00 and completion is recorded at 21:41, History shows 1 h 41 min after the scheduled start. Cancelled maintenance shows no duration. When the scheduled end is the only evidence of completion, History marks the time as unconfirmed.

### Updating an existing installation

Use rer 0.2.251 and run `pnpm install --frozen-lockfile`. Keep your data, settings, backups and deployment records. No migration is required. Check the History index and month page after the next public snapshot is published.

### Putting back

Restore signed v1.11.92 in a separate checkout with frozen dependencies to compare the previous display. That version shows the planned interval as elapsed time. Changing the checkout leaves deployed Workers and existing snapshots unchanged.
