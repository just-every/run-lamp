# Lamp 1.11.51

- **The public status page explains when email updates are off.** The page shows a notice in place of email signup and keeps its feed links. Direct signup attempts receive HTTP 409 and create no subscription.

### Upgrading from 1.11.50

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.51`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.50`.
