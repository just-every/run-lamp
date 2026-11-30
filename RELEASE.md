# Lamp 1.11.58

- **Links into a page moved from Sorry no longer end at "We couldn't find that page".** A notice posted on Sorry after the move (which Sorry emails with a link to the moved address), and Sorry's subscribe, subscriber and manage-subscription pages (`/subscriber/...`, `/subscribers/...`, `/audience/...`), now open a page that says the status page has moved here, links the current status and History, says email updates from the previous page have ended, and carries the Subscribe form. Notices Lamp holds keep their exact redirect, and Sorry's month form of a notice link (`/history/2025/november/<id>-<slug>`) now redirects the same way as `/notices/<id>-<slug>`. A complete undo of the Sorry import removes these answers with the other Sorry addresses.
- **A wide link preview is shared as a large card on X too.** The page now names `twitter:card`: `summary_large_image` when the link preview image is wide (such as 1200 × 630), `summary` for a square icon.

### Upgrading from 1.11.57

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.58`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.57`.
