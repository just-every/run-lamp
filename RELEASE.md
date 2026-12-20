# Lamp 1.11.100

A Viewer’s agent can now read private Uptime mappings with explicit `lamp:read` consent and native access to `GET /api/app/intake/sources`. In the first policy catalogue, call `lamp.alerts.list_uptime_mappings` with one exact `source_id`. Pass each `next_cursor` back as `cursor` until null. Restart on a revision conflict. Keep monitor and component IDs private.

### Updating an existing installation

Publish-only clients need explicit consent for `lamp:read` and a token with that scope to list mappings. Clients with both scopes can continue. Check `tools/list` again. No grants change automatically. Reads follow the company’s standard policy. Connecting, editing and replacing still require an owner or admin with `lamp:publish` under the live policy. Never send a single page as a full replacement.

Keep rer 0.2.251 and the frozen dependencies. No migration is needed from v1.11.99.

### Putting back

Pause mapping work and restore signed v1.11.99 on the same stores. Keep all sources, mappings, credentials, ledgers, policies, revocations, approvals, audit and drafts. Leave held decisions in place. Refresh tool discovery and restart pagination. Listing again requires an owner or admin with `lamp:publish`. Stop read-only inventory clients on that version.
