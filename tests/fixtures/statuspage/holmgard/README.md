# Holmgård Hosting

An invented hosting company on Statuspage, for rehearsing a whole move and the
week after it. Every person, address, number and event is made up. Addresses use
reserved `example` names and phone numbers use ranges set aside for fiction.

```sh
node tests/fixtures/statuspage/holmgard/make.mjs --out /new/folder --now 2026-12-22T09:00:00Z
```

This writes `responses/` (the saved Management API answers) and `subscribers.csv`
(the same people as the account's download writes them). Use one or the other for
subscribers. The same `--now` gives the same bytes. Give the current time to
rehearse today: the open incident began 95 minutes earlier and the maintenance is
two days ahead. Then follow [Move in from Statuspage](../../../../docs/moving-in.md#statuspage).

## What is in it

| Records | Count |
| --- | ---: |
| Components in 5 groups, 2 of them ungrouped | 24 |
| Incidents over 18 months, one still open | 79 |
| Maintenance windows, one two days ahead | 19 |
| Uptime ranges, three of six months for 23 components | 69 |
| Incident templates in 2 folders | 6 |
| Page subscribers: 797 active, 52 unconfirmed, 12 quarantined, 39 unsubscribed | 900 |
| Followers of the open incident only | 4 |

Settings: `status.holmgard.example.net`, Europe/Stockholm, email, SMS and webhook
subscribers, one component automation address per component, page colours too pale
for the wording on them.

The mess, on purpose:

- One person in capitals and in small letters, one address with two rows and other
  choices, two people who left and came back, one endpoint with two contacts, and
  one old row with no creation date.
- An old window that nobody completed (`hgm000000050`) and an outage reported twice
  (`hgi000000205`, `hgi000000206`).
- An incident of a component deleted since (`hgi000000202`, `hgc000000099`), a
  page-wide notice without components, an entry written three days late and a
  postmortem never published (`hgi000000063`).
- Last year's storage outage with a 150-line update and a postmortem
  (`hgi000000201`).
- Swedish, German, Polish and Japanese wording, times with UTC, winter and summer
  offsets, and components that share a name.
- 19 Swedish SMS numbers, a country Lamp does not text.
- Slack subscribers exist in the account and are in no file: Statuspage does not
  export them.

## What nobody wrote down

- Updates go out in Swedish first and English after, every 60 minutes while an
  incident is open.
- The night shift opens incidents from the "Mail queue" and "Network loss" templates
  and never fills in who is affected.
- The monitoring tool mails each component's automation address. Statuspage then
  changes that component's state. A person opens the incident.
- Customers' tickets link to old incidents by `stspg` short link and by
  `/incidents/ID`.
- Support looks up last year's outage when a customer asks about credits.

## Where the formats come from

Read on 22 December 2026. The vendor's pages could not be opened at the time
of writing, so the rows marked *summary* rest on a search engine's
summary of the page. Check them against the page before relying on a detail.

| File | Rests on |
| --- | --- |
| `subscribers*.json` | `GET /pages/{page_id}/subscribers` in the [Management API](https://developer.statuspage.io/) (*summary*): states, 100 rows a page, pages from 0. Fields as in the [Nacre capture](../nacre). |
| `subscribers.csv` | [Export subscribers](https://support.atlassian.com/statuspage/docs/export-subscribers/) (*summary*): email, SMS and webhook, not Slack. The summary named no columns. They follow the [downloads](../downloads) in this folder. |
| `components.json`, automation addresses | [Automate component statuses with email](https://support.atlassian.com/statuspage/docs/automate-component-statuses-with-email/) (*summary*), and the Nacre capture for the fields. |
| `incidents*.json`, `incidents-scheduled.json` | Nacre capture. The reminder and automatic-transition fields: Management API (*summary*). |
| `page.json`, `component-groups.json`, `page-access-groups.json`, `incident-template*.json`, `uptime.json`, `incident-subscribers-*.json` | The Nacre capture and the shapes in `src/core/features/statuspage-import/source.ts`. No vendor page was read for these. |
