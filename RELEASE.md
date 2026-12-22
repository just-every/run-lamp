# Lamp 1.11.109

An agent can now publish how bad each component is, and that it is back. Before this version it could write the notice but not set the states, so the page could still say Down after the agent had published that the service was working.

- **Set component states in a draft.** `lamp.incidents.draft` takes `components`, a list of `id` and `state`, for a new incident or a later update. The approval summary shows the states, and changing one afterwards needs a new approval. Without `components`, drafts work as before.
- **Rename a draft that an alert opened.** Send a new `title` with the draft's ID and revision. This works only for an incident that was never published. The approver sees the new title and the audit log keeps the old one.
- **See why closing is refused, and when it can close.** Linked monitors must have been recovered for five minutes. Until then `lamp.incidents.resolve` returns `incident_recovery_required` with the reason, `hold_minutes` and `can_close_at`. An agent that can read alert sources also sees which monitors are still waiting. Only a person can close an incident early.
- **See why an alert's draft cannot be discarded.** The refusal is now `incident_opened_by_alert` with the reason. The draft is not public, and it closes by itself when the alert recovers.

A published state lasts until an update changes it or the incident is resolved. A monitor recovering does not change it. When the service is back, publish an update that sets the component to `Operational`, then resolve the incident. The 90-day uptime figure follows the published states. The all-time record counts the incident at its worst state until it is resolved.

### Updating an existing installation

There is nothing new to switch on. Keep rer 0.2.251, the frozen dependencies, bindings, stores, migration ledgers and grants. No migration, backfill or new scope is needed. Component names and states in publication answers need `lamp:read`. The list of waiting monitors also needs native access to alert sources. Under the second policy catalogue, an agent can add a component state to a draft but cannot replace one already saved there. See docs/agents.md for the states and refusals.

### Putting back

Pause new requests, and finish or reject pending approvals. Restore signed v1.11.108 on the same installation and stores. Only the code changes. Keep incidents, drafts, published states and audit entries as they are. An agent can then no longer set component states or rename a draft, and its refusals go back to a code without a reason. A person can still set states in Lamp.
