<!-- Generated from agent-surface.json by scripts/agent-docs.mjs. -->

# Agents in Lamp

Connect the Business agent to `/mcp` on the operator host. The endpoint
uses short-lived Business access tokens scoped to Lamp. Connect the company
and deliver its signed policy before asking an agent to act. The live MCP
catalogue reports the input and output schemas for each available tool.

| Tool | Scope | Policy classes | What it does |
| --- | --- | --- | --- |
| `lamp.components.list` | `lamp:read` | standard | Read component names, visibility, current states, standing claims and revisions. |
| `lamp.components.set` | `lamp:publish` | standard, external, live | Set or clear a standing component claim at its current revision. Public component changes can reach subscribers. |
| `lamp.incidents.draft` | `lamp:draft` | standard | Create a private incident with a saved update, or prepare a new draft on an existing incident. |
| `lamp.incidents.read` | `lamp:read` | standard | Read your own unpublished, unscheduled incident draft by ID. |
| `lamp.incidents.discard` | `lamp:draft` | destructive | Discard your own unpublished, unscheduled incident at its current revision without notifying anyone. |
| `lamp.incidents.declare` | `lamp:publish` | external, live | Publish the saved first update to the public status page. |
| `lamp.incidents.update` | `lamp:publish` | external, live | Publish the saved non-resolution update to an existing public incident. |
| `lamp.incidents.resolve` | `lamp:publish` | external, live | Publish the saved resolution after Lamp checks recovery. |
| `lamp.maintenance.list` | `lamp:read` | standard | Read scheduled maintenance windows and their revisions. |
| `lamp.maintenance.schedule` | `lamp:publish` | external, live | Publish a maintenance window with customer wording and its optional automatic transitions. |
| `lamp.maintenance.cancel` | `lamp:publish` | external, live | Cancel a window at its current revision and issue the native cancellation notice. |
| `lamp.subscribers.counts` | `lamp:read` | standard | Read aggregate counts by channel and subscription state. |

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
