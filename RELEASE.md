# Lamp 1.11.106

A manager can now set `max_records` when reviewing one saved private Sorry upload for inactive staging. Choose a fixed ceiling from 1 to 5,000 before opening the file. Every source subscriber counts, including duplicates and exclusions. If the upload exceeds the ceiling, Lamp leaves it intact without saving a batch or charging the review.

Even when the review fills the daily allowance, repeating the exact request can return the original fingerprint after approval or a lost response. Lamp checks current authority, policy and evidence again. Collection neither spends again nor extends the 30-minute staging window.

### Updating an existing installation

Keep the same stores, bindings, migration history, grants, policy and rer 0.2.251. No migration or dependency change is needed. Finish or reject pending approvals before switching versions. Business imports must be enabled. A Business MCP token cannot upload files. See docs/moving-in.md for private upload custody.

Check that the first catalogue offers `max_records` for review. Use a current owner or admin sponsor and separate review, stage and reconciliation consents. Omitting the ceiling reserves 5,000 sensitive records. Leave enough allowance to stage within the review window. See docs/agents.md for a worked budget.

### Putting back

Pause new requests and scheduled work. Finish or reject all pending approvals on the originating Worker, including reviews with an explicit 5,000 ceiling. Reconcile executing claims privately before switching. Pause writes and restore signed v1.11.105 on the same installation and stores. Preserve evidence, usage, claims, audit, revocations and erasures. Omit `max_records` only on new review calls and check the default fits. Use native batch undo separately to reverse unchanged staged preferences.
