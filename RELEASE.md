# Lamp 1.11.59

- **The day-mark details panel stays in view.** It always opens below the bar's end labels, so it never covers the key or the bar's name, and a tapped panel scrolls into view whole.
- **A resolved notice offers updates about future incidents.** Its Get updates box says "Subscribe to <page> to hear about future incidents" instead of promising this incident's later updates; an open notice keeps its earlier copy.
- **Marks read with scripts off.** Each mark carries a title with its date and state, so hovering one tells what it is without script; the script drops the title once its own details open.
- **Deploy takes the relay's answer as given.** With the platform mail relay (`MAIL_PROVIDER=rer`) and owner-only mail, deploy no longer refuses `MAIL_SUBSCRIBE_SITE_KEY`: it leaves the key unbound, prints one line saying so, and goes on. `MAIL_RECIPIENTS=subscribers` still requires and uses it.

### Upgrading from 1.11.58

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.59`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.58`.
