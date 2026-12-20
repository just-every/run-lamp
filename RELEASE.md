# Lamp 1.11.96

With `lamp:read`, pass the same `window` containing `component_id`, `from` and `to` to `lamp.incidents.list` and `lamp.maintenance.list`. Use UTC intervals of up to 31 days, including the start and excluding the end. Follow each tool's own cursor for prior context, matching public updates and maintenance, and public links.

Check timeline dates against recording and revision times. Backdated entries can appear later. Current state and later resolution are separate from the wording retained for the interval. Edits and visibility changes can leave gaps. These records cannot establish individual impact or subscriber receipt.

### Updating an existing installation

Use rer 0.2.251 with frozen dependencies. Apply `migrations/ext/0006_component_history.sql` through the normal migration runner before starting the updated Worker. It adds three indexes. Keep all stores, settings and deployment records.

### Putting back

Restore signed v1.11.95 application code on the same stores. Retain the indexes and the `lamp_ext_migrations` ledger. Stop using window arguments on the older tools. No data rewrite or publication replay is needed.
