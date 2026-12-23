# Alerts from monitoring tools

Open **Settings → Connected tools** and choose a tool under **Connect a tool**: Uptime, PagerDuty,
Datadog, UptimeRobot, Better Stack, Pingdom, Alertmanager, Grafana, or
**Another tool** for any tool that posts JSON. Only that tool's form opens. It
asks only for what the tool needs, and Lamp makes the key the tool posts with.
Presets can carry the key in the address Lamp shows once; copy that address into
the tool before you close the form. **Another tool** uses an address plus a
separate bearer token, or an HMAC signature. A connected tool then shows as one row with its state, **Edit**
and **Remove**. Edits save as you make them. A key or secret changes only through
its own button. **Remove** asks once; the tool's address stops working and its
alert log is erased, while its drafts stay.

The address is on the hostname you sign in on, so alerts keep arriving when your
status page's own hostname moves to another service. The same path on the status
page's hostname works too, so an address copied from an earlier version needs no
change while that hostname leads to Lamp. Before you move it away, replace such an
address with the one Lamp shows now.

**Recent alerts** appears once something has arrived. It lists what each tool
sent, accepted or refused with the reason. Payloads and keys are never shown.

An accepted firing alert creates or updates a draft incident. It does not change
the public page. Review the draft and publish a customer update when you are
ready. A recovery closes the matching draft only when the incident has never
been published; a published incident keeps its lifecycle.

## Owner-approved automatic changes

Open **Settings → Connected tools → Alert rules** to choose what one source may do to
one component. **Draft** keeps alerts private. **Claim** changes only the
component state and sends no subscriber update. Lamp emails your operators when
it does, so that someone can publish one. **Claim and publish** uses a
saved, operator-written incident template, its saved recovery wording and its
selected notification channels. Alert payload text never becomes public wording.

Each rule has a **Firing delay (seconds)** and a **Recovery hold (seconds)**.
New rules wait two minutes before claiming and hold recovery for five minutes.
A recovery during the firing delay cancels the change. Refiring during the
recovery hold keeps the existing claim instead of briefly showing recovery.
Set either value to zero for an immediate transition. The saved approval and
later edits appear in the audit log.

An alert that begins while its component is in announced maintenance is held back
from customers, who already know about the work. Lamp keeps it as a private draft
and emails your operators, so you can publish if it is a different problem. If the
alert is still firing when the work completes, the rule acts after its firing delay.

When a person resolves an incident that a rule published, their words stay the
last ones. The monitor's later recovery publishes nothing, also when they have
reopened the incident; the private timeline notes it. After interim updates
from a person, the rule still publishes its recovery.

Under **Active automatic changes**, **Undo** releases that change's claim and
restores the component state derived from the remaining claims. Earlier public
updates, component history and the causing alert remain in the record. The
incident's internal notes and audit log identify the operator who undid it.
Repeated delivery of the same firing cannot reverse that Undo; a later recovered
and newly firing alert can start a fresh episode.

## Datadog, UptimeRobot, Better Stack and Pingdom

Choose the component the tool's alerts belong to and connect. Lamp shows the
address, with its key, and for Datadog and UptimeRobot the body to paste. Each
preset reads its tool's documented alert payload and uses a deduplication key to
keep repeated alerts on the same unresolved incident.

Better Stack sends the incidents of every monitor in the account to each of its
incident webhooks. With more than one component, connect Better Stack once per
component and list that component's monitors under **Monitor names**, exactly as
Better Stack names them. Each connection then ignores the other monitors and lists
what it ignored as Rejected under Recent alerts. In Better Stack, add one incident
webhook for each address.

## Prometheus Alertmanager and Grafana Alerting

Add one row per component with the labels that identify it, such as
`service="api", region="us-east"`. Every label in a row must match exactly; any
matching row attaches its component. Connect, then use the address Lamp shows:
in Alertmanager as a `webhook_configs` url with `send_resolved: true` (version 4
payloads), in Grafana as a Webhook contact point with its default payload
(version 1). The key in the address replaces an Authorization header; a
`Bearer` token header is also accepted.

Each alert group becomes one private draft incident, even when it affects
several components; repeats of the same alert update it instead of opening
another. Alerts that no row matches are refused and listed under Recent alerts.
The draft closes by itself only when every alert in the group has recovered and
nothing was published.

## Uptime

Choose **Uptime** and **Make the Uptime address**; there is nothing to type. In
Uptime, open **Settings › Alerts**, choose **Add destination** and the type
**Webhook**, paste that address and keep the default signed JSON. Uptime's own signing secret is not needed in Lamp: the address
carries a key Lamp made, which Uptime stores with its other destination
credentials. Lamp refuses a request without that key, or whose
`X-Lamp-Timestamp` is missing or more than five minutes off, with 401.

