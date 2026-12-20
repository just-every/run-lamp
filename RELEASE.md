# Lamp 1.11.98

To publish an incident on the status page without sending notifications, set `channels` to the string `"page_only"` on `lamp.incidents.declare`, `lamp.incidents.update` or `lamp.incidents.resolve`. Lamp checks native subscriptions and responder destinations in the same transaction. If delivery would be required, publication fails and the draft stays private. Omitting channels or passing an array keeps the existing delivery behavior.

An agent can edit or publish only its sponsoring operator’s saved draft. Viewers with read access can inspect public incident history by ID without receiving a draft revision. Publication still requires native rights and the company’s external and live policy decisions. The second policy catalogue still excludes agent publication and replacement of unique private wording.

This patch updates Vite to 8.2.6, Hono to 4.13.16 and Babel’s semver 6 dependencies to 6.3.2. Semver 7 stays separate.

### Updating an existing installation

Use rer 0.2.251 with frozen dependencies. No migration is required from v1.11.97. Keep all stores, settings and deployment records. Check tool discovery for page-only support. Keep pending decisions with their original requests. If the author or evidence differs, review the current draft before starting a new request.

### Putting back

Pause agent work and restore signed v1.11.97 on the same stores. Keep the indexes from `migrations/ext/0006_component_history.sql`, migration ledgers, policies, revocations, approvals, audit, drafts and public history. Stop page-only calls. The prior release lacks this delivery guard and the tighter author check. Do not replay writes or deliveries. Correct published wording with a new update. Rolling back code cannot recover replaced draft text.
