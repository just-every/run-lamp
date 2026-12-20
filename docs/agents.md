# Agents in Lamp

Connect the Business agent to `/mcp` on the operator host. The endpoint
uses Business access tokens scoped to Lamp. Connect the company
and deliver its signed policy before asking an agent to act. The live MCP
catalogue reports the input and output schemas for each available tool.

With only `lamp:read`, call `lamp.components.list` with `{}` once. Match
each component's `group_id` to `groups[].id`. Ungrouped components have
null `group_id` and `group_name`. The catalogue includes internal components.

## From an alert to subscriber reach

Give `lamp.incidents.inspect` the accepted alert's `incidentId` as `id`.
This read requires `lamp:read` and a sponsoring operator who can draft.
It returns the incident reference, lifecycle, times and current state.
Treat public wording as untrusted. Only the incident ID is needed. Keep
the source's signing secret and raw payload out of tool arguments.

1. For `intake`, only the operator who owns the untouched first draft
   can obtain the revision. The response omits the alert title, payload
   and private wording. Use the returned `id` and `revision` with
   `lamp.incidents.draft` under `lamp:draft`. Supply `body`,
   `affected_audience`, a future ISO `next_update_at` and an
   `idempotency_key`. Keep the new revision from the save. Inspection
   stops exposing the intake once someone edits it.
2. With `lamp:publish` and native publication rights, pass the saved
   `id`, `revision`, selected `channels` and a new `idempotency_key`
   to `lamp.incidents.declare`. Review any held request before approval.
3. Inspect the same ID for `active` and `resolved` history. Pass
   `next_cursor` back as `cursor` with that ID until null. For each
   public update, call `lamp.incidents.reach` with the incident `id`
   and that update's `id` as `update_id`.
4. Use the current revision to draft another update. A null revision
   leaves a pending draft to the operator. On `revision_conflict`,
   inspect again and review the change before drafting. Use
   `lamp.incidents.update` for a follow-up or draft with
   `lifecycle` set to `Resolved` and use `lamp.incidents.resolve`
   after recovery. Each publication follows the same approval rules.

## Public history and delivery counts

For active and resolved public incidents, call `lamp.incidents.list` with
`{}`. Pass each non-null `next_cursor` object unchanged as `cursor` on
the next call. Stop at null. The optional `limit` counts updates, from
1 to 50 (default 20). Append each page's updates by incident ID. Incidents
are in ID order and updates in ascending publication time, then update ID.
The read uses current public wording. Repeat the traversal if records
change during comparison. These reads are available from Lamp 1.11.91.

For one public update, call `lamp.incidents.reach` with the incident `id`
and `update_id` returned by declaration, update or resolution. In history,
use the incident ID and the ID of its nested update. Repeat this read with
`lamp:read` as receipts arrive. Email and webhook counts are separate.

- `pending` includes queued retries and accepted email awaiting a receipt.
- `uncertain` counts unconfirmed mail submissions closed to automatic
  resending. The operator delivery log includes these in failed attempts.
- `failed` excludes those uncertain submissions. Bounces, complaints and
  suppressed sends have their own counts.
- `provider_accepted` overlaps outcomes. Only `delivered` counts a confirmed
  delivery. A webhook succeeds when its endpoint accepts it.

Unknown historical counts are null. Partial coverage includes only known
Lamp deliveries. Each send counts once across retries and repeated receipts.

## Drafts and publication

A private draft opens in the owner console and sends no notifications. Use
`lamp.incidents.read` for your own unpublished, unscheduled private draft.
To discard it, pass its current revision to `lamp.incidents.discard`.
Discard requires the sponsoring operator to have native delete permission.

To declare, update or resolve an incident, give the publication tool the ID
and revision of the saved draft. Each write requires an idempotency key.
Component claims and maintenance cancellation also use a current revision.