Uptime names each monitor in its events. The first alert from a monitor is
refused as not picked yet, and the monitor appears in the Uptime form by name.
Pick the component it feeds; from then on its confirmed failures open private
drafts on that component and its recoveries close drafts that were never
published. Leave a monitor on **Not on your page** to keep its alerts out.
If you publish one of those drafts, a recovery leaves its states as they are.
Publish an update that sets the component to Operational, or resolve it.
Uptime's **Send test** is listed here as **Test received** and shows as accepted in
Uptime. Only alerts open drafts.
Accepted evidence stays in the private incident brief, including supplied
vantages, error category and confirmed failure time. Older envelopes without
that optional context say it was not supplied. Slow-response events are
refused with that reason: only outages open drafts.

A published incident stays open while any monitor on a component it names
still fails, even when that failure opened a separate draft. The person who
closes it sooner gives a reason. An incident that an alert rule published
keeps the recovery its owner approved.

The company's agent can do both steps without anyone signing in, on the
Business grant of an owner or admin. `lamp.alerts.connect_uptime` makes the
source with a key the agent made (32 random bytes, base64url) and, given the
monitor IDs from `uptime.monitors.list`, picks each monitor's component up
front; it returns `address_base`, and the Uptime address is `address_base`, a
slash and that key. Lamp keeps only the key's hash. Uptime's
`uptime.destinations.connect_lamp` then adds the address there. When an alert
arrives, the agent finds its private draft with `lamp.incidents.drafts`.

