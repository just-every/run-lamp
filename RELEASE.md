# Lamp 1.11.105

A manager can now review a private saved Sorry upload without an operator session. The new `lamp:sorry-review` scope returns aggregate counts and the references for separately authorized inactive staging. The public import stays in place. No subscription is activated and nothing is sent.

### Updating an existing installation

Keep the original installation, private stores, bindings, migration history and rer 0.2.251. There are no new migrations or dependencies. Business imports must be enabled. Use the private helper with an authorized single-use upload grant issuer or have the owner upload privately. Current Business seed tokens cannot upload. See docs/moving-in.md.

Use a current owner or admin sponsor and explicit first-catalogue scopes. Existing scopes grant no review access. Review reserves 5,000 sensitive records. Stage and reconciliation now reserve 5,000 by default to keep batch size private on hold or refusal. For smaller standing limits, configure max_records and, for stage, max_staged as described in docs/agents.md. Check daily allowances and finish pending approvals before upgrading.

### Putting back

Stop private uploads, revoke review consents and verify withdrawal. Pause writes and scheduled work. Restore signed v1.11.104 on the same stores with evidence, earlier grants, revocations, policy, audit and erasures intact. Drop the new limit arguments on older clients. Native batch undo separately reverses unchanged staged rows.