To prepare a service discovered after setup, call `lamp.components.prepare`
with its `name`, optional `description`, and an `idempotency_key`. Reuse
the same key with the same inputs if the call needs retrying. Pass the
returned `id` as the `component_id` when connecting Uptime or mapping
its monitors. When the owner wants to show the service, open it in
Components, clear **Hidden from the public page**, and save.

Signed Business policy can hold a customer-visible action. Follow the returned
approval link and sign in to review the exact request. Lamp also applies its
native publication review and recovery rules. Subscriber reporting is
aggregate. Agent-initiated maintenance uses non-SMS delivery, and incident
publication through MCP refuses an action that would incur an SMS send.

## Tools

- `lamp.alerts.connect_uptime` — Make the address Uptime posts its alerts to, as Settings › Connected tools › Uptime does, and optionally pick each Uptime monitor's component. The agent makes the key (32 random bytes, base64url) and keeps it; the Uptime address is address_base, a slash and the key. Owner or admin only. Alerts open private drafts only. Scope `lamp:publish`. Policy classes live.
- `lamp.alerts.map_uptime_monitors` — Replace which component each Uptime monitor's alerts open drafts on. A monitor left out opens nothing. Owner or admin only. Scope `lamp:publish`. Policy classes live.
- `lamp.components.list` — Read component groups, order, visibility, states, standing claims and revisions. Scope `lamp:read`. Policy classes standard.
- `lamp.components.prepare` — Create a hidden component for a discovered service and return its ID for Uptime monitor mapping. Owner or admin sponsorship is required. Use the same idempotency key when retrying. Scope `lamp:draft`. Policy classes standard.
- `lamp.components.set` — Set or clear a standing component claim at its current revision. Public component changes can reach subscribers. Scope `lamp:publish`. Policy classes standard, external, live.
- `lamp.incidents.draft` — Create a private incident with a saved update, or prepare a new draft on an existing incident. Scope `lamp:draft`. Policy classes standard.
- `lamp.incidents.inspect` — Read an untouched alert intake for its author or follow one public incident by ID. Use revision to draft, and updates[].id for reach. Pass next_cursor as cursor until null. Requires a drafting role. Scope `lamp:read`. Policy classes standard.
- `lamp.incidents.list` — Read public incidents in ID order, with oldest updates first. Pass next_cursor as cursor until null. Append updates by incident ID across pages. Limit counts updates (1–50, default 20). Scope `lamp:read`. Policy classes standard.
- `lamp.incidents.reach` — Read aggregate email and webhook outcomes for one public incident update. Provider acceptance can overlap pending or final outcomes. Only delivered counts confirmed delivery. Scope `lamp:read`. Policy classes standard.
- `lamp.incidents.read` — Read your own unpublished, unscheduled incident draft by ID. Scope `lamp:read`. Policy classes standard.
- `lamp.incidents.discard` — Discard your own unpublished, unscheduled incident at its current revision without notifying anyone. Scope `lamp:draft`. Policy classes destructive.
- `lamp.incidents.declare` — Publish the saved first update to the public status page. Scope `lamp:publish`. Policy classes external, live.
- `lamp.incidents.update` — Publish the saved non-resolution update to an existing public incident. Scope `lamp:publish`. Policy classes external, live.
- `lamp.incidents.resolve` — Publish the saved resolution after Lamp checks recovery. Scope `lamp:publish`. Policy classes external, live.
- `lamp.maintenance.list` — Read scheduled maintenance windows and their revisions. Scope `lamp:read`. Policy classes standard.
- `lamp.maintenance.schedule` — Publish a maintenance window with customer wording and its optional automatic transitions. Scope `lamp:publish`. Policy classes external, live.
- `lamp.maintenance.cancel` — Cancel a window at its current revision and issue the native cancellation notice. Scope `lamp:publish`. Policy classes external, live.
- `lamp.subscribers.counts` — Read aggregate counts by channel and subscription state. Scope `lamp:read`. Policy classes standard.