To [check one component’s Uptime routes](agents.md#which-uptime-monitors-are-mapped-to-checkout)
before publication or degradation, use `lamp.alerts.uptime_monitors` with
the component ID. This requires `lamp:read` and native read access to both
components and alert sources. Keep each source ID with its monitor ID.
The lookup shows current configuration only and leaves public status unchanged.

Any operator who can read alert sources can delegate `lamp:read` to
inventory one source privately with `lamp.alerts.list_uptime_mappings`.
Give the agent the exact source ID. A publish-only client needs explicit
read consent to list. Connecting, editing and replacing still require an
owner or admin with `lamp:publish`.

For more than 200 monitors, keep the same source and address. After
reading all pages, add or change up to 200 picks at a time with
`lamp.alerts.patch_uptime_monitors`.
A null component ID removes one pick. Other monitors keep their routes.

The form saves a **complete list** of up to 200 picks. Close it before
the agent starts editing. Above 200, the form shows the picks read-only.
You can still change the address. Use [incremental edits](agents.md#maintain-one-uptime-source)
for larger lists. The older `lamp.alerts.map_uptime_monitors` tool replaces
the entire list even on a large source. Every omitted monitor stops routing.

A connection made before Uptime paired by picking keeps its HMAC signing secret,
verified over `timestamp.body` (unpadded base64url) with the same five-minute
window, and its monitors keep their mappings.

## PagerDuty

Choose **PagerDuty**, add a row for each component with the PagerDuty service
name, ID, or both, and connect. Values must match exactly, including case; when
both are given, both must match, and every matching row attaches its component.
Lamp then shows the address. In PagerDuty, add a
[v3 webhook subscription](https://docs.pagerduty.com/integrations/webhooks#add-a-v3-webhook-subscription-on-the-generic-webhooks-page)
with that address for `incident.triggered`, `incident.acknowledged`,
`incident.escalated` and `incident.resolved`. PagerDuty makes the signing
secret: paste it into **PagerDuty signing secret** and choose **Save secret**.
Until then Lamp refuses every inbound event.

Lamp follows [PagerDuty's signature verification](https://docs.pagerduty.com/developer/verifying-webhook-signatures):
it verifies HMAC-SHA256 hex over the exact raw request body, accepting any
matching comma-separated `v1` signature through constant-time comparison.
An invalid signature returns 401 and records nothing. Signed unsupported
or unmapped events appear in Recent alerts. Triggered events create private
drafts; acknowledgments and escalations add their event times to the incident
brief and its cited report timeline. Repeated events remain linked to the same
incident. Resolution records recovery and closes a draft only if nothing has
been published. Published incidents still need an operator's resolution update.

To post what customers were told back to responders, open **Send your updates
back to PagerDuty** and save a REST API key that can create incident notes.
**PagerDuty user email** is optional: it defaults to the Lamp source owner's
email. That address must be a valid user in the PagerDuty account because the
[create-note API requires a `From` header](https://docs.pagerduty.com/developer/api/reference/rest/incidents/create-incident-note).
The key and email are encrypted with AES-GCM and stay hidden after saving.

With a connected key, each publication makes at most one note request per
linked PagerDuty incident containing the published text and permalink. The
only destination is `https://api.pagerduty.com/incidents/:id/notes`, and Lamp
refuses redirects. Note failures appear in Recent alerts and never block
publication. With no key, no request is sent and signed inbound events still
work. Archives exclude the sealed note credential; after restore the row says
**Notes need a new key** until you save a replacement. Local test receipts
establish the protocol behavior; connecting and checking a real PagerDuty
account is installation acceptance.

## Another tool

Name the tool and choose how it proves itself: a token Lamp makes, sent as
`Authorization: Bearer <token>`, or an HMAC signature. For a signature, paste
the tool's own signing secret, or leave it empty and Lamp makes one. Lamp
checks the HMAC-SHA256 of `timestamp.body` in the signature header (unpadded
base64url) and an ISO time in the timestamp header, within five minutes.

For a bearer token, **Connect** shows a ready-to-send curl request with your real
address, token and configured payload. Copy it before closing the form: the token
is shown only once. The following example uses the default payload; replace the
example address and `YOUR_TOKEN` with the values from Connect, or copy its complete
request:

```sh
curl --request POST 'https://lamp.example.com/api/intake/SOURCE_ID' \
  --header 'Authorization: Bearer YOUR_TOKEN' \
  --header 'Content-Type: application/json' \
  --data-raw '{
  "alert": {
    "state": "firing",
    "title": "First alert from your monitoring tool",
    "id": "lamp-first-alert"
  }
}'
```

**Payload fields** maps your JSON to the values Lamp reads:

- **Alert ID path** defaults to `$.alert.id`. Keep the same ID for
  deliveries about the same unresolved alert so they attach to one incident.
- **Title path** defaults to `$.alert.title`. Its text names the private draft.
- **State path** defaults to `$.alert.state`. A value exactly matching
  **Recovered value** (`recovered` by default) records recovery; other values mean
  firing.

If you change the mappings, the request shown after Connect reflects those
configured paths. A request whose payload lacks the deduplication path returns
400 and is listed under Recent alerts. An accepted alert stays private until you
review the draft and publish a customer update to the public page.

If you did not keep the token, open the connected tool's **Edit → New token →
Make a new token**. The current token stops working immediately. Copy the new
token and request while they are shown, and update the sending tool.

## Public performance charts

In a component's settings, use **Public performance metrics** to add a management-API
series or a Prometheus query, or choose a connected Datadog, New Relic or Pingdom
preset or a paired Uptime monitor. Connect those presets in Alerts first, then
choose them in the component's metric feed list. A page can show ten metrics in
total.

Give each chart a public name and unit. For a pull feed, save a read-only key with
**Save read-only key**. Datadog also needs an application key scoped to metric
queries. New Relic takes an account ID and a query such as
`SELECT average(duration) AS value FROM Transaction`; Lamp supplies the time range
and minute interval. Pingdom takes its numeric check ID and reports milliseconds.
Prometheus takes a public HTTPS endpoint and one numeric range-query series.
Provider redirects and private destinations are refused. Keys are sealed, never
shown again, and excluded from backups; reconnect them after a restore.

New Relic's workflow template includes `entityNames` from the documented
[`entitiesData.names` workflow variable](https://docs.newrelic.com/docs/alerts/get-notified/custom-variables-alert-event-workflows/).
Its **Entity names** choice maps the listed names to the source's selected
component. Leave it empty to attach all workflow issues to that component.

A pushed series uses the displayed `/api/app/metrics/<id>/points` address with an
operator session and the same-origin protections as the operator management API.
Token authentication remains API-001's obligation. POST
`{"points":[{"at":1792800000000,"value":42}]}` with `at` at the start of a UTC
minute in epoch milliseconds. Each value is that minute's aggregate, and replacing
a minute is idempotent. Only the last day's minute aggregates are accepted.

A metric's first data, a reset to no data and a source going stale or resuming
republish the page at once. Later points appear at the page's next five-minute
refresh, so a feed pushed every minute never rebuilds the whole page each minute.

Lamp keeps minute aggregates for one day, hourly aggregates for thirty days and
daily aggregates for ninety days. Charts are inline SVG and readable without
script. Missing minutes split the line; a stopped source states when it last
reported. Uptime contributes only response times its verified events actually
carry, never inferred samples between incidents.
