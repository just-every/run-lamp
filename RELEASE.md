# Lamp 1.11.55

- **The header band is the plain brand colour.** The darker wave shapes drawn over the band's top right on every public page are gone; the band is one flat colour edge to edge, for any brand colour. The logo, tagline, tabs, Subscribe and the status card overlapping the band are unchanged.
- **The current-status card has no decorative line.** The state-coloured squiggle on the card's right is gone; the state icon, headline and update stay.

### Upgrading from 1.11.54

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.55`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.54`.
