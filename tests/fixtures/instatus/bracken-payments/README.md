# Bracken Payments

These synthetic files represent a public payments status page's saved Instatus API responses. The company, services, people and addresses are invented. No account or authenticated provider API request was used. The import envelope includes the selected page ID and separately records the owner's public access acknowledgement.

| Response filename under `responses/` | Instatus read |
| --- | --- |
| `instatus-pages.json` | [Status pages](https://instatus.com/help/api/status-pages), `GET /v2/pages` |
| `instatus-components.json` | [Components](https://instatus.com/help/api/components), `GET /v2/:page_id/components`. Visual parent and archive fields follow the [official OpenAPI](https://github.com/instatushq/openapi). |
| `instatus-incidents.json` | [Incidents](https://instatus.com/help/api/incidents), `GET /v1/:page_id/incidents` with embedded updates and original creator. |
| `instatus-maintenances.json` and `instatus-maintenance-ID.json` | [Maintenance](https://instatus.com/help/api/maintenances), `GET /v2/:page_id/maintenances` and `GET /v1/:page_id/maintenances/:maintenance_id`. |
| `instatus-subscribers.json` through `instatus-subscribers-3.json` | [Subscribers](https://instatus.com/help/api/subscribers), `GET /v2/:page_id/subscribers`. The pages contain 100, 100 and 12 rows. |
| `instatus-teammates.json` | [Teammates](https://instatus.com/help/api/teammates), `GET /v1/:page_id/team`. |
| `instatus-audience-groups.json` | [Audience groups](https://instatus.com/help/api/audience-groups), empty for this public page. |
| `instatus-summary.json` | [Public status summary](https://site.instatus.com/public-api), `GET /v3/summary.json` on the old status page. It supplies exact paths for the incidents and upcoming maintenance it lists. |

The lists represent unfiltered reads with `per_page=100`, through the final short page. Each maintenance detail adds affected components to its matching list row. Incident and maintenance timestamps use UTC offsets, including half hours.

The separate `instatus-teammate-access.json` is a synthetic owner review for Lamp. The teammate response supplies the identities. The owner review supplies active membership evidence and the intended Lamp role because the documented project team response omits role and activation status.

The archived component and unpublished incident exercise exclusion from a public destination. One incident has a long Unicode text body. A separate update has a private attachment and a public link inside `messageHtml`. Distinct incidents share a title. The subscriber list includes a normalized email duplicate, unapproved and unconfirmed consent, and phone and webhook channels.

The synthetic incident `shouldPublish` and subscriber `deletedAt` and `unsubscribedAt` fields exercise defensive handling when a saved response carries these flags outside the documented list examples. Normal list exports can omit deleted and unsubscribed rows entirely. The repeated import compares the same bytes on the same local installation.
