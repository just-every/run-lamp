# Nacre Signal Works moves from Statuspage

The [Nacre capture](../tests/fixtures/statuspage/nacre) is a fictional dispatch company's saved management API responses as of 1 December 2026. Every address and record is synthetic. An agent can run the trial offline from Atlassian with these files. For the local owner entry, setup, backup and restore sequence, follow [Run locally](../RUN-LOCALLY.md). For the review, conditional undo and catch-up behavior, see [Move in](../docs/moving-in.md).

## Source inventory

Every file holds the documented response itself. Collections are arrays. The page and each uptime response are objects. Paths in the table are relative to `/v1/pages/nacrepage001`. List page numbers in filenames are human ordinals. In particular Statuspage defines the first page of the subscriber list as `page=0`. Its row schema has no confirmation timestamp or active-state field. Keep the query's state with its response in the filename. Mixing the output of `state=all` into the default active file would lose consent information. [Atlassian Statuspage management API](https://developer.statuspage.io/)

| Saved filename | Read | Count and meaning |
| --- | --- | --- |
| `page.json`, `page-access-groups.json` | Page detail and `/page_access_groups` | One public page, zero access groups. Public visibility and search indexing are independent settings. |
| `component-groups.json`, `components.json` | `/component-groups`, `/components` | Three group definitions. The component list contains the same three headings and 12 actual services. Three services are ungrouped. |
| `incidents.json`, `incidents-scheduled.json` | `/incidents`, `/incidents/scheduled` | 15 incidents with 58 updates, one published postmortem and four maintenance windows with 13 updates. The same four window IDs occur in both lists. |
| `uptime-ID-2026-10-01.json`, `uptime-ID.json` | `/components/ID/uptime?start=YYYY-MM-01&end=YYYY-MM-DD&skip_related_events=true` | 24 independent source measurements. Each of the 12 services has an October and a November range, in the page's time zone. |
| `subscribers.json`, `subscribers-2.json` | `/subscribers?state=active&limit=100&page=0` and `page=1` | 130 appearances, 129 distinct IDs. Source ID `ns0000000100` appears twice at the page boundary. |
| `subscribers-unconfirmed.json`, `subscribers-quarantined.json` | `/subscribers?state=unconfirmed`, `/subscribers?state=quarantined` | 11 awaiting confirmation, seven suspended by Statuspage for failed delivery. |
| `subscribers-unsubscribed.json` | `/subscribers/unsubscribed` | Ten people removed from the subscribed population. This response is the evidence for their opt-out. A purged person absent from every exported list has no identity or address to carry. |
| `incident-templates.json` | `/incident_templates` | Empty array. This company has no saved incident templates. |

| Source state | Email | SMS | Webhook | Unique IDs |
| --- | ---: | ---: | ---: | ---: |
| Active | 99 | 18 | 12 | 129 |
| Unconfirmed | 6 | 3 | 2 | 11 |
| Quarantined | 4 | 2 | 1 | 7 |
| Unsubscribed | 5 | 3 | 2 | 10 |
| Total | 114 | 26 | 17 | 157 |

All three channels include whole-page and explicit component selections. The SMS values use US fictional numbers in the reserved 555-0100 through 555-0199 range. A webhook's contact email and its delivery endpoint serve different purposes.

## Field-level checks

These records distinguish a faithful move from an import that only matches totals.

| Source ID | What to compare |
| --- | --- |
| `nacrepage001` | Page name, description, status-site hostname versus company homepage, and the America/Toronto time zone. |
| `ni0000000001` / `nu0000001003` | Complete 18-checkpoint body, punctuation and final PDF URL, lifecycle, service IDs, previous and new states, original creation, display and edit times. The published postmortem links to a chart. Neither the PDF nor the image bytes appear in the capture. |
| `nm0000000002` | The verifying update crosses the 1 November clock change. The local start is 00:50 at UTC−04:00 and the local end is 01:35 at UTC−05:00. The window lasts 105 minutes. |
| `nc0000000012` | The October uptime response records 3,651 seconds of major outage, zero seconds of partial outage and its own returned percentage. An operator corrected that measurement on the source page. No October incident supplies those seconds. |
| `ns0000000101`, `ns0000000120` | An active SMS subscription scoped to two services and an active whole-page webhook with a separate contact address. Neither requires another confirmation after the move. |
| `ns0000000130`, `ns0000000141`, `ns0000000148` | First unconfirmed, quarantined and unsubscribed IDs. Each must remain ineligible for delivery. |

