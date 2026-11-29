# Lamp 1.11.50

- **The public subscribe challenge works in started Lamp demos.** In 1.11.49, the challenge returned HTTP 503 because the Hono routes received the raw demo bindings. Lamp now passes the prepared bindings to Hono so the public challenge and subscription handler can use the copy’s signing material. The sign-in and authentication paths keep their existing bindings.

### Upgrading from 1.11.49

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.50`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.49`.
