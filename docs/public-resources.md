# Feeds, APIs, badges and embeds

Settings → Embeds links to your public API, feeds and badge and builds a tag for a banner, floating incident notice or compact status dot. Add the embedding site's full origin to Allowed websites, then choose Confirm. Unlisted origins render nothing. Position, background, text color and hiding a healthy state are choices carried in your copied tag. The floating notice is visible only during an unresolved incident or in-progress maintenance. Embeds refresh from the same public host every 30 seconds.

## Feed readers and badges

`/feed.atom` and `/feed.rss` contain the same incident updates and maintenance notices, newest first, for the last twelve months. `/history.atom` and `/history.rss` work on every installation, including before an import. `/feed`, the address Better Stack pages use, answers with the RSS feed. Event identifiers survive a hostname change.

Open **Feeds and badges** in the public page footer. Each component has its own Atom, RSS, status badge and uptime badge URLs. These addresses use its immutable ID as a slug and survive renaming. The default page updates the name when it refreshes the component list. If you have a day open, close the details and move focus outside the list to let the next refresh through. Component feeds include only incidents and maintenance attached to that component.

Use `/badge.svg` in a README or dashboard, or supply `/badge.json` to the [Shields endpoint badge](https://shields.io/badges/endpoint-badge). Component badges use `/components/<slug>/badge.svg` and `/components/<slug>/uptime.svg`. Every badge states its value in text as well as color.

## Statuspage public API

Existing readers can use these paths on the public status hostname:

- `/api/v2/summary.json`, `/api/v2/status.json`, `/api/v2/components.json`
- `/api/v2/incidents.json`, `/api/v2/incidents/unresolved.json`, `/api/v2/incidents/resolved.json`
- `/api/v2/scheduled-maintenances.json`, `/api/v2/scheduled-maintenances/upcoming.json`, `/api/v2/scheduled-maintenances/active.json`

Responses use [Statuspage's documented public format](https://status.atlassian.com/api). Imported Statuspage record IDs are preserved where the import journal retained them. New public IDs are stable twelve-character identifiers. Internal components, operator names, notes and subscriber data are excluded.

| Lamp component state | Statuspage component status | Page indicator / incident impact |
| --- | --- | --- |
| Operational | operational | none |
| Degraded performance | degraded_performance | minor |
| Partially unavailable | partial_outage | major |
| Major outage | major_outage | critical |
| Under maintenance | under_maintenance | maintenance |

Incident lifecycle names become lowercase. Scheduled, In progress, Completed and Canceled maintenance map to `scheduled`, `in_progress`, `completed` and `completed`. The notice body records a cancellation. Imported maintenance exposes its own `scheduled_auto_in_progress` and `scheduled_auto_completed` values. A window in Verifying appears as In progress in Lamp, and its imported update keeps the original `verifying` status. The public API is read-only.

## Native public API

`/api/public/v1/` describes the page and links to components, incidents and maintenance. Each collection returns `generatedAt`, `data` and `nextCursor`. Follow a non-null cursor with `?cursor=<nextCursor>` on the same collection. Each page contains up to 50 records. Incidents carry their complete published timelines and published post-incident reports. Cursors belong to the current snapshot; a cursor removed by a later publication returns 404, so start again at the first page.

All these reads are public, allow CORS, use generation ETags, and read only published snapshot artifacts. They keep serving when the application database is unavailable. A publish switches feeds, badges, APIs and embeds to the same generation.
