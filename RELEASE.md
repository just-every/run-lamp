# Lamp 1.11.49

- **Your uploaded logo, the public history and the subscribe form fit on Workers Free.** In hosted measurements the Worker used about 2 ms of CPU or less on these paths, down from peaks of 73 ms for the logo, 49 ms for history and 39 ms for a subscription. The logo streams from the current stored snapshot and revalidates without opening the image. Public history uses the `public-snapshot-reads` Durable Object instance that already serves incident pages. A subscription runs the existing form, bot check and mail handler in a separate `public-subscribe` instance, and owner-only mail still sends nothing to visitors.

### Upgrading from 1.11.48

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.49`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. Upgrade in place with the existing SnapshotCache class, `SNAPSHOT_CACHE` binding and jobs Queue. This update requires no new resources or migrations. The stored public page rebuilds once after the update.
