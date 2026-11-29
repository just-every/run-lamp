# Lamp 1.11.54

- **Every public page carries the status page's header.** The subscribe answer, the confirm, manage and unsubscribe pages, and the Teams, Slack and SMS answers show the uploaded logo whole, the tagline and the page tabs, as the status, incident and history pages do. Before, they showed a small square mark and no tagline.
- **The current tab is a pale pill with the brand colour as its writing**, darkened where needed so it reads for any brand colour. The subscribe form's buttons take the header Subscribe's deep brand shade with white writing.
- **A relay unsubscribe lowers the subscriber count without a send.** Every five minutes Lamp also reads the next active email addresses from the relay and deactivates any the relay says unsubscribed.

### Upgrading from 1.11.53

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.54`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.53`.
