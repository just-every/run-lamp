# Lamp 1.11.107

An operator can now check a component’s Uptime routes while it is internal or healthy and shown only when degraded. With `lamp:read`, take an existing ID from `lamp.components.list` and pass it as `component_id` to `lamp.alerts.uptime_monitors`. The sponsor must have native read access to both components and alert sources. Company policy and Stop apply.

Keep each `source_id` with its `monitor_id`. An empty list means there is no explicit mapping for that component now. An unknown or deleted ID returns `component_not_found`, even if a source still lists it. The check leaves the public page, history and notifications unchanged. Mappings can be stale and cannot establish past routing, an observation, impact or delivery.

### Updating an existing installation

Keep rer 0.2.251, the frozen dependencies, bindings, stores, migration ledgers and existing grants. No new migration or scope is needed. Confirm the tool in the operator host’s signed Business catalogue with `tools/list`. See docs/agents.md for the request and evidence limits.

### Putting back

Pause requests and scheduled work. Finish or reject pending approvals and reconcile executing claims on the current Worker. Pause writes and restore signed v1.11.106 on the same installation and stores. Retain mappings, history, private evidence, audit, usage, policy and revocations. The older lookup returns `component_not_found` for hidden components. Leave their visibility unchanged.
