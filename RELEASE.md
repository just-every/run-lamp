# Lamp 1.11.61

- **Security: public reads can no longer fill your storage.** History, month and feed pages are stored only when they are pages your status page links to; any other address is answered without being kept.
- **Security: invented subscriber links write nothing.** Confirm, manage and unsubscribe links are checked as Lamp's own before anything is recorded, and the per-link limit no longer stores the link itself.
- **Security: paid messages and AI have allowances.** A number gets at most 3 SMS HELP replies a day (100 a day for the page), and AI suggestions and connection checks allow 30 calls per operator an hour and 300 a day for the installation.
- **Security: withdrawn and internal details stay off the public page.** A deleted or private incident is no longer served from the edge's outage copy, and an incident's public impact, feeds, widget, API, reliability bars and subscriber thresholds count only components the public page shows.
- **Security: sign-in and mail checks reuse keys.** The linked Auth provider's keys and Amazon SNS certificates are kept briefly instead of fetched for every anonymous request, and the first-owner claim page no longer shows the owner's email before the claim is verified.
- **What you type while the page loads is kept.** On the new-incident page and the incident update box, text typed or chosen before the page finished loading (the impact, the audience, what still works, the details, the status and the next update time) now stays in its field and is saved with the draft. Before this, a Resolved update typed on a slow first load could lose its impact and audience when the recovery check answered.

### Upgrading from 1.11.60

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.61`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations, binding or Durable Object class changes. To roll back, redeploy `v1.11.60`.
