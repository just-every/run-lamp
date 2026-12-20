# Lamp 1.11.99

An owner or admin’s Business agent can now add, change or remove individual Uptime mappings across pages on the same source. Read `lamp.alerts.list_uptime_mappings` and pass the source ID and revision to `lamp.alerts.patch_uptime_monitors` with up to 200 changes at a time. Use the exact monitor ID and component ID. A null component ID removes that mapping. Omitted monitors keep their routes.

The editor shows mappings read-only above 200. The older `lamp.alerts.map_uptime_monitors` tool still replaces the entire list, including on larger sources. Use it only when every omitted monitor should stop routing.

### Updating an existing installation

Keep rer 0.2.251 and the frozen dependencies. No migration is needed from v1.11.98. Close open forms before editing. Use the existing grant and company policy. Check tool discovery first. Retry an uncertain patch with its original key and arguments. After a revision conflict, read again and reconcile before submitting a new change.

### Putting back

Pause mapping changes. To undo individual edits, restore the previous component IDs with a fresh revision before downgrading. Restore signed v1.11.98 on the same stores. Keep the sources, credentials, indexes, ledgers, policy, revocations, approvals, audit and drafts. Leave held decisions in place. Larger lists still route, but the old editor can overwrite them. Avoid saving those sources, changing their addresses or submitting replacement lists until you upgrade again.
