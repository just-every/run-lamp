# Agents in Lamp

Connect the Business agent to `/mcp` on the operator host. The endpoint
uses Business access tokens scoped to Lamp. Connect the company
and deliver its signed policy before asking an agent to act. The live MCP
catalogue reports the input and output schemas for each available tool.

A private draft opens in the owner console and sends no notifications. Use
the returned ID to read it again. To discard it, pass its current revision.
Discard requires the sponsoring operator to have native delete permission.

To declare, update or resolve an incident, give the publication tool the ID
and revision of the saved draft. Each write requires an idempotency key.
Component claims and maintenance cancellation also use a current revision.

Signed Business policy can hold a customer-visible action. Follow the returned
approval link and sign in to review the exact request. Lamp also applies its
native publication review and recovery rules. Subscriber reporting is
aggregate. Agent-initiated maintenance uses non-SMS delivery, and incident
publication through MCP refuses an action that would incur an SMS send.

## Tools

- `lamp.components.list` — Read component names, visibility, current states, standing claims and revisions. Scope `lamp:read`. Policy classes standard.
- `lamp.components.set` — Set or clear a standing component claim at its current revision. Public component changes can reach subscribers. Scope `lamp:publish`. Policy classes standard, external, live.
- `lamp.alerts.connect_uptime` — Join the company's Uptime: make the address Uptime posts its alerts to, as Settings › Connected tools › Uptime does, and optionally pick each Uptime monitor's component (`monitor_mappings`, monitor IDs from `uptime.monitors.list`, component IDs from `lamp.components.list`). The agent makes the address key itself (32 random bytes, base64url, 43 characters) and keeps it; Lamp stores only its hash and returns `address_base`, so the Uptime address is `address_base` + `/` + key. Give that address to Uptime's `uptime.destinations.connect_lamp`. Owner or admin only. Scope `lamp:publish`. Policy classes live.
- `lamp.alerts.map_uptime_monitors` — Replace an Uptime source's monitor picks; a monitor left out opens nothing. Owner or admin only. Scope `lamp:publish`. Policy classes live.
- `lamp.incidents.draft` — Create a private incident with a saved update, or prepare a new draft on an existing incident. Scope `lamp:draft`. Policy classes standard.
- `lamp.incidents.read` — Read your own unpublished, unscheduled incident draft by ID. Scope `lamp:read`. Policy classes standard.
- `lamp.incidents.discard` — Discard your own unpublished, unscheduled incident at its current revision without notifying anyone. Scope `lamp:draft`. Policy classes destructive.
- `lamp.incidents.declare` — Publish the saved first update to the public status page. Scope `lamp:publish`. Policy classes external, live.
- `lamp.incidents.update` — Publish the saved non-resolution update to an existing public incident. Scope `lamp:publish`. Policy classes external, live.
- `lamp.incidents.resolve` — Publish the saved resolution after Lamp checks recovery. Scope `lamp:publish`. Policy classes external, live.
- `lamp.maintenance.list` — Read scheduled maintenance windows and their revisions. Scope `lamp:read`. Policy classes standard.
- `lamp.maintenance.schedule` — Publish a maintenance window with customer wording and its optional automatic transitions. Scope `lamp:publish`. Policy classes external, live.
- `lamp.maintenance.cancel` — Cancel a window at its current revision and issue the native cancellation notice. Scope `lamp:publish`. Policy classes external, live.
- `lamp.subscribers.counts` — Read aggregate counts by channel and subscription state. Scope `lamp:read`. Policy classes standard.
