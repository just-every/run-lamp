# Lamp 1.11.56

- **Every status bar says which end is today.** Each bar is labelled at both ends: "90 days ago" (or the first month of its history) on the left and "Today" on the right, with its uptime figure between them.
- **Point at, tap or focus any mark to see what it covers.** A panel opens beside the bar with the day or months the mark covers, the share that was up, the time lost and the worst state, and each public incident in that period with its start, length, impact and a link to its notice. The arrow keys, Home and End move along a bar, a finger can slide along it on a phone, and Escape or × closes it. Without script each mark still speaks the same words.
- **Colour follows how much time was lost, not whether a notice touched the period.** Green is 99.9% up or more, amber 99.0% to under 99.9%, red under 99.0%, grey no data, counting weighted downtime. A one-minute blip in a quarter stays green; a long outage stands out.
- **The all-time record is shown once.** One "All time, every service" bar sits above the groups; a component or group shows its own all-time bar only where its colours differ, or only its figure where just the figure differs.
- **The key sits under the Components heading**, beside the first bar, instead of at the page foot.

### Upgrading from 1.11.55

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.56`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.55`.
