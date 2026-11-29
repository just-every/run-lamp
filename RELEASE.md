# Lamp 1.11.52

- **The default status page uses the approved 2A design.** Settings → Look → Brand lets you set Header text to Automatic (by contrast), White or Dark. Existing pages start with Automatic.
- **The status card has a white surface and a visible clock.** Its edge and icon show the current state. The timestamp shows the full date and time with the UTC offset in the page’s time zone. Time details stays available. A cool grey-blue page and a deep brand-colour Subscribe button finish the design.

### Upgrading from 1.11.51

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.52`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.51`.
