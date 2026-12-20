# Lamp 1.11.97

With `lamp:read` and native access to components and alert sources, call `lamp.alerts.uptime_monitors({component_id})` for a public component before the first alert. Keep each `source_id` and `monitor_id` together. Different sources can use the same monitor ID. Lamp never matches by name or contacts Uptime for this lookup.

An empty list means there is no explicit mapping now. A hidden or missing component returns `component_not_found`. Stop if access is refused. Current mappings can be stale and cannot establish past routing, observations, customer impact or notification delivery. Use the incident and maintenance windows separately for public history.

### Updating an existing installation

Use rer 0.2.251 with frozen dependencies. No new migration is required from v1.11.96. Keep all stores, settings and deployment records.

### Putting back

Restore signed v1.11.96 on the same stores. Keep the indexes from `migrations/ext/0006_component_history.sql` and the `lamp_ext_migrations` ledger. Both history windows remain available. Stop using the monitor lookup. No data rewrite or replay is needed.