The uptime API returns one percentage and outage durations for the requested range. Operators can edit historical downtime directly. Deriving downtime entirely from incident messages would lose such corrections. The API limits a query to six calendar months. A source range supplies no exact outage onset or end within that range. [Statuspage component uptime API](https://developer.statuspage.io/#operation/getPagesPageIdComponentsComponentIdUptime) · [Atlassian uptime showcase and historical editing](https://support.atlassian.com/statuspage/docs/display-historical-uptime-of-components/)

## What carries from the saved responses

The table covers the fields in this capture. The import journal holds source IDs and the reviewed response history under Lamp’s custody and erasure rules. A reference to an externally hosted file carries its URL only. All timestamps below refer to the same instants as the source, including timestamps on either side of a daylight-saving change.

| Entity | Source fields | Destination and transformation |
| --- | --- | --- |
| Page identity and presentation | `id`, `created_at`, `updated_at`, `name`, `page_description`, `headline`, `time_zone` | The existing primary page takes the source name, tagline and IANA zone. The description supplies the tagline when both fields exist. A separate headline and the source ID and audit timestamps remain in source evidence. |
| Page colors and links | `css_link_color`, `css_body_background_color`, `css_font_color`, `css_greens`, `css_yellows`, `css_oranges`, `css_blues`, `css_reds`, `url`, `support_url` | Valid accessible colors become native theme colors. Link color also supplies the accent. The website becomes a header link and the support address a footer contact. |
| Other page colors and account information | `css_light_font_color`, `css_border_color`, `css_graph_color`, `css_no_data`, `activity_score`, `twitter_username`, `city`, `state`, `country` | The saved page keeps these values. Lamp has no corresponding palette slots, provider analytics, connected account or business-location fields. |
| Page discovery and access | `hidden_from_search`, `viewers_must_be_team_members`, `ip_restrictions`, `page-access-groups.json` | The search setting asks crawlers to avoid indexing the public HTML. Move in checks the audience controls before planning. A restricted page requires the same access control at its destination and is refused at the public door. |
| Branding and operating settings | `branding`, `favicon_logo`, `transactional_logo`, `hero_cover`, `email_logo`, `twitter_logo`, `subdomain`, `domain`, `notifications_from_email`, `notifications_email_footer`, `allow_page_subscribers`, `allow_incident_subscribers`, `allow_email_subscribers`, `allow_sms_subscribers`, `allow_webhook_subscribers`, `allow_rss_atom_feeds` | Email footer text carries. Hosted logos and template assets, remote-domain ownership, sender verification, source signup and feed switches stay with their respective systems. The dry run names source-only fields. The operator's configured Lamp delivery and public channels determine future service. |
| Incident | `id`, `page_id`, `name`, `status`, `impact`, `impact_override`, `components`, `created_at`, `updated_at`, `monitoring_at`, `resolved_at`, `shortlink` | Identity links the public source ID and native incident. Names, lifecycle, effective impact, component association, creation, edit and resolution times carry. Lamp's compatible read derives monitoring time from the monitoring update. The source's effective severity supplies the native impact override. Source shortlink paths can redirect on a hostname the operator controls. The old host needs its own redirect. An incident explicitly opened for the whole page keeps its empty component list. For an unresolved page-wide incident, the dry run explains that Lamp requires the owner to attach a component before publishing its next update. |
| Incident updates | `incident_updates`, `incident_updates[].id`, `incident_id`, `status`, `body`, `display_at`, `created_at`, `updated_at`, `affected_components[].code/name/old_status/new_status`, `deliver_notifications` | Each message keeps its owning incident, lifecycle, full wording, display instant, creation and edit instants. A component change retains its service and the two states. Status names map to Lamp's vocabulary. Historical delivery instructions generate no sends. |
| Incident evidence | `metadata`, `incident_impacts`, `reminder_intervals`, `postmortem_body`, `postmortem_published_at`, `postmortem_body_last_updated_at`, `postmortem_ignored`, `postmortem_notified_subscribers`, `postmortem_notified_twitter` | The published postmortem becomes a Lamp report at publication time. Rich text becomes readable text carrying link labels and URLs. Structured incident metadata remains in source evidence. Remote attachment bytes are outside the API responses. |
| Scheduled maintenance | Incident identity, title, timestamps, status, components and shortlink as above, plus `scheduled_for`, `scheduled_until`, `scheduled_auto_in_progress`, `scheduled_auto_completed` | Each distinct window keeps its schedule, component scope, start and completion automation, completion time and original maintenance messages. A Verifying message keeps that label. Lamp uses In progress for a currently verifying window. Duplicate windows from the incidents and scheduled collections describe one history. |
| Maintenance updates | Same update fields as incidents, including `affected_components`, three timestamps and `deliver_notifications` | An imported update has its own body, display time, saved creation/edit times and source component changes. Import writes retroactive history. Customer notices and past delivery jobs are never replayed. |
| Maintenance source switches | `scheduled_remind_prior`, `scheduled_reminded_at`, `auto_transition_deliver_notifications_at_start`, `auto_transition_deliver_notifications_at_end`, `auto_transition_to_maintenance_state`, `auto_transition_to_operational_state` | These run-time options are independent of the start/complete clock switches. Native maintenance and reminder behavior determines future transitions. The original switches remain in the saved response. |
| Component groups | `id`, `page_id`, `name`, `description`, `position`, `components[]`, `created_at`, `updated_at` | IDs join the group definition to its heading and children. Lamp preserves the group description, source timestamps, membership and relative display order. The separate `group:true` component representation refers to that same heading. Group state follows visible child states. |
| Components | `id`, `page_id`, `group_id`, `group`, `name`, `description`, `position`, `status`, `only_show_if_degraded`, `showcase`, `automation_email`, `start_date`, `created_at`, `updated_at` | Native components retain names, descriptions, membership, ordering, conditional visibility, uptime start date and timestamps. The public display honors uptime showcase. Current state uses the imported incident/maintenance evidence. A stronger unexplained source state becomes a standing claim at import time. Conflicting evidence is reported. |
| Uptime | `id`, `name`, `range_start`, `range_end`, `uptime_percentage`, `major_outage`, `partial_outage`, `warnings`, `related_events` | Source ID joins each measurement to its component. Owner history and the public uptime view show the source's inclusive range, percentage and exact outage seconds. Repeated months remain distinct. Query warnings and related incident IDs remain available in operator history. Customer views show the measured figures when uptime is visible. |
| Subscriber address | `id`, `mode`, `email`, `phone_number`, `display_phone_number`, `phone_country`, `endpoint` | Identity is stable per source record. Email becomes a normalized email destination. SMS follows Lamp’s destination checks. The source phone, display number and country must agree. Enable the destination countries in Lamp’s SMS settings before importing active or pending subscriptions there. Historical opt-outs stay inactive even for disabled countries or missing component selections. A missing selection never creates whole-page consent. A webhook keeps its endpoint and separate contact email. Original phone display punctuation is source-only. |
| Subscriber relationship | `components[]`, `created_at`, source state cohort, `quarantined_at`, `purge_at`, `skip_confirmation_notification`, `obfuscated_channel_name`, `workspace_name`, `page_access_user_id` | An audience-scoped subscriber cannot move to a public page with the same access and is reported as skipped. An empty selection follows the whole page. A populated selection follows those component IDs. The original joined time carries to active and deactivated records. Pending records keep their source joined time in the journal and begin Lamp’s 72-hour pending lifetime at import. Active, unconfirmed, quarantined and unsubscribed rows become active, pending, deactivated for quarantine and deactivated for unsubscribe respectively. Quarantine supplies its source timestamp. The provider's purge deadline is evidence of its own retention schedule. Nobody receives an invitation or confirmation from the import. |

The receipt also identifies populated provider-only fields on each record. Component automation email addresses belong to Statuspage. Per-update delivery and social fields, including `custom_tweet`, `tweet_id`, `twitter_updated_at` and `wants_twitter_update`, describe past delivery. Incident impacts, reminder intervals and postmortem notification flags stay in the saved source. Subscriber display labels, workspace names and provider purge schedules stay there too. The receipt lists the field names without their contents.

## Run the local trial

After starting the checkout with `rer dev`, run the same owner workflow that accepts the company's files.

```sh
node scripts/move-in-statuspage.mjs --responses tests/fixtures/statuspage/nacre
```

Review the counts, IDs and reasons in the dry run. Supply its fingerprint to apply that plan. If the checkout already has company data, take the local restore point described in [Run locally](../RUN-LOCALLY.md) before applying.

```sh
node scripts/move-in-statuspage.mjs --responses tests/fixtures/statuspage/nacre --apply "$reviewed_fingerprint"
```

Compare the returned job with a repeat of the same capture. In Lamp, check Settings, Components, Incidents, Maintenance and Subscribers as the owner, then read the public page and its history signed out. The trial uses saved responses and a local owner session. Source credentials and delivery-provider access are unnecessary.
