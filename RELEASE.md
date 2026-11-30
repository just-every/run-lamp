# Lamp 1.11.60

- **A busy relay gets an honest answer.** When the platform relay holds a visitor's sign-up back (its `subscriber_confirm_busy` 429: three confirmations a day to one email domain), the Subscribe page now answers HTTP 429 "Too many sign-ups right now; try again in N hours", from the relay's `Retry-After`, instead of the one-minute rate-limit copy. The relay's other limit (`managed_mail_limited`) keeps its earlier answer.
- **The 202 page no longer promises mail.** After a sign-up the page and the plain answer say "If this address can get updates, a confirmation arrives within a few minutes", since nothing guarantees a confirmation went out.
- **Source lock current** for these two changes (no behaviour).

### Upgrading from 1.11.59

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.60`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.59`.
