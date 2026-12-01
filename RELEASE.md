# Lamp 1.11.61

- **What you type while the page loads is kept.** On the new-incident page and the incident update box, text typed or chosen before the page finished loading (the impact, the audience, what still works, the details, the status and the next update time) now stays in its field and is saved with the draft. Before this, a Resolved update typed on a slow first load could lose its impact and audience when the recovery check answered.

### Upgrading from 1.11.60

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.61`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.60`.
