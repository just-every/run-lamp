# Northstar Cérès Better Stack migration fixture

The JSON files are fictional HTTP response bodies for a mid-sized company, using
Better Stack's documented read APIs. The file names are Lamp's conventions for
saving each response. Each provider URL, email and phone destination represents
synthetic data. The generator writes the files locally without network access.

| File | Better Stack response |
| --- | --- |
| `status-page.json` | GET `/api/v5/status-pages/74210` on `incidents.betterstack.com` |
| `sections.json` | GET `/api/v2/status-pages/74210/sections` |
| `resources*.json` | GET `/api/v4/status-pages/74210/resources` |
| `status-reports*.json` | GET `/api/v2/status-pages/74210/status-reports` |
| `status-report-ID.json` | GET `/api/v2/status-pages/74210/status-reports/ID` |
| `status-updates-ID*.json` | GET `/api/v2/status-pages/74210/status-reports/ID/status-updates` |
| `subscribers*.json` | GET `/api/v2/status-pages/74210/subscribers` |
| `team-members*.json` | GET `/api/v3/team-members` on `betterstack.com` for team `t842` |

The source has one page, 4 sections, 16 current status resources, 24 incident
reports, 3 maintenance reports, 55 distinct status updates, 104 email subscriber
rows, 12 active team member rows and 2 pending invitations. Report `74210500`'s
two updates appear in both its detail and its update list. Its manual resolution
is expressed by `aggregate_state: resolved` with `ends_at: null`. Its long French
and Japanese copy crosses the Pacific fall-back change on November 1, 2026,
and links to an archived PDF on a fictional external host. Better Stack's page
API also gives a logo URL without the image bytes.

Section `74214` has a hidden heading. Resources `74210100` and `74210108` share a
display name. Resource `74210102` refers to a departed user in its monitor rule
with the documented null `item_id`. The subscriber list includes two unconfirmed
emails and both all-resource and explicit resource selections. Unsubscribed
emails, deleted records and non-email subscription destinations are absent
from these list responses. The team contains a built-in Member, a Billing
admin, a custom role, and two pending invitations, one to a custom role.
Team member `u84201` is the fictional company owner used in the local setup.
The team member pagination links include the documented organization and team
query filters. The v5 status page response names its organization only, so
these saved responses establish organization-wide Admin access but leave
team-specific role assignments unverified. The operator lifecycle test adds
explicit page-team evidence to exercise team-specific admission and undo.

Regenerate with `node tests/fixtures/betterstack/cw2/generate.mjs`.

Source contracts for the [page](https://betterstack.com/docs/uptime/api/get-a-single-status-page/),
[sections](https://betterstack.com/docs/uptime/api/list-existing-sections-of-a-status-page/),
[resources](https://betterstack.com/docs/uptime/api/list-existing-resources-of-a-status-page/),
[report list](https://betterstack.com/docs/uptime/api/list-existing-reports-on-a-status-page/),
[report detail](https://betterstack.com/docs/uptime/api/get-a-single-status-page-report/),
[updates](https://betterstack.com/docs/uptime/api/list-all-existing-status-updates-for-a-status-page-report/),
[subscribers](https://betterstack.com/docs/uptime/api/list-existing-subscribers-of-a-status-page/),
[team members](https://betterstack.com/docs/uptime/api/team-members/list/),
and [permissions](https://betterstack.com/docs/uptime/team-management/manage-roles/).
