# Lamp 1.11.53

- **Visitors can subscribe by email through Run Edit Run's mail relay, confirm-first.** With `MAIL_PROVIDER=rer`, set `MAIL_RECIPIENTS=subscribers` and the relay's `MAIL_SUBSCRIBE_SITE_KEY`. Every other email stays owner-only. The public form carries the relay's Turnstile check and gives every address the same answer. The relay sends the confirmation in its own words, and Lamp makes the address active once the relay says it confirmed. Published updates reach confirmed addresses only, each with the relay's one-click unsubscribe. Until the relay takes the company's subscribers (its domain is proved), the page stays owner-only: no email form, and direct signup gets HTTP 409.
- **The subscribe answer no longer claims a mail was sent.** It says a link is on its way if the address can get updates, so an address held by a confirmation limit is not told otherwise.
- **A relay update whose incident's first message went to no one is sent.** Before, it waited for that message's relay ID forever.

### Upgrading from 1.11.52

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.53`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.52`.
