# Lamp 1.11.102

For an existing public Sorry import, a manager can review saved authenticated responses and authorize an agent to stage only inactive email preferences. Check the original counts, current evidence and reversible rows without exposing addresses. This operation leaves the public page and history alone. Move in still imports the whole source and can replace history, even when you choose inactive email.

Direct Resend and SendGrid setup now asks for a sender and private key. Fresh local setup keeps email off. The dispatch-only project build installs pinned pnpm under Node 22.20.0.

### Updating an existing installation

Keep the original stores, ext/0006 and all earlier migrations. Apply ext/0007_sorry_preferences.sql once before starting this Worker. Keep rer 0.2.251 and frozen dependencies. Existing grants stay unchanged. With the first Business policy catalogue, explicitly authorize lamp:sorry-stage and lamp:sorry-reconcile separately. See docs/moving-in.md for the 30-minute review and native reversal. An earlier local trial may have saved SendGrid. Choose MAIL_PROVIDER none explicitly to keep local mail off.

### Putting back

Pause writes and scheduled work. Reverse unchanged preferences on this version with the reviewed batch ID and fingerprint if needed. Keep edited records and erasures. Restore signed v1.11.101 on the same stores with both extension migrations, bindings, keys, policies, approvals and history intact. Leave subscriber operations paused until returning to v1.11.102. Never undo the original public import to reverse a subscriber batch.
