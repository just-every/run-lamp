# Move in from another status page

Lamp can bring components, incident history, scheduled maintenance and subscribers
into your page. Active Statuspage email, SMS and webhook subscriptions keep their
component choices. The move sends nothing and requires no new confirmation.

After building the candidate, `pnpm sorry:receipt --capture /unchanged/capture --key-file /private/test.pem --out /new/output` (reading the request metadata from `/unchanged/capture.metadata.json`) verifies a public capture in a disposable test installation and signs its receipt; reviewed receipts live in `docs/receipts/` and their public keys belong only in the consumer's test trust store.

## Common workflow

1. Sign in and open **Settings → Move in** (`/app/move-in`). Choose the matching
   source in the **Source** menu; its source-specific instructions are below.
2. Enter the source page ID and API key or token where supported, or upload saved provider JSON.
   Credential reads use fixed provider origins and `GET` requests only. Keys are
   used for that read, are not stored, and are not forwarded through redirects.
   Sorry's authenticated export runs locally as described below; its key never
   enters Lamp's Worker. For saved Sorry responses, choose the subscriber
   mode before review. To keep the list out of mail delivery, choose
   **Keep email preferences inactive**. This still applies the whole source
   and can replace components and history. To preserve an existing public
   import, use the [subscriber-only procedure](#subscriber-only-sorry-batches).
3. Choose **Run dry run**. Nothing has been written. Review the read, imported,
   changed, skipped and refused counts and the reason for every non-imported row.
   You can download the exact responses read and use those saved files later.
4. Check the review box and choose **Import**. Large imports may pause in batches;
   choose **Continue** until the job is complete. This does not send mail.
5. Open **Settings → Cutover** (`/app/cutover`). Before import it shows proposed
   destinations; after import it shows surviving records. Review the first 25 old
   public addresses, the total address count, unavailable links, reader gaps and
   how many subscribers came across and how many remain inactive.
   Read the new page itself before you move its name: **View your new page** on
   Overview opens it on the hostname you sign in on, for people signed in to Lamp.
   Until the name moves, Overview says that it still leads to another page.
6. Point a hostname you control to Lamp using [the custom-domain guide](domains.md),
   or keep the deployment's default public address. Select that public origin in
   Cutover. Selecting it records your choice; it does not check DNS.
7. After switching, use **Check opens** for the listed links. These checks run in
   your browser without cookies or credentials, follow redirects and confirm a
   successful HTML page at the exact Lamp destination. A network, CORS or browser
   access error does not prove that a link works or that it is broken.
8. For active subscriptions, switch off the old page's email updates once
   Lamp serves your hostname. For inactive Sorry intake, decide how to
   continue email updates before retiring the old service. Update old links,
   feeds, widgets and API readers before retiring it.

Move in, `rer` and Business imports share one import door. **Run dry run**
uploads the saved responses, unchanged, as one JSON envelope (`source`, `files`
and the form's `pageId`, `publicAccessAcknowledged`, `publicUrl` and, for
saved authenticated Sorry responses, optional `subscriberMode`) to the
door's owner surface, `/api/operator/import/*`, as the signed-in owner, and
shows the door's plan; a key or public page is first read into saved responses
(`POST /api/app/statuspage-import/fetch`, which writes nothing). **Import**
applies exactly the fingerprint you reviewed, in bounded steps. A later import
of the same source is that import's catch-up (see below), and selecting the same
files again reads as already imported. A new dry run replaces one you did not
import. Importing again a source whose import you undid uploads it afresh,
apart from records that undo kept because you changed them in Lamp (see
[Repeat, undo and full-install restore](#repeat-undo-and-full-install-restore)).
A dry run plans the page as it is at that moment and imports for 30 minutes;
after that **Import** answers "This dry run has expired. Run the dry run again."
and changes nothing. **Your imports** lists your imports ("approved by") and Business imports
("approved via Business by") together; undo the newest import of a source first.
Imports made before the door keep their own read, Continue and Undo.

## See what Lamp would have done

Before you switch, your agent can
[run Lamp over your old page's history](agents.md#compare-lamp-with-the-old-status-page).
Open **Settings → Move in → What Lamp would have done with your old page's
history** (`/app/dry-run`) to compare the notices in that history with what
Lamp would show. Read the old page's reported counts or estimates alongside
the eligible page subscriptions for each notice. Missing channel counts are
unknown. An import does not keep reminders, earlier windows or which notices
were quiet, so give your agent the old page's own export too.

Matching totals cannot show whether the same people would receive the
messages. A person can use more than one channel. Before retiring a notice
script, check its recipients, corrections and off-page messages separately.
The replay excludes direct incident follows and cannot verify delivery.
Clearing page channels can still leave incident followers eligible. A sending
pause covers both groups while active.

Nothing is published and nobody is told. This is separate from the dry run of an
import, which shows the records an import would bring. Only owners and admins can
open the page. It opens on the newest run, and each run keeps its own link.
When you correct the history, ask the agent to run it again. Earlier reports
keep their original counts. Where an old report combined counts into an
unverifiable verdict, Lamp shows the saved notices with that limit explained.

## From setup, without a key

When setup finds the Statuspage, Instatus or Better Stack page your site links to
(or one at `status.<your domain>` that names your site), **Bring its incident history too** reads that
page's public feeds once more, keyless, and imports them through the same door:
Statuspage's `/api/v2/summary.json` and `/api/v2/incidents.json` (its 50 newest
incidents), Instatus's `/summary.json`, `/v2/components.json` and `/history.atom`,
and Better Stack's `/index.json` and `/feed`. The envelope's `files` are those
responses, and `components` lists the components you kept at setup, by the page's
own IDs, with your names. Only resolved incidents come, including those marked
postmortem on Statuspage. Updates keep their original times. Open incidents,
maintenance and subscribers stay behind. Lamp uses the component states in
Statuspage updates and in reports a Better Stack page still shows. Otherwise it
names the listed components without changing their history. Services start
Operational, shown as **Working** on the page.
This is a snapshot. Lamp sends no notices and does not follow later changes.

For new public Statuspage imports, Lamp checks the incident and its updates
against the services on the source page before applying your choices. A notice
with no service, or only retired services, appears page-wide in visitor **History**.
Lamp shows former names under **Who is affected** when the public feed supplies
them. Long lists can be shortened to fit that field. Lamp does not recreate
those services. An incident that names only current services you left out stays
off the public page. You may still see it privately if only its updates named
those services.

Upgrading does not make previously hidden incidents public, undo an import or
read the source again. To see the new behavior without disturbing your records,
try a fresh local installation. Imported history owes no report until a live
publication in Lamp makes the usual [report rules](incidents-and-updates.md) apply.

**Your imports** lists the import. [Undo](#repeat-undo-and-full-install-restore) is a separate decision.
A full Move in of the same page later, with its key or saved responses, is that
import's catch-up (see below): the history it brought is replaced in place unless
you changed it in Lamp, nothing it holds is imported again, and what setup did not
bring (maintenance, subscribers, the components you left out) is added without
notifying anyone.

Deleting a subscriber, and the expiry of an unconfirmed one, also erases
that address from import custody: its imported record becomes an erased entry,
and the door's retained uploads and plan snapshots, which hold whole exports, are
withdrawn. Earlier imports still undo, but Lamp can no longer catch up with that
source: it has nothing left to compare a new export with. An export that still
holds the erased subscriber is refused as well (`source_erased`). So finish the
catch-ups of a move before deleting anyone an export names. A Statuspage export with
unconfirmed sign-ups reaches that point 72 hours after its import: bring the last
changes over before then. Someone deleted returns only by subscribing again, or
through a CSV and a new confirmation.

Cutover lists the first 25 public addresses. A live check covers only the rows
shown there; it does not validate the rest of the total automatically. A hostname
switch affects the address you control. It does not transfer or control a
provider-owned shortlink host, so keep its redirect active or update links that
still use that host.

## What saved API responses means

These are `.json` files containing the records your old provider returned when
its API was asked for components, incidents or subscribers. They are not
screenshots, CSV exports or a browser's saved public web page. Upload the files
unchanged and together; Lamp reads them without using an API key. Instatus also
needs the page ID so it can select the right page from those files.

If you have no such files, use the source account/API option in Move in, or ask
the person managing your old status page to capture them using the provider
instructions below. **Download these saved responses** after a dry run also gives you
files you can use for a later saved-response import. Keep them private: subscriber
files can contain personal information. Do not put them in Git.

The filename lists below are for the person collecting those responses.
A provider may return a long list in several **pages**. Save every page in order:
the first has the base filename, the second adds `-2`, the third `-3`, and so on.
For example, a list requested in groups of 100 is complete only when a response
has fewer than 100 records, including an empty response. Include that final
response too; do not rename or edit records inside the files. A missing file or
page can leave history or subscribers out, so resolve dry-run refusals before
importing.

## What carries over

Subject to the selected source's documented fields and the dry-run report:

| Source data | Lamp result |
| --- | --- |
| Component groups and components | Native groups and components; supported names, descriptions, ordering and relationships are retained. |
| Incidents and supplied updates | Native incident history at the source times the reader supports; notifications are not replayed. |
| Scheduled maintenance | Native maintenance windows and source-specific history where supported; a window already over is imported as completed. A Statuspage window that never started and does not start by itself stays Scheduled, as it is there; complete or cancel it in Lamp. |
| Email subscribers | Eligible subscribers keep their component choices and receive later updates by default. Inactive Sorry intake stores preferences privately with delivery off. |
| Statuspage SMS and webhooks | SMS uses the international phone number. Webhooks use the public HTTPS endpoint, contact email and Statuspage payload format. |
| Statuspage subscriber states | The source listing establishes active, unconfirmed, quarantined or unsubscribed status. Lamp shows active, pending or deactivated, with a reason for deactivation. |
| Other channels | The report identifies each unsupported source row and its channel. |

The sources do not expose identical fields. Each source section and the dry run
name omitted, changed, skipped or refused records; relevant source-specific
defaults are described below.

Dry runs, import, **Continue**, job reads, re-running an import, undo and Cutover
checks send no mail or trigger customer notices for imported history. Imported
history appears on the public page. The move itself sends no mail.
By default, email subscribers arrive subscribed and get your next update like any other
subscriber, with a working unsubscribe link in every email. The Statuspage reader also retains unconfirmed and former subscribers as inactive
records. Other providers have their own consent rules, detailed below. The **Subscribers by channel** table in
the dry run and the import names, for each channel the source rows had, how many
were read, came across subscribed, stayed inactive or could not be carried. A
Business import's dry run answers the same counts as `subscriberChannels`.

For an authenticated Sorry export, **Subscriber breakdown** counts each source
record once. Mapped, inactive, suppressed, unsupported, duplicate and unresolved rows add
up to the original total. A second channel does not add a subscriber. Expand
**View component choices** to check selections by source component ID. A parent
selection includes its children. An explicit empty selection means all components.
Leave opt-outs in place and resolve conflicting choices at the source before
reviewing another export.

After import, open **Your imports → View report** in Move in to check the
current Lamp records against the reviewed choices. The Business plan and
reconcile responses expose the same address-free `subscriberReconciliation`
breakdown. A completed job checks the journal, address, expected state and exact component
set. An erased record stays in the suppressed count. The channel and field
tables describe the original review. Check relay acceptance and delivery
independently before switching.

On Managed hosting the platform's mail relay sends subscriber updates and holds
who may be mailed. Until the relay accepts a carried list as subscribed, an
update to a carried subscriber the relay has not confirmed is recorded as
suppressed and goes nowhere; Lamp keeps the subscription and sends it as soon as
the relay accepts the address.

An import made by a Lamp before 1.11.63 keeps its subscribers as that version
left them: held for cutover (deleted 30 days after that import's review time, as
before) or pending the invitation it offered (deleted at its 72-hour deadline).
To bring them across subscribed, undo that import under **Your imports** and
import the same saved responses again. That works only when the undo removed
everything the import made: if it kept a record (a component changed or cited in
Lamp since, or a subscriber who confirmed), the new dry run is refused and names
it, and held subscribers are then deleted at their 30-day mark.

Lamp serves its native public JSON at `/api/public/status`. It does not provide a
provider-shaped JSON compatibility API by default. Cutover lists the selected
source's unsupported API and feed paths. Replace old feed subscriptions with
Lamp's `/feed.atom`; replace source widgets with `/widget.js` and configure the
allowed widget origins in Settings. A source widget keeps calling its old host or
stops working when that host is removed.

## Repeat, undo and full-install restore

Repeating an identical import while its prior job is present is an idempotent
no-op. After a successful undo, the source can be imported again. A record the
undo kept because you changed it stays as you left it: a dry run that names it is
refused and names it, so leave it out of the saved responses to import the rest.
Once you delete a kept component, group or incident in Lamp, the next dry run brings
it in again as a new record; a deleted incident stays deleted, with its reason. For
Sorry, leave the record out.

The dry run of a later copy from Statuspage, Instatus or Better Stack starts with
**Who joined and who left since the last import**. It lists for the Owner, by address:

- who joined there: the import subscribes them here;
- who left there: the import stops them here;
- who is subscribed there but left in Lamp: they stay off here, so take them off the
  old list if you go back to it;
- who is subscribed in Lamp but not there, and the components they chose: they stay on
  here, so add them there with the same choice if you go back.

A list saved before somebody left still names them. Once a copy has shown Lamp that they
left, a later copy of that older list does not subscribe them again, also after an undo and
also when Lamp never had them, and the dry run says so beside their record. Subscribing again at the old service counts when it
is newer than the stop: a new record there or, in a Statuspage subscriber file, a later
confirmation. After you undo every import of a service, whoever stopped stays stopped
whatever its next list says; they can subscribe again on your page.

When nothing changed at the old service, the dry run says **Already imported** and
still shows who joined or left in Lamp. A Statuspage upload can leave people out, so
its lists name only people it holds. The
agent gets the four numbers (`sinceLastImport`) and no address.

**Undo** under
**Your imports** is conditional: it removes rows created by that import only
when their expected values are still present. Rows changed since import and
confirmed subscribers stay, with their reason shown. Aliases stay for surviving
imported incidents or maintenance and are removed when the imported target is
removed. Undo sends no mail. A subscriber who was already sent an update from Lamp
stays subscribed: before you go back, turn on **Send nothing to subscribers** or delete
them under Subscribers.

An undo subscribes nobody who stopped news. It does not matter who stopped it: the
person, the old service, you, an agent or a failing address. Their record stays under
Subscribers as stopped, so that no later copy takes them for new. **Your imports** says
beside each import how many people stay stopped if you undo it, and the result says it
again; an agent reads the same number with `--undo PLAN_ID --preview`, which undoes
nothing. Somebody who subscribes again on your page is subscribed. People a copy
itself brought as already stopped go with that copy, and an older list does not
subscribe them afterwards.

That includes a mistake: whoever a wrong or incomplete list stopped stays stopped when
you undo it. Read who left in the dry run before you copy a list.

Moving from another Lamp page? Download your page data from **Settings → Export and restore** there and
restore the file on the new page; see [Backups and recovery](backups-and-recovery.md#export-your-page-data-from-the-app).

Undo applies to one move-in job; it is not a full installation restore. To
restore a complete Lamp installation from an archive, follow [Backups and
recovery](backups-and-recovery.md). Full restore has its own archive and
empty-destination requirements.

## Let your agent bring it in

Once Lamp is linked to your Business, your agent can load your records and your
subscriber list. Nothing else has to be turned on, in Lamp or where it is deployed.

1. The owner opens the signed link from the Business, and Lamp is linked. This works
   the same on a `workers.dev` address and on your own domain.
2. The agent asks the Business to look at Lamp again with `app.verify_owner`. The
   answer says that imports are open.
3. The agent imports: through the Business, or with the commands for
   [Statuspage](#statuspage) and [Sorry](#let-the-agent-bring-it-in) below.

Loading a subscriber list sends nobody an email.

The owner can turn this off on Lamp's **Agents** page (`/agents`), under **Records
coming in**, and turn it back on there. While it is off, Lamp refuses the import and
tells the agent who can open it and where. An earlier import can still be undone.
Pausing agents, or ending the link with the Business, stops imports as well. The
owner's own Move in keeps working in every case.

If Lamp answers that `RER_IMPORT_DOOR=off` is set where it is deployed, nobody in Lamp
can open imports. An earlier deploy may have written that setting. Whoever deploys Lamp
sets `RER_IMPORT_DOOR=on` in the private hosting input file and runs the standard
`rer deploy`, which [leaves your addresses as they are](deployment-reference.md#update-an-existing-installation-in-place).

## Statuspage

Use the agent sign-in from the checkout that deployed the approved Lamp
installation. The one-use credential goes straight from rer to the command.
The command stages the files, previews the exact import and applies that plan.

```sh
rer signin --as operator --json | node scripts/move-in-statuspage.mjs \
  --responses /path/to/statuspage-responses --subscriber-export "/path/to/Statuspage subscribers.csv"
```

Add `--preview` to stop after the dry run. The output counts every kind of record
and lists under `notCarried` each record that stays behind, with its Statuspage ID
and the reason. The command works as soon as Lamp is [linked to your
Business](#let-your-agent-bring-it-in). Without a link it answers
`import_authority_required`, and the Owner gives the same files to Move in. While
imports are closed it answers `imports_closed`, with who can open them and where. Enable the SMS countries your
subscribers use in **Settings → SMS** first: numbers from a country that is off are
skipped, and the same files read as already imported afterwards. After enabling a
country later, take a fresh export and run that. Running the same move again returns its
original job. To undo it, issue a fresh agent sign-in and pass the printed plan ID
to `node scripts/move-in-statuspage.mjs --undo PLAN_ID`. Add `--preview` to read only how
many people stay stopped. Undo works in
batches and can take minutes; if it stops, the same command carries on. The agent uses its own
Lamp member account and the installation's Move in permission. Turning imports off on
the **Agents** page also closes that entry; undo stays open.

Use [Atlassian's Export subscribers](https://support.atlassian.com/statuspage/docs/export-subscribers/)
to select email, SMS and webhook and download the CSV. Give Lamp that file as
downloaded, alongside the page, access-group and component responses described
below. These responses identify the public source page and its component IDs.
You can also select the original CSV and those responses together in Move in.
Supply the CSV or the page subscriber API files for a single move.

The CSV's State column controls consent. Active records arrive subscribed.
Pending and inactive records appear as held and receive no confirmation. The
component columns carry their marked choices. A CSV with no component columns
comes from a page-wide export. When a component matrix is present, Lamp keeps
the explicit selections. A blank active row needs a Management API response
to establish its scope. The CSV does not distinguish a tuned all-components
selection from consent for future components. Slack, administration roles and
protected audience membership use different source surfaces and are outside
this public-page move.

One address can hold several Statuspage records. The import settles these by itself
and names the record that stands: current subscriptions combine their component
choices, a current subscription stands over an unconfirmed one or over an earlier
one that was left, and someone who left stays out when their only other record is
unconfirmed. An address that is active and quarantined, or that left with no date to
show it came back, refuses the dry run. The refusal names every such pair at once.

Catch-up can switch between the CSV and the Management API. When Statuspage
reports a withdrawal, Lamp matches the channel and destination to a subscriber
already imported from that same page and stops delivery. The dry run shows the
subscriber as held and counts identical withdrawals once. Statuspage names someone
who stopped following an open incident nowhere; they only disappear from that
incident's `incident-subscribers-<incident id>.json`. A catch-up that includes the
file, even as an empty list, stops them in Lamp too. Someone who left and
subscribed again at Statuspage is subscribed in Lamp again, unless they left in
Lamp itself. A withdrawal without
a destination can still match the original source ID. Switching from the CSV
to the API requires the address because the CSV has no vendor ID. Native
subscriptions keep their own consent.

### Switch over from Statuspage

Only one page may speak at any moment. Statuspage and Lamp do not know about each
other's messages, so keep to this order:

1. Ask the Owner to enable the SMS countries your subscribers use. Lamp skips
   numbers from a country that is off, and a later run of the same files does not
   add them. In Statuspage, turn off the reminder and the automatic start and
   completion notices of every planned window. Post nothing there from now on.
2. Take the export after that, then preview, import and read `notCarried`. The import
   sends nothing. An export taken earlier misses later updates; run a fresh one
   again, it adds only what changed.
3. Ask the Owner for what only they can do: connect and verify the sending domain,
   move the hostname's DNS to Lamp ([custom domains](domains.md)), and point the
   monitoring tool at Lamp.
4. Check the old addresses in **Settings → Cutover** and open incidents and planned
   windows on the page.
5. Post the next incident update in Lamp. It reaches the carried subscribers, with
   the choices they had. Reminder, start, completion, change and cancellation notices
   of planned windows come from Lamp from here on. A window you bring in less than 24
   hours before its start gets no reminder, because the import itself tells nobody.
6. Statuspage can be switched off when the hostname answers from Lamp, the first
   Lamp update shows as delivered, and nothing still calls its API, email automation
   or `stspg.io` links. Tell Slack subscribers separately. Statuspage does not
   export them.

The [synthetic Statuspage trial](../tools/statuspage-move-in.md) describes the
Management API capture and its field mapping.

Choose **Statuspage**. In that account, open the avatar menu and choose **API
info**; enter the displayed **page ID** and **API key**. Lamp makes bounded `GET`
requests to `https://api.statuspage.io` and uses the key only in those requests.
The API calls first read the page and page-access groups, then components, component groups, incidents, scheduled incidents,
subscribers and incident templates. For each unresolved incident, it also reads
`/v1/pages/{page_id}/incidents/{incident_id}/subscribers`. The key is not saved. See the [official API reference](https://developer.statuspage.io/).

New Statuspage imports store the published wording, source record and update
IDs, and incident and maintenance redirect paths with their native records.
A fresh Lamp restore can rebuild these public pages. Older native archives may
contain only a shortened message and Lamp's own IDs. Recovering missing source
fields from those archives requires the original capture or installation.

For saved responses, include the unchanged object from `GET /v1/pages/{page_id}` as
`page.json` and the unchanged array from `GET /v1/pages/{page_id}/page_access_groups`
as `page-access-groups.json`. Also upload the unchanged JSON arrays named:
`component-groups.json`, `components.json`, `incidents.json`,
`incidents-scheduled.json`, `subscribers.json` and `incident-templates.json`.
For an unresolved incident, also include its unchanged incident-subscriber array
as `incident-subscribers-<incident_id>.json`. Lamp imports supported email, SMS and webhook
followers as distinct subscriptions to that incident, even when the
address already holds a page subscription. Resolved incidents, quarantined
addresses and unsupported channels are named and skipped. Followers arrive
following that incident, as at the source, and import sends them nothing.

For each component, save the response from
`GET /v1/pages/{page_id}/components/{component_id}/uptime?start=YYYY-MM-DD&end=YYYY-MM-DD`
as `uptime-{component_id}.json`. For additional periods, use
`uptime-{component_id}-{range_start_date}.json`. A Statuspage range covers
up to six calendar months. Repeat for the history the company wants to keep.
For many periods, upload one `uptime.json` containing an array of the unchanged
response objects. You can combine this file with individually named ranges.
Each range counts toward the 5,000 non-subscriber record limit. In individually
named files, the component ID and optional start date must match the response.
A missing component or duplicate range refuses the dry run. A catch-up replaces a measurement for the same component and range and preserves previously imported periods outside the capture. Lamp carries the returned inclusive
range, exact percentage, and seconds of partial and major outage. Customers
can read these periods on the page and in `/api/public/v1/components.json`;
operators can also read the warnings and related incident IDs in the component
history API. These source-calculated periods can include manual adjustments.
Lamp builds its own daily bars from dated state changes. It cannot locate the
individual outage minutes within a supplied aggregate.

An optional `incident-template-groups.json` array of group IDs and names supplies
template folder names; embedded template groups also supply names. The documented
management API exposes no group-list read. Without a group name, its source ID
is retained as the folder and the dry run names that change. Include later pages as
`<resource>-2.json`, `<resource>-3.json` and so on. The incidents and scheduled
incidents collections may both contain a maintenance; duplicates are carried
once. A public Statuspage incident with an explicitly empty component list and
no affected component in its updates stays on the public page as a general
notice. Its scope never adds a component to an unrelated audience page.
An incident referencing an absent component is refused in review.
Maintenance messages appear on the window at their source publication times.
API reads stop on a short page or refuse the import when a bound is exceeded. In saved-file mode, `components.json` is required, but the reader
cannot establish that the files cover every source page or form a complete page
sequence. Include the unchanged pages from one export set. The reader checks
response shapes and its input limits of 8 MiB total, 5,000 non-subscriber records,
25,000 subscribers, 512 KiB per record and 200 files. It cannot prove that no further source pages exist past
its configured page limit. The other resource files may be omitted.

The Statuspage Subscriber response omits its confirmation state. Preserve the
request that produced each listing using these names. An export produced with
`state=all` loses the difference between active and unconfirmed rows and cannot
be used safely. The importer also accepts numbered pages such as
`subscribers-unconfirmed-2.json`.

| Source request under `/v1/pages/{page_id}` | Saved file | Native state |
| --- | --- | --- |
| `/subscribers?state=active` (the default) | `subscribers.json` or `subscribers-active.json` | Active |
| `/subscribers?state=unconfirmed` | `subscribers-unconfirmed.json` | Pending |
| `/subscribers?state=quarantined` | `subscribers-quarantined.json` | Deactivated, quarantined |
| `/subscribers/unsubscribed` | `subscribers-unsubscribed.json` | Deactivated, unsubscribed |

Page-wide subscriptions use an empty `components` array. Every selected component
must exist. The importer refuses missing choices, inaccessible audiences, incomplete
phone numbers and unsafe webhook endpoints. A quarantine timestamp also prevents
activation. The retained source keeps the original creation time. Pending rows
use the review time for the start of Lamp’s 72-hour pending window. The source
purge date is historical information. Lamp does not create a provider account,
send a confirmation or schedule the original deletion.

The reader refuses team-member-only pages, IP restrictions and nonempty page-access
groups. Missing or unreadable visibility also refuses the import with a plain
notice. Lamp cannot yet preserve private or audience access; no such source is
imported into its public page. Unsupported subscriber
channels do not move. Components marked `only_show_if_degraded` retain their
conditional visibility in Lamp. The source's `showcase` flag controls its uptime chart. It leaves component visibility independent.

Postmortems with a valid `postmortem_published_at` become published incident
reports at that original time. Bodies with no publication time stay private,
visible only to operators. The report keeps the full body in Summary; the other
report fields are empty. Markdown and HTML become plain text, keeping paragraphs,
headings, list items, link labels and URLs. Images become text naming the image
and source URL; Lamp never fetches or embeds them. Invalid report bodies or
publication times refuse that report without rejecting an otherwise valid incident.
The dry run counts published, kept-private and refused postmortems separately.
Import sends no postmortem notifications, even when the source requested them.

Incident templates retain their name, title, lifecycle, affected components and
states, folder and notification default. Their first body paragraph becomes
Customer impact and the rest becomes Details; Who is affected names their
components. Oversized wording is retained in full and the dry run names each
field to shorten. Open the imported template in the composer, shorten and save
those fields before applying it. An absent next-update offset stays unset for
the operator to choose. Applying a template fills a private draft and publishes
nothing. The source incident's recorded impact is preserved independently of
component claims and uptime history.

Reports belong to their imported incident for repeat and undo. Undo removes an
unchanged report with its incident and removes unchanged templates and their
component selections. An edited or added report retains its incident; an edited
template retains its components. Repeating the import duplicates neither.

This reader maps the source `/incidents/<id>` path for each imported incident or
maintenance, along with any supplied `shortlink` path. If a source shortlink is
absent, that separate shortlink is unavailable; Lamp does not guess it. A full
shortlink such as `https://stspg.io/abc` remains on
that source-owned host; Lamp can serve `/abc` on your moved hostname only when
that path was supplied and accepted. Keep the original redirect or update the
consumer's link.

The source's `/history.atom` and `/history.rss` paths reach Lamp's feeds.
Statuspage JSON readers use `/api/v2/` on the moved hostname. The old
`/embed/script.js` path serves Lamp's floating notice; allow the embedding
origin in Settings. [Public resources](public-resources.md) documents the
read APIs, native pagination and remaining maintenance compatibility gaps.

The unsubscribe link in mail that Statuspage sent before the move,
`/?unsubscribe=<id>` on the moved hostname, opens Lamp's unsubscribe page for that
person. It finds them by their Statuspage ID, which the Management API gives and
the CSV does not. After a move from the CSV, or for an address that held several
records, the page says to use the link in a newer mail.

Imported HTTPS webhook receivers keep the Statuspage body format. Per-component
automation email addresses require new wiring. See the [alert intake guide](alerts-from-monitoring-tools.md).

### Operating Lamp after Statuspage

Cutover lists how running Lamp differs from running Statuspage:

- Owners and Admins can use **Edit wording** in an incident's timeline to fix
  published wording in place without notifying subscribers. **Correct** publishes
  a separate update and keeps both on the timeline. Choose no channels when that
  correction should send no notification.
- Component states change with each update: set each affected component's state
  in the update you publish, and publishing applies the states and the update
  together.
- Components set to show only while degraded keep that behavior after import.

### Go back to Statuspage

You can go back for as long as you keep the Statuspage account and its page. Lamp
has no command that writes to Statuspage: somebody enters there what happened on Lamp
in the meantime. While Lamp runs your page, Statuspage still runs its own copy of your
planned windows, and can tell webhook receivers about their components when they start
and end, even with the windows' notices off.

1. Choose a day on which no planned window starts, runs or ends. Agree from when
   nobody posts anywhere, and who says that it is over.
2. In Lamp, open **Subscribers → Import and export** and choose **Export subscribers
   as CSV**. In Statuspage, remove everybody the file shows as `deactivated` and add
   everybody `active` whom Statuspage does not have, with the same components. Its API
   does both quietly: `skip_unsubscription_notification` and
   `skip_confirmation_notification`. Try one address of your own first. If Statuspage
   sends it a confirmation link all the same, every email subscriber you add must
   press theirs before they get news.
3. Enter in Statuspage, with notifications off, the incident updates and the windows
   published on Lamp since the move. Turn its reminder, start and completion notices
   back on for every window still to come.
4. In Lamp, turn on **Settings → Notifications → Send nothing to subscribers**. Without
   it Lamp still sends the reminder, start and completion of every window it knows, and
   anybody who posts there by habit reaches your subscribers.
5. Point the hostname back. Links in mail that Lamp sent stop working at that moment,
   `/unsubscribe/…`, `/incidents/INC-…` and `/maintenance/SCH-…` among them. Tell the
   people who answer your customers to remove anybody who asks.
6. Export the subscribers once more and bring over whoever joined or left between the
   two files.

To come to Lamp again, follow the switch above once more: the import adds who joined
at Statuspage and deactivates who left there. Turn **Send nothing to subscribers** off
just before you point the hostname at Lamp: what waited is never sent. The import cannot
compare the export with its last one when somebody it brought was deleted in Lamp since ([Common workflow](#common-workflow)).

## Sorry

Choose **Sorry**. Use a public page's HTTPS origin for a keyless read, or upload
the unchanged JSON files from the local capture below. For an authenticated read, use the masked API key field or capture locally below
with a hidden prompt or private key file. Lamp uses the key for GET requests only
and never stores it. Only move material intended to be public and unrestricted.
Source visibility, audience rules and private-page access do not transfer.

Sorry shows a parent row once, as its children's group, so a page of 16 component rows arrives as 14 components + 2 groups; the dry run and the receipt state that count, name the rows shown as groups, and warn only about rows that are genuinely not carried. Standalone components keep their order among the groups. Each group occupies one slot and lists its own members.

### Review every supplied field

Sorry dry runs and saved jobs include a **Field ledger**. It names each file and
JSON pointer (RFC 6901), including nested fields and empty containers, with one
of these outcomes and a next action:

| Outcome | Meaning |
| --- | --- |
| Mapped | Carried to a named native field, source identity or input validation. |
| Changed | Translated, flattened, normalized or shortened; review the named change. |
| Raw-only | Kept in source data, with no native mapping. Recreate it separately if needed. |
| Deleted | Removed from sanitized source records, including unsupported channel values. |
| Refused | The row cannot become a native record; fix its source or recreate it separately. |

Search by file/path or filter an outcome. **Download field ledger** includes
every row, without source values, for review outside the screen. Saved jobs use
the ledger from the exact reviewed plan; job reads do not reclassify old input.
The existing parent-as-group reconciliation still counts each parent once.

Page settings, support details, search metadata, locale, notification settings,
subscriber profile names/tags, notice tags/synopses, unknown template fields and metrics
summaries have no native mapping unless a ledger row explicitly says otherwise.
In particular, a parent's description and state are raw-only: a Lamp visual
group has neither. Component names, flattened group names, descriptions and
notice titles name any shortening; full source text stays in retained source
data. Incident messages stay in full imported history while the native impact
summary is bounded. A missing authored lifecycle is a disclosed projection,
never evidence of the original lifecycle.

Separate brand, custom-domain and component metrics response files are refused
by filename before any native write. Remove them to review the supported export;
recreate branding and domains separately, and retain source metrics separately.
Both documented template collections are supported as described below.
Unknown resources are refused too. Unknown nested fields in accepted responses
remain named as raw-only; credential-bearing nested fields refuse the input.
Unsupported channel values are removed rather than presented as transferred.

### Reproduce the documented-format synthetic proof

No Sorry account, live provider call or signing key is used:

```sh
node scripts/generate-sorry-fixture.mjs --out /tmp/lamp-sorry-fixture
node scripts/sorry-synthetic-proof.mjs --out /tmp/lamp-sorry-proof
```

The fixture is **generated synthetic data, not a real export**. Its source
references, intentional extensions, byte manifest and independent field-path
inventory live in `tests/fixtures/sorry/generated/`. Repeated generator runs
produce identical bytes and hashes. Upload only `authenticated/` or `public/`;
metadata and refusal samples are separate.

The fixture has 56 component rows (52 native components + 4 parent groups), 53
notices (43 incidents + 10 maintenance windows), 106 updates, and REST subscriber
pages of 500, 500 and 3. It expects 994 email subscribers carried as subscribed and nine refused
subscriber rows, with each lost field named. Public collections use 25-row pages
and have no subscribers. The proof compares the field ledger with the independent
source inventory, verifies unchanged native/public/notification inventories on
preview and hostile refusal, then checks silent apply, saved reads, repeat and undo. The explicit proof command runs the full 1,003-subscriber lifecycle outside push CI; push CI still reviews every authenticated row and field, and applies the full public history fixture.
Expected resource gaps must fail explicitly until those resources are supported.

The output is an **unsigned synthetic receipt**, plus the actual ledgers.
It cannot replace the existing authorized-real-export receipt or promote an
entry in `importers.json`. No hosted cutover, DNS, inbox or real-export proof
is claimed.

Run Edit Run fleet, 17 November 2026.

### Capture an authenticated export locally

In Sorry, open **My Account → API Tokens**. Tokens are user-specific. Find the
page ID in its management UI, then run this command from the Lamp checkout with
the pinned Node version:

```sh
node --experimental-strip-types scripts/sorry-capture.mjs --page-id PAGE_ID --out /absolute/private/path/sorry-export
```

The destination must not exist, its parent must exist, and it must be outside
the checkout. Enter the token at the hidden terminal prompt. For an existing
private token file, add `--key-file /absolute/private/path/token`; the file must
be owned by you with no group or other permissions (`chmod 600`). Never put a
token in a command argument or environment variable. The capture does not read
environment credentials. See Sorry's [authentication reference](https://docs.sorryapp.com/v1/authentication).

The command makes fixed-origin `GET` requests to
`https://api.sorryapp.com/v1/pages/PAGE_ID` and its components, notices, notice
details, subscribers, `notice_templates` and `update_templates`. Notice reads request `include=components,updates`;
subscriber reads include component preferences. Subscriber pages use
`page=N&per_page=500` and continue until a short page. Supplied pagination must
be complete; unsupported or inconsistent pagination is refused. The capture
paces reads below the documented ten requests per second and refuses redirects.
See the [REST API](https://docs.sorryapp.com/v1),
[notices](https://docs.sorryapp.com/v1/notices) and
[subscribers](https://docs.sorryapp.com/v1/subscribers) references.

#### Let the agent bring it in

This command imports the **whole source**. If the public page has already
moved and should stay as it is, use [active subscribers only](#carry-active-subscribers-only).

Once Lamp is [linked to your Business](#let-your-agent-bring-it-in), the
agent can load the saved copy with the same sign-in as [Statuspage](#statuspage).
The owner first confirms that the page and its history are public.

```sh
rer signin --as operator --json | node --experimental-strip-types scripts/move-in-sorry.mjs \
  --responses /absolute/private/path/sorry-export --page-id PAGE_ID --subscribers active --history-is-public
```

Add `--preview` to stop after the dry run. `--subscribers active` keeps people
with an enabled email subscription and their component choices. Coordinate
the handover with Sorry's email and Lamp's delivery settings so subscribers
receive future updates once. `--subscribers inactive` keeps them without
delivery, and Lamp has no switch that activates them later. A page already
moved in from its public address takes the copy as a catch-up: names you
changed in Lamp stay, no notice is doubled, and each published update keeps
its step. The answer counts what came across and lists under `notCarried` who
did not. Text, Slack, Microsoft Teams and Google Chat subscribers have to
subscribe again on the new page. Undo with `--undo PLAN_ID` and a fresh sign-in.

#### What the direct capture saves

After the complete bounded read succeeds, the command creates a local directory
with mode `0700` and original response files with mode `0600`. It never writes
the API token and refuses a response that reflects it. Responses containing
credentials outside the documented subscriber channel fields are also refused.
SMS / phone, Slack, Microsoft Teams, Google Chat and legacy Slack channels do
not move. Eligible email subscriptions on the same rows are retained; rows
without an enabled email channel are skipped with a reason. Other channel
values are omitted from every retained record. For a response containing
these values, Lamp retains only its
unchanged-byte hash and size, without original-response custody; sanitized
bytes are never labeled as an original. The local capture files remain
unchanged and can contain channel credentials, so keep them private. Captured files
may contain email addresses: keep them private, outside Git, and remove them
when no longer needed. Capture sends no mail and imports nothing. A failed
capture is not an export to import.

#### When something else holds the token

If a service reads Sorry for you and keeps the token to itself, capture the
page without one. Make a private directory and ask which reads are missing:

```sh
mkdir -m 700 /absolute/private/path/sorry-export
node --experimental-strip-types scripts/sorry-capture.mjs --page-id PAGE_ID --saved /absolute/private/path/sorry-export
```

The command makes no request. It prints `complete: false` and the missing
`reads`, each with its `path` and `query` on `https://api.sorryapp.com` and the
`file` to save it as, and exits 3. Make each read with `GET`, save the answer's
body unchanged under that name, straight to the file, and run the command
again. New reads appear as the first answers show further pages and notices.
If one answer is too large for the service, add `--per-page 250` or less from
the first run on, and keep it for every run.

`complete: true` means every page, notice and total agrees, by the same checks
a direct capture passes. `contents` counts the subscribers, those with email,
the channels Lamp does not carry and the notices. Compare them with what Sorry
shows. `loads: false` means the copy is complete but Lamp refuses it as it is,
for the `reason` given. A list that changed between two reads is refused: read
the page again into a new directory. Nothing is saved, changed or sent; add
`--out` for a checked copy in a new directory.
For aggregates without source paths or detailed diagnostics, use
[the local subscriber count](#count-saved-subscribers-locally).

#### Files to upload

Upload the files together in Move in:

- `sorry-page.json`, `sorry-components.json`, `sorry-notices.json`
- `sorry-notice-ID.json` for every notice, including full components and updates
- `sorry-subscribers.json`, with later subscriber pages named
  `sorry-subscribers-2.json`, `sorry-subscribers-3.json` and so on
- `sorry-notice-templates.json` and `sorry-update-templates.json`; later pages
  use `sorry-notice-templates-2.json` and `sorry-update-templates-2.json`

Keep empty template responses as saved. On the first response, `pages: 0`
is valid with an empty array, both counts zero, `current: 1`, a positive
integer `per_page`, null `previous` and `next`, and no further file.

The reader also accepts documented separate update-list exports as
`sorry-notice-ID-updates.json`. Keep original envelopes intact. It refuses an
incomplete timeline, missing required files or input over 8 MiB, 5,000 records
or 200 files; the dry run names unsupported records rather than inventing them.

### Sorry notice and update templates

The authenticated capture reads every page of both documented collections using
`page=N&per_page=25`. Keep their original `count`, `response` and `pagination`
envelopes intact. Counts, current/next/previous page, total pages and page size
must agree across the collection. Missing pages, repeated identities, changed
pagination and scope belonging outside the selected page refuse the input.
An empty collection can report zero or one page. Keep the sole response,
with an empty list, both counts zero, current page 1, positive page size and
null previous and next pages. Leave the original page count intact.
Older saved history captures may omit the template collections; supplying any
collection page requires that collection's complete chain.

Notice templates accept `initial_comment` and the documented `content` variant;
update templates accept `content` or `initial_comment`. If both are present their
values must match exactly. The field ledger accounts for both kinds, including
name, subject, complete body, creation/update timestamps and `component_id`.
An update template's optional subject survives as source metadata and template
title. Unknown fields remain named in the ledger and retained source records.

`component_id` scopes availability to a page in a Sorry Collection. It does not
supply an affected service or component state. Lamp retains that source scope,
shows it beside the wording in the composer and Settings → Templates, and does
not create a component impact from it. Collection-wide templates retain their
unscoped state. Original body and timestamps remain readable there as well.

Both kinds import as private saved templates. The first paragraph fills customer
impact and subsequent wording fills details without truncation. Oversized
fields stay complete and are named in the dry run; shorten them in Settings
before applying. Original wording remains available after shortening. Sorry
promises no lifecycle, audience, affected-service or notification defaults.
Applying its wording preserves current draft choices and asks the operator to
review status, audience and services before preview/publication. Import and
application publish nothing and send no notifications. Identical imports add
nothing; undo removes unchanged templates, preserving edited ones and anything
that still depends on them. A conflicting local name is preserved and named.

References: [notice templates](https://developer.sorryapp.com/reference/get-notice-templates)
and [update templates](https://developer.sorryapp.com/reference/get-update-templates), checked
17 November 2026. Synthetic documented-format proof uses 27 templates of each
kind over two pages. This does not claim verification against a real export.

Run Edit Run fleet, 17 November 2026.

### Public JSON and feeds

For a keyless local capture, run:

```sh
node --experimental-strip-types scripts/sorry-capture.mjs --public-url https://status.example.com --out /absolute/private/path/sorry-public
```

The public reader gets `/api/v1/status`, every component and notice collection
page, and `/api/v1/notices/ID` for each notice. Collections expose up to 25 rows
per page; follow `meta.next_page` until complete, checking `meta.total_count`.
The notice list contains summaries; each detail supplies affected components
and full update history. A status overview or the first notice page alone is
incomplete. Pagination stays on the selected HTTPS origin and collection.
Public capture uses `sorry-status.json` instead of `sorry-page.json`, numbered
collection files such as `sorry-notices-2.json`, and the same detail filenames.
Public JSON provides no subscribers. Every notice's detail is read; a capture
missing one is refused. The capture records its requests in
`sorry-public.metadata.json` beside the folder (`<out>.metadata.json`), not
inside it, so in Move in you can select every `.json` file in the folder at once.
See the [public Status API](https://status.sorryapp.com/api).

Sorry documents no native RSS/Atom feed. If the source HTML advertises an
alternate feed, discover its actual `rel="alternate"` link; a feed is a
supplementary discovery source, not proof of a complete history or subscriber
export. Do not guess a feed endpoint or treat a recent feed window as the
archive. Replace existing feed readers with Lamp's `/feed.atom` and JSON readers
with `/api/public/status`. See Sorry's [feed and notification comparison](https://www.sorryapp.com/compare/sorry-vs-statuspage/notifications/).

### Subscriber-only Sorry batches

Use this procedure when the public page is already in Lamp and must stay
unchanged. **Move in → Import** applies the whole source, including when
you choose inactive email. Check the public import first. You can
[count the saved subscribers locally](#count-saved-subscribers-locally)
and [compare successive copies](#compare-successive-copies)
before deciding whether to upload for [active carry](#carry-active-subscribers-only)
or [inactive staging](#review-and-stage-separately).

Start with a completed public Sorry import on this Business installation.
Its current plan body must still be available, with an explicit page ID in
`sorry-status.json` and no pending import. The authenticated page ID and
the complete component and group records must agree with the public source.
Envelope paths may differ. The public API adds child navigation
(`links.children`) and an uptime display (`metrics_summary`, sometimes null).
Lamp derives hierarchy from `parent_id`. It checks the child link and count
against those rows. The summary supplies no native history or subscriber
choices. Only these documented public additions may be absent from management.
Shared fields, extra settings and nested metadata must agree. The comparison
leaves original bytes, hashes and ownership evidence intact.

Lamp checks native values, revisions, ownership
and import markers. A matching name or number of components is insufficient.

#### Check the public import first

Before collecting subscriber files, choose **Settings → Move in → Sorry →
Check public import**. Owners and admins can also use the same native session
for `GET /api/operator/import/preferences-preflight` with no parameters or body.
The response is private and marked `no-store`. The check uses the saved import
settings and does not open the Business import door or repair the import.

For a delegated check, explicitly grant [the Business agent](agents.md#preserve-sorry-preferences)
`lamp:sorry-preflight` under the company's sensitive policy.
Only a current native owner or admin can sponsor it. The tool takes `{}`
and returns the same result. Ordinary read, import, stage and known-batch
reconciliation grants cannot inspect this history. Neither route fetches
from Sorry, reads subscribers or establishes list access. A refusal or
pending approval carries no finding.

* **Blocked** means a required check failed. Check installation configuration
  (`installation`), saved settings and the Sorry destination (`settings`,
  `binding`), pending work (`pending`), the completed import and its history
  (`head`, `job`), retained plan bytes (`body`), the explicit public page ID
  (`page`), or ownership and local edits (`provenance`, `native`). A legacy
  history entry alone is insufficient.
* **Unknown** means Lamp could not verify a consistent result. Wait to collect
  files and check again on the original installation.
* **Ready for input** (`ready_for_input`) gives group and leaf component counts.
  The public records passed at the time of this read. Management parity stays
  `unknown`. The check grants no authority, establishes no consent and stages
  nothing.

**Removing access and rolling back.** Revoke the preflight consent to end
delegation. This read creates no import state to undo. For a version rollback,
follow the return instructions for the installed release. Keep the same stores,
bindings, migrations, policy, revocations, audit, public import and private custody.
Use the separate native batch undo below on the original store to reverse
eligible staged preferences. Leave the public import in place.

If you have the original public capture and saved management page and
component responses, compare them locally from the installed source tree.

```sh
node --experimental-strip-types scripts/sorry-compare.mjs PUBLIC_DIR MANAGEMENT_DIR
```

Use the directory containing `sorry-status.json` first and the one containing
`sorry-page.json` second. Each needs its own `sorry-components.json` and all
numbered continuation pages. The command reads only those resources, with no
network or upload. It returns a code and aggregate counts. Exit 0 means both
page IDs and every retained group and component match. Exit 1 means a difference,
including extra fields or different timestamps on the same IDs. Exit 2 means
the inputs could not be verified. Without the original capture, a comparison
cannot establish parity with the installed import. A fresh public capture can
differ from it.

#### Count saved subscribers locally

The subscriber-only `--preview` uploads the files and saves a private review.
Even excluded rows can be in that upload. To decide whether to share it,
use the original [saved management responses](#when-something-else-holds-the-token)
in a private directory you own (mode `0700`) outside the checkout. Include
the notice details with their updates, both template collections and all
continuation pages.
From the installed Lamp checkout, use the pinned Node version and repeat
any `--per-page` setting used for capture.

```sh
node --experimental-strip-types scripts/sorry-capture.mjs --page-id PAGE_ID \
  --saved MANAGEMENT_DIR --count-only
```

This reads the files locally. It needs no key or sign-in, contacts no
service and writes no copy, upload or review. It prints only aggregate
results. On exit 0, read `contents` as follows.

* `emailSubscribers` counts email candidates after Sorry consent, address,
  duplicate and component checks. It equals `all` plus `selected`. An explicit
  empty choice means all components. A parent beside a chosen child does
  not add siblings. Missing choices stay unresolved. Zero candidates is a
  valid count. A review requires at least one source subscriber row.
* `subscribers` counts every source row once. It equals `emailSubscribers`
  plus `suppressed`, `unresolved`, `duplicate` and `unsupported`.
  `notCarried` breaks those exclusions down by reason.
* `channels` counts source rows by channel before exclusions. Someone with
  both email and SMS counts in both. Even a withdrawn row can still have
  email enabled. Only the eligible email preference can move.

Exit 3 gives the number of known missing reads and how many of them are
subscriber pages. There is no partial count. For filenames and request
paths, run the same command privately without `--count-only`. Exit 1 means
the options or export could not be verified. Check the page ID, directory
permissions and consistency of the saved responses before trying again.

`lampPreferences` stays `unknown`. The files cannot show current Lamp
subscriptions, local unsubscribes, withdrawals from earlier imports,
erasures, capacity or whether the installed page still matches. For
example, a candidate who already unsubscribed in Lamp stays unsubscribed.
A fresh review counts that row under `optedOut`.

The count grants no permission to import or send. If approved to proceed,
make the separate `--email-only` copy below before uploading. It removes
phone and chat destinations but can still contain excluded email addresses.

#### Compare successive copies

Keep both original management directories private. Check capture times and
which page was read. Supply the earlier copy first and the latest complete
copy as `--saved`. Lamp cannot infer freshness from filenames or matching
totals. Use each capture's subscriber page size (default 500).

```sh
node --experimental-strip-types scripts/sorry-capture.mjs --page-id PAGE_ID \
  --compare-from EARLIER_DIR --earlier-per-page 100 --saved LATEST_DIR --per-page 250
```

This reads both directories offline and writes nothing. Exit 1 gives no
comparison. Check completeness, page and component records, and resolve
repeated addresses at the source. Exit 3 means inspect `changes` privately.
Each pair is the subscriber page and the row within its response, both
starting at 1. The command matches record IDs and normalized addresses
across page boundaries. It compares effective component choices.

* `new` and `absent` can cancel out in the totals. Absence alone cannot
  tell you why someone is missing. `identity` needs an independent check.
* `scope` means the active component choices differ. `status` means the
  email decision changed. `from` and `to` give exclusion reasons when present.
* Hold `unresolved` rows. For `recheckPriorStop`, check the apparent return
  against the earlier stop. Previewing a file alone records no opt-out.

Exit 0 means no email decision difference was found. Neither result checks
installed preferences or establishes permission. If nothing has been
carried, review one email-only copy from the latest complete capture.
If a carry already happened, reconcile its plan first. Check later changes
through the last available read before relying on the list.

#### Carry active subscribers only

Use the installation's normal operator import permission. Confirm the history
is unrestricted and that the owner approved carrying eligible email subscribers
as subscribed. Check **Settings → Notifications** and mail delivery separately.
An approved address becomes eligible for future matching updates immediately
under those settings. Verify relay access separately before relying on delivery.
This operation leaves subscriber silence and delivery settings as they are.
It never sends or queues a message, applies management history, changes the
public import or rebuilds the page. The inactive Business tools stay inactive.

Check the complete saved management responses in a private directory. Use a
new directory for the email-only copy and keep both outside the checkout.
Repeat any `--per-page` setting used to collect the files. Stop if the copy
is incomplete or the page or components do not match. Keep all notice details
even when they differ from public history.

```sh
node --experimental-strip-types scripts/sorry-capture.mjs --page-id PAGE_ID \
  --saved MANAGEMENT_DIR --out PRIVATE_DIR --email-only
rer signin --as operator --json | node --experimental-strip-types scripts/move-in-sorry.mjs \
  --subscribers-only --responses PRIVATE_DIR --page-id PAGE_ID --subscribers active --history-is-public --preview
```

Review `original` before approving. `active` equals `all` plus `selected`.
Compare `selections` with the intended Lamp component IDs. An explicit empty
choice means all components. A parent alone includes its children. A parent
beside a selected child never adds its
siblings. Check that active, suppressed, unresolved, duplicate and unsupported
sum to `source`. Check `reasons` for prior withdrawals, disabled email, local
stops, existing subscriptions and ambiguous choices. Lamp leaves existing
records and inactive preferences alone. A withdrawal or disabled state takes
precedence over an enabled email flag. An unknown status needs review. This is
a one-time addition. It cannot stop or change a subscription already in Lamp.
Resolve any newer opt-outs in both systems before relying on the list.
If Lamp cannot check a previous
batch's exclusions because its source has expired, it refuses the carry.

**Check what would remain active.** When `earlierImports` appears, it
compares surviving members of earlier active subscriber-only imports for
this page against the supplied file. This includes choices retained by undo.
The counts are separate from `original`.

* Among these `active` members, `issues` counts each discrepancy once.
  Check missing people (`absent`), withdrawals, disabled or inactive email,
  component differences (`scope`), changed identities and unresolved choices.
* `editedHere` counts active members changed since import. It can overlap
  those issues. `noLongerActive` includes local unsubscribes. Preserve
  reader decisions even when a saved list differs.
* An addition leaves all these records alone. Even zero additions can
  leave a withdrawal unresolved. Compare the affected originals privately,
  check the subscriber directory and resolve conflicts before relying on
  delivery. Review independent local subscriptions separately.

Use the returned `planId` and `fingerprint` as `PLAN_ID` and `SHA256`. Only
approve a reviewed batch within 30 minutes, as the same operator. A newly
saved active preview supersedes your earlier pending preview for this public
import, even after restart. Another identified operator's preview, inactive
staging and reads of committed receipts are separate. Earlier versions
did not store who opened a pending preview. If a later preview cannot be
attributed, review again. The last preview can still
be of an old file. If unsure, preview the latest complete copy again.
Changed input, mapping or local subscriber state requires a fresh review.

```sh
rer signin --as operator --json | node --experimental-strip-types scripts/move-in-sorry.mjs \
  --subscribers-only --subscribers active --apply PLAN_ID --reviewed-fingerprint SHA256
rer signin --as operator --json | node --experimental-strip-types scripts/move-in-sorry.mjs \
  --subscribers-only --reconcile PLAN_ID
```

The batch must fit one transaction. After a lost response, reconcile the same
plan or repeat the exact approval. An `already imported` preview returns the
original receipt. Its count describes the import, even after a reader leaves.
Use its fresh `earlierImports` comparison to check what remains against
that file. `--reconcile` checks only the named original batch. An unchanged
batch can still disagree with a later copy.
Expect `evidence: retained`, `mapping: verified`, the same `active` count and
zero `changed_or_missing`. Later edits or stops can reduce that verified count.
Dependencies can reduce `reversible` independently. To undo just the unchanged,
unreferenced subscriptions on this installation, use `--subscribers-only
--undo PLAN_ID --reviewed-fingerprint SHA256` with a fresh operator sign-in.
Reconcile again and check `reversed`, `undo_complete` and retained changes.
If returning to 1.11.127, do any intended active undo first on 1.11.128.
The older Worker keeps the stored subscriptions active and cannot manage
the `active-` batch. Keep later reader decisions and the public import intact.

For native clients use same-origin JSON POSTs under `/api/operator/import/`
with `X-Import-Source: sorry`. Use the [chunk upload below](#review-and-stage-separately)
with `source: "sorry"`, `subscribersOnly: true`, `subscriberMode: "live"`,
`publicAccessAcknowledged: true`, `pageId` and `files`. Include
`subscribersOnly: true` on every subsequent request. Send `uploadId` to
`plan`, then `planId`, `reviewedFingerprint` and `subscriberMode: "live"` to
`apply` or `undo`. Send only the flag and `planId` to `reconcile`.

#### Private Business upload and delegated review

Use the same installation and private stores as the completed public import.
Keep the existing bindings, migrations through `ext/0007_sorry_preferences.sql`,
and company policy. There is no new migration, signer or default grant.
Imports must be open: Lamp is linked to the Business and the owner has not
turned them off on the **Agents** page. That switch also controls the general
import door. If the owner wants it off, use the native procedure below.

1. Confirm unrestricted public history and permission to use the saved
   authenticated export. Keep the original files in a private directory
   outside the checkout. Do not put files, addresses, channel data, grants
   or request bodies in prompts, shell arguments, traces or logs.
2. From a trusted private file client, send **only** the upload requests
   to `POST /api/rer/import/uploads` on Lamp's operator origin. Use a fresh
   [Business import grant](../modules/import-kit/src/door/README.md#grants)
   for each chunk, with action `uploads`, namespace `sorry`, the current
   owner's email, and quotas sufficient for the complete bundle. Never
   request a plan, catch-up, archive or Apply grant for this procedure.
   An MCP bearer cannot authorize a chunk. A grant cannot authorize MCP.
3. In the private client, import `uploadSorryPreferences` from
   `scripts/sorry-preferences.mjs` using the pinned Node with
   `--experimental-strip-types`. Call
   `await uploadSorryPreferences({ directory, pageId, publicAccessAcknowledged, clientId }, post)`.
   Pass the explicit page ID string, the owner's actual acknowledgement
   and the intended MCP client's signed `client_id` (for Business seed
   tokens, `rer-business`). Preserve the generated chunk name. Ordinary
   Move in uploads cannot be reviewed through this tool.
   The directory and its regular files must be owner-only, as produced by
   the capture tool. Supply only the saved responses listed below. The
   helper validates them locally and uploads a fixed inactive envelope.
   It accepts up to 200 files, 8 MiB of responses, 5,000 records and a
   16 MiB envelope. It writes no file and returns only `{ upload_id }`.
4. The client's `post(path, chunk)` must return the HTTP Response for that
   JSON chunk over HTTPS with redirects disabled and the fresh grant in
   the Authorization header. Use the pinned Lamp origin. The trusted
   Business integration must supply this transport and issue the grants.
   Stop on loss of authorization. Lamp accepts these grants but cannot
   issue them. The current Business seed-token endpoint issues MCP access
   only. Business has no upload-grant endpoint today. Do not reuse status
   grants, obtain signing keys or put an operator cookie in an agent.

   Without an authorized grant issuer, an owner can run this same helper
   privately with a native transport. In that transport post each chunk to
   `/api/operator/import/uploads` using the owner's own session, same-origin
   checks and `X-Import-Source: sorry`. Return the original response to
   the helper. Business imports must still be open for delegated review.
   Alternatively keep the entire review native as described below.
5. Give the agent only the final upload UUID. Follow the
   [scoped review instructions](agents.md#preserve-sorry-preferences).
   If the review tool advertises `max_records`, the client can reserve a
   fixed ceiling of 1 to 5,000 source subscribers within its authorized
   budget. Omitting it reserves 5,000. Keep this setting independent of the
   files. A hold reveals no count. An oversized review saves no batch.
   Inspect the counts and exclusion reasons before deciding whether to
   stage. A review creates a private batch record. Unsafe originals and
   reuploads of erased rows are withdrawn as in native review. No public
   import, subscriber write or delivery follows from review alone.

For removal, revoke the review consent and stop issuing upload grants.
Turn imports off on the **Agents** page if no other import needs them. This also
prevents new delegated reviews and staging. Revoke stage and reconciliation separately. Reverse
staged preferences with native undo below.

Before rolling back, pause new requests and scheduled work. Finish or
reject pending approvals on the Worker that created them. Even an explicit
`max_records: 5000` differs from omission on an older Worker. Reconcile
executing requests against private batch and audit evidence. Leave uncertain
requests unresolved and never try a new key to recover a result. Pause writes
and restore the prior Worker on the same stores. Keep custody, policy, usage,
revocations, audit and erasures intact. On 1.11.105 omit `max_records` only
on new review calls and check that the 5,000 default fits before resuming.

#### Review and stage separately

The following review rechecks the installed import and actual management
records. It still needs complete history, subscriber pages, choices and
exclusions, local opt-outs and erasure checks. The local comparison cannot
approve a batch or predict whether it fits one transaction.

1. As a signed-in owner or admin, use the existing operator upload API.
   Send same-origin JSON POSTs with `X-Import-Source: sorry`. Upload the
   UTF-8 JSON envelope with `source: "sorry"`, `subscriberMode: "inactive"`,
   `publicAccessAcknowledged: true`, the explicit string `pageId` and
   `files` containing `name` and `text`. Supply saved authenticated responses
   including `sorry-page.json`, components, notices with required details
   and every subscriber page. Remove credentials and private channel
   capabilities before uploading. The review refuses unsafe originals.
   `sorry-capture.mjs --page-id PAGE_ID --saved DIR --out NEW_DIR --email-only`
   makes that copy: it leaves out phone numbers and chat addresses and still
   counts who follows by them. Keep the original directory as well.
   Use `/api/operator/import/uploads` with `name`, `bundleSha256`, `totalBytes`,
   `totalChunks`, zero-based `index`, `chunkSha256` and `base64` for each
   64 KiB chunk (shorter last chunk). Include the returned `uploadId` on
   subsequent chunks.
2. POST `{"uploadId":"…"}` to `/api/operator/import/preferences-review`.
   Review `original`, including all-component and selected counts, groups of
   Lamp component IDs with counts, and reasons for exclusions. Save
   `batch_id` and `reviewed_fingerprint`. Only these references go to the
   agent. There is no whole-source plan or apply step.
3. Within 30 minutes, use [the two batch tools](agents.md#preserve-sorry-preferences)
   to stage and check the batch. A change to the reviewed input, head,
   mapping or resulting choices requires fresh review. One upload can commit
   once. The batch must fit one database transaction. An interrupted write
   rolls back and has no scheduled continuation. No publication, rebuild,
   invitation, confirmation, activation or send is scheduled.
4. To reverse, POST only `batch_id` and `reviewed_fingerprint` as JSON to
   `/api/operator/import/preferences-undo` under the same native manager
   authority. This removes unchanged, unreferenced preferences owned by the
   batch. The retained count includes edits, dependencies and missing or
   erased records. Repeating undo returns the original reversal counts.
   This requires the original installation's private store. Portable
   archives omit batch custody.

The original aggregate remains readable after restart. An erasure can
withdraw all upload and plan bodies together, including when an unrelated
legacy cutover hold expires after 30 days. A surviving header cannot support
a new review. Expired evidence reports an unavailable mapping and zero
verified inactive rows. Reversibility is checked independently against the
stored native preferences and choices. Erased records stay erased.

### Keep Sorry email preferences inactive during a whole-source import

Choose **Sorry**, select saved authenticated responses including
`sorry-page.json` and all subscriber pages, then set **Subscriber mode** to
**Keep email preferences inactive**. Run the dry run and review the breakdown.
Changing the mode requires a new review. Public captures have no subscribers.

An enabled email preference with a usable address and exact choices can be
stored without inferring consent to send. An explicit empty list means all
components. A parent alone selects its leaves. A parent listed with a child
does not add that child's siblings. Missing, conflicting or unknown choices
need review. Lamp compares trimmed, lowercased addresses across all files.
Repeated equivalent preferences count once as inactive and the rest as
duplicates. Withdrawals, disabled email or negative confirmation suppress
matching rows regardless of page order. Missing or ambiguous email consent
signals, including a missing `notify_by_email`, can be reviewed as unresolved.
Existing destinations keep their local state and choices. A local opt-out
stays off.

**Your imports → View report** checks current records after restart. Expand
**Review unresolved source rows** for numeric source IDs and reasons. Correct
the source before reviewing a new upload. A local edit can change this
breakdown. The channel table and field ledger describe the original review.
Cutover counts matching inactive preferences including those inherited from
earlier jobs. They stay deactivated without an expiry or release timer.
They cannot receive incident updates, invitations or relay confirmation from
this import. Changing the hostname does not activate them. Decide about
activation separately before retiring any existing notification service.

For catch-up, use the same page and inactive mode. Undo newest first on the
same installation. Undo restores the earlier choices and removes unchanged
new records. It keeps local edits and their dependencies. Deleting an imported
subscriber withdraws retained copies and leaves an erased disposition.

### Review history and subscribers

The dry run reports native mappings, unsupported records and any changes to
source meaning. Canceled maintenance remains canceled and never acquires
a maintenance claim. General notices become resolved informational incidents,
including notices without affected components. In particular, authenticated update text may not include a
lifecycle state for each update; any lifecycle projection is disclosed as a
change, not presented as source evidence. Supplied public notice URLs provide
old-link paths. A path works on a hostname moved to Lamp; Sorry-owned hosts
remain outside Lamp's control. Review the actual destinations in Cutover.

While a Sorry import is retained, `/history`, `/notices` and Sorry's
`/history/YYYY/month` URLs (English month names, such as
`/history/2026/october`) redirect permanently to Lamp's history at `/history/`.
These answers and the history document come from the same public snapshot as
notice redirects. Complete undo removes the Sorry aliases and restores Lamp's
ordinary `/history` document.

Sorry also links a notice under its month (`/history/2025/november/<id>-<slug>`);
that address redirects like `/notices/<id>-<slug>`. Sorry addresses with no
record here answer `200` with a "moved" page that carries the Subscribe form:
a notice Lamp does not hold (such as the notice posted on Sorry after the move,
which Sorry emails to its subscribers with a link to the moved hostname), and
Sorry's subscribe, subscriber and manage-subscription pages (`/subscriber/...`,
`/subscribers/...`, `/audience/...`). When the import carried Sorry's email
subscribers and Lamp mails them itself (email is on, and the page is not on
Managed mail, whose relay does not yet take a carried list), the page says they
were brought over and still get updates here, with an unsubscribe link in every
email; anyone no update has reached is offered the Subscribe form. It is part of the same snapshot and goes with a complete undo.

Eligible email candidates have `notify_by_email: true` and an email address,
even when other channels are enabled or populated. SMS / phone, Slack, Microsoft
Teams, Google Chat and legacy Slack channels are listed as not carried in the
dry run and counted by channel, and their values are not retained. Rows
without an enabled email channel are skipped with a reason. Component
preferences must resolve and are never broadened. Enabled email subscriptions
arrive subscribed by default. Inactive intake keeps delivery off. Import sends
nothing in either mode.

Switch the intended hostname using [the custom-domain guide](domains.md).
For active intake, check that Lamp serves it before turning off Sorry's email
updates. For inactive intake, plan separately for continued delivery.
Import, re-import, history inspection and link checks send no mail.

Sorry references above checked **16 October 2026**. The public API and REST API
describe different response envelopes; keep their captures separate and review
each dry run before importing.

## Better Stack

Choose **Better Stack**. In Better Stack, open **API tokens → Team-based tokens**,
select the team that owns the page, then create or copy an **Uptime API token**
from that team's Uptime section. The [API token settings](https://betterstack.com/settings/api-tokens/0)
and [official token guide](https://betterstack.com/docs/uptime/api/getting-started-with-uptime-api/)
show the account controls.

Paste the token into Move in and choose **Find my pages**. Lamp lists the
status pages that token can read, with each page's name, address and ID; choose
**Use this page** beside yours to fill the page ID. (Lamp reads that list from
Better Stack's [List status pages](https://betterstack.com/docs/uptime/api/list-all-existing-status-pages/)
API.) The page ID is not a monitor ID or the public hostname.
Enter that page ID and **API token**, or upload the saved original JSON files. Lamp reads from
`https://incidents.betterstack.com/api/v2` using Bearer authentication and `GET`
only; the token is not saved, redirects are refused, and requests stay within
the selected page and report. See the [official status-page API reference](https://betterstack.com/docs/uptime/api/list-all-existing-status-pages/).
Every section, resource, report and subscriber page must be present. Each
report needs its complete update timeline, supplied through update pages or a
matching report detail response. The reader refuses collections over 8 MiB,
5,000 records, 200 files or 50 pages per list rather than importing a truncated
source.

Use these unchanged saved envelopes: `status-page.json`, `sections.json`,
`resources.json`, `status-reports.json`, `subscribers.json` and
`status-updates-REPORTID.json`. Number later list pages for each list as
`sections-2.json`, `resources-2.json`, `status-reports-2.json`,
`subscribers-2.json` and `status-updates-REPORTID-2.json`. An unchanged
`status-report-REPORTID.json` detail response may supply the complete `included`
update relationship instead; duplicate included and list updates are carried
once. An optional original `webhook-ID.json` payload may supply its exact
documented incident or maintenance shortlink. REST reports alone have no
documented public address, so those old report links are unavailable and Lamp
does not invent `/incident/<REST-id>`.

The page response must explicitly include `published`, `password_enabled` and
`ip_allowlist`. Lamp refuses unpublished, password-protected, IP-restricted or
declared audience pages. Confirm that the page is public and unrestricted,
including that it has no visitor SSO. Lamp refuses a page whose response says
`require_sso` is on; a response without that field leaves the answer to you.
Missing `published`, `password_enabled` or `ip_allowlist` fields are refused.

Sections become groups. Displayed resource IDs identify components; underlying
monitor IDs do not. Known operational, degraded, downtime and maintenance
states map to Lamp; unknown states are refused. So is a resource whose monitor is
paused (`not_monitored`): the refusal names its ID. Resume the monitor or take the
resource off the Better Stack page, then save every response again.
Current non-operational resource states become standing claims at review time.
Historical daily availability aggregates, monitor integrations and widgets
remain source provenance, not invented incidents. Reports retain their
messages, publication times and affected resource states. Because the source
REST report has no investigation lifecycle, Lamp projects Investigating for
affected updates and Resolved for all-resolved updates or the final update of an
ended report. That projection is not a claim about the source lifecycle.
Maintenance windows need a valid end; supplied history appears on the owner
record and public maintenance page without native lifecycle notices, feed
notices or notification jobs.

Only email rows with a valid source confirmation time come across, subscribed. Unconfirmed, missing or invalid confirmation, declared
unsubscribed and unsupported channel rows are skipped with reasons. Missing
preferences or unresolved selected resource IDs are never broadened to all
components; an empty explicit selection means all. Existing subscriptions and
suppressions are preserved. The upload always holds the page's whole subscriber
list, so on a catch-up an earlier imported subscriber the list no longer names, or
names as unsubscribed, has left: the dry run says so and their subscription here is
deactivated. Someone who left and subscribed again there is subscribed here again,
unless they left in Lamp itself. Someone who subscribed on Lamp itself is not part of
that list and stays.

The source hostname stays with its owner. Cutover shows only exact supplied
links, the feeds and the unsupported `/index.json` reader. Better Stack's public
RSS address `/feed` answers with Lamp's RSS feed, so feed readers keep working once
the hostname moves. Its items carry Lamp's own IDs: a reader may list earlier
incidents once more. Update API readers to Lamp's native `/api/public/status`
endpoint. Source widgets need the same replacement described
above.

Better Stack uses its own source namespace with the same dry run, journal,
revision checks, batching and conditional undo. The additive maintenance-history
migration is included in a full installation backup and restore; a complete
undo removes its unchanged historical messages with the imported maintenance
record.

### Switch over from Better Stack

Better Stack's monitors can stay and raise the alarms. Its status page and Lamp do
not know about each other's messages, so keep to this order:

1. Import in **Move in**, or let [the agent](#let-the-agent-bring-in-a-saved-copy)
   do it from saved responses. Connect each component's monitors
   ([alerts from monitoring tools](alerts-from-monitoring-tools.md)) and test one
   alarm. Approve and import within 30 minutes of the dry run: agree on a time with
   whoever approves.
2. Move the hostname's DNS to Lamp. The alert addresses under **Connected tools** stay
   the same: they are on the hostname you sign in on. An address on a page hostname
   that no longer leads to Lamp loses its alarms while the page stays green, so replace
   one copied from an earlier version. Raise a test alarm afterwards.
3. In Better Stack, turn off automatic reports and subscriptions, and remove planned
   work that has not finished. Read each setting back. Planned work left there can
   still be announced as completed.
4. Visitors whose DNS is old can use the old page for a while. Run the import once
   more afterwards: it adds who signed up there, deactivates who left there and leaves
   the choices people have made in Lamp.

Slack and webhook subscribers do not come across. Tell them separately.

### Go back to Better Stack

Lamp has no export into Better Stack, so its page is brought up to date by hand or
through its API. Leave it in place, and keep the monitors, for as long as you may
want to return.

1. Choose a day without planned work. Turn on **Pre-launch** in Lamp, so nobody signs
   up during the move, and download **Subscribers → Import and export → Export
   subscribers as CSV** and **Settings → Export and restore → Download page data**.
2. Compare the CSV with Better Stack's list by address. Add who joined in Lamp, copy
   changed choices, and take out everyone whose state is `deactivated`.
3. Turn on automatic reports there and read the setting back. Then move the DNS and
   take Lamp's alert addresses out of Better Stack. The connections and rules can stay
   in Lamp: they work again with the same addresses if you return.
   Turn on **Settings → Notifications → Send nothing to subscribers** in Lamp, so that
   neither planned work nor somebody posting there by habit reaches anybody.
4. People can still sign off in Lamp until the former DNS has run out. Export the CSV
   once more then, and take out only who is `deactivated` in it and was not in the first:
   others may have signed up or off at Better Stack since.

Do not delete the subscribers in Lamp if you may come back: an import refuses an
export that still holds someone deleted here
(see [From setup, without a key](#from-setup-without-a-key)).

To come to Lamp a second time, follow the switch above again, and turn **Send nothing to
subscribers** and **Pre-launch** off just before you move the DNS. The import adds who
joined on Better Stack, deactivates who left there and mails nobody. Who left in Lamp
stays off. A fault that both services recorded now appears twice: delete one of the
two incidents.

Links in Lamp's mails, the unsubscribe link included, its feed items and its record
addresses stop working once the hostname has left. Take people who write to you about
it off Better Stack's list yourself.

## Instatus

Choose **Instatus**. In your [Instatus dashboard](https://dashboard.instatus.com),
right-click the project name at the top left and choose **Copy Project ID**;
that value is the **page ID** Lamp asks for. Or paste your API key into Move in
and choose **Find my pages**, then **Use this page** beside yours. Open **User settings → Developer
settings** (or [Developer settings](https://dashboard.instatus.com/developer))
to copy your **API key**. See the [official API help](https://instatus.com/help/api).

Enter the page ID for saved files or an API read. For an API read, also enter
the **API key**. Lamp uses fixed-origin `GET` requests to
`https://api.instatus.com`; it does not save the key or forward it through a
redirect. The API gives no record's public address, so Lamp also reads
`/summary.json` and `/history.atom` at the page's own `instatus.com` address,
without the key, to learn your old links. It selects the requested page from `/v2/pages`, then reads components,
incidents with embedded updates, maintenance lists and each maintenance's
detail, subscribers and audience groups. Saved files require the selected page
ID but no API key. The reader refuses incomplete
collections and input over 8 MiB, 5,000 records, 512 KiB per record, 200 files
or 50 pages per list; it never silently truncates a collection. See
[Instatus API help](https://instatus.com/help/api).

For saved responses, request `per_page=100` and save each consecutive page until
the final short or empty page. Use these unchanged JSON filenames:

- `instatus-pages.json`, `instatus-components.json`, `instatus-incidents.json`
- `instatus-maintenances.json`, plus `instatus-maintenance-ID.json` for each detail
- `instatus-subscribers.json`, `instatus-audience-groups.json`
- Later list pages add `-2`, `-3` and so on before `.json`.

Empty component, incident, maintenance, subscriber and audience-group resources
still need their empty `[]` response; the pages response must contain the
selected page. Maintenance detail is required because the list does not
establish affected components. The optional
`instatus-summary.json` (the page's `/summary.json`) and `public-history.atom`
(its `/history.atom`) preserve the exact public links they supply for a record;
neither is a complete history export. The API help uses v2 component and
maintenance lists while the official OpenAPI attaches their schemas to v1
reads; check your dry run for missing or refused records before importing.

The saved pages response cannot establish public access or the absence of
audience rules. Lamp asks you to confirm that the page and supplied history are
published and unrestricted; this is your acknowledgment, not provider
evidence. Known private, allow-listed, audience-scoped or secure-link pages are
refused, and known unpublished records are not made public. Audience groups are
access controls, not display groups. Visual parent components and their
children retain their documented grouping; conflicts, cycles and missing group
references are refused. Archived components stay behind, listed by name. Their
incidents, maintenance and subscribers come across with the components that
remain, and a record that names nothing else is not carried.

Lamp's page has one language. Names and updates come across in the Instatus
page's own language; the dry run names each record whose text in another
language is left behind.

During Instatus normalization, a missing component or visual-group `createdAt`
uses the selected page's `createdAt`, or `1970-01-01T00:00:00.000Z` if that is
also absent. A missing component or group `order` defaults to `0`. This
timestamp is a source-normalization default; Lamp timestamps native groups at
import time.

Incident update chronology uses `started`, preserving supplied creation
metadata separately. Maintenance uses its explicit end, or an end derived from
documented duration minutes when completed or configured to end automatically.
Missing or contradictory required ends are refused. Every maintenance update
is retained as history without lifecycle notices or replayed notifications.

Only confirmed, approved, email-only subscribers come across, subscribed. Instatus's
subscriber list does not say who is approved; only a saved row that says a
subscriber is unapproved leaves them behind. Unconfirmed, unapproved, unsubscribed or deleted rows and unsupported phone, webhook or chat
subscriptions are skipped with reasons. Component preferences must resolve
and are never widened. Every upload holds the page's whole subscriber list, so on
a catch-up an earlier imported subscriber the list no longer names, by record or
address, or names as unsubscribed, has left: the dry run says so and their
subscription here is deactivated. Someone who left and subscribed again there is
subscribed here again, unless they left in Lamp itself. Someone who subscribed on
Lamp itself is not part of that list and stays. Never run the import after emptying
the list at Instatus: it would stop everybody it once brought. Capability fields such as tokens, component automation
addresses and webhook credentials are omitted from retained source records.

The summary preserves exact supplied public URLs from
`activeIncidents`, `activeMaintenances` and `recentlyResolvedIncidents`, and the
history feed those of the incidents it lists, matched to management records by
source ID. Neither is complete history: links to finished maintenance are in
no feed. Old URLs missing from both are unavailable; Lamp never guesses a path or host. Supplied
incident and maintenance paths redirect to surviving Lamp records. The source's
`/history.atom` and `/history.rss` paths reach Lamp's feeds. `/summary.json`,
`/v3/summary.json` and `/v3/components.json` are unsupported. Update JSON readers
to Lamp's native `/api/public/v1/` format. The source hostname
remains outside Lamp's control.

### Switch over from Instatus

Only one page may speak at any moment. Instatus and Lamp do not know about each
other's messages, so keep to this order:

1. The Owner runs the dry run in **Move in**, or gives the saved responses to
   [the agent](#let-the-agent-bring-in-a-saved-copy). Upcoming maintenance needs an
   end: the API states one only for a window with a duration that completes by
   itself. Schedule a refused window again in Lamp after the import. That announces
   it once more, so ask first.
2. In the Instatus dashboard, turn off the reminder, start and end notices of every
   upcoming window. The API cannot: its maintenance update has no such fields.
   Do it even if the hostname moves later: from the import on, Lamp writes to the
   imported subscribers, and reminds them a day before each window. Only a window
   you bring in less than 24 hours before its start gets no reminder from Lamp: if
   Instatus has not sent its own yet, leave that one on.
   Keep the windows' automatic start and completion on, because the
   import needs them. Post nothing at Instatus from now on.
3. Run the dry run again, read what is skipped and refused, and import. The
   import sends nothing. Anything published, joined or left at Instatus after it
   needs one more import.
4. Point the hostname at Lamp ([custom domains](domains.md)). For as long as the
   old answer is remembered, some visitors still join or leave at Instatus: run
   the import once more after that time. It adds who joined and deactivates who left.
5. Post the next incident update in Lamp. Start, end, change and cancellation
   notices of imported windows come from Lamp from here on.
6. Tell text, webhook, Slack, Teams and other chat subscribers separately; their
   subscriptions do not come across. Unsubscribe links in older Instatus messages
   lead to Instatus's own pages and stop working on the moved hostname. Keep the
   Instatus page until nobody needs the way back.

### Go back to Instatus

Lamp changes nothing at Instatus, so the way back stays open for as long as that
account exists and is paid. Nothing travels back by itself:

1. Ahead of the day, repeat at Instatus by hand what happened in Lamp, with every
   notification off: who joined, with the components they chose, who left, and incidents
   published since the move.
   **Subscribers** and the page data download show the names; an agent reads totals only.
2. Download your page data in **Settings → Export and restore**.
3. Turn on **Settings → Notifications → Send nothing to subscribers** in Lamp. Nobody
   new can join there, and neither planned work nor somebody posting there by habit
   reaches anybody. Your windows can stay as they are: they start and end in silence.
4. Take Lamp's alert addresses out of your monitoring tools, or leave them: an alarm
   there tells only you.
5. At Instatus, turn the windows' start and end notices on again.
6. Point the hostname back and publish only at Instatus from then on. When the former
   answer is forgotten, repeat there once more who joined or left in Lamp since step 1,
   and nobody else. From then on people come and go at Instatus: whoever stands in Lamp
   and not there may have left there, and whoever left in Lamp and stands there may have
   come back. Adding the one writes to somebody who left; removing the other loses them.

Links to Lamp's own incident pages, `/feed.atom`, and the manage and unsubscribe
links in Lamp's messages stop working on the hostname. Someone who asks to leave
has to be removed at Instatus by hand.

### Come back to Lamp a second time

Follow the switch-over order again, with these differences:

- Before the dry run, delete at Instatus the incidents you copied there from Lamp,
  or they stand twice. Keep those that began at Instatus, even if you added Lamp's
  updates to them.
- A **Native edit conflict** in the dry run is no loss: that record was changed in
  Lamp since the last import, so Lamp keeps its own version. Expect it for components
  that had incidents in Lamp, for incidents that came from Instatus and went on in Lamp,
  for windows that started, ended or were changed there, and for people who left or
  changed their choices there.
- Someone who left in Lamp and later subscribed at Instatus stays off. The owner's dry
  run lists them as **Subscribed at Instatus, left in Lamp**: ask them to subscribe again
  on Lamp's page.
- The import deactivates people it once brought in who have since left at Instatus.
  Someone who signed up in Lamp directly and left at Instatus stays subscribed.
  Remove them in **Subscribers**, but only after the last import of this move (step 4):
  a deletion [closes every later import](#from-setup-without-a-key). Until then Lamp
  still writes to them.
- Turn **Send nothing to subscribers** off just before you point the hostname at Lamp.
  What waited is never sent; the next notice reaches everybody.

## Let the agent bring in a saved copy

For Instatus and Better Stack the agent works from saved API responses, with the
same sign-in and the same permission as [Statuspage](#statuspage). It never gets the
API key, and Lamp refuses an upload that carries one:

1. The Owner opens **Move in**, enters the page ID and the key, and chooses **Run dry
   run**. Lamp uses the key for that read and forgets it. **Download these saved
   responses** then gives one file with everything Lamp read.
2. The Owner confirms that the page and its history are public, and puts the file in a
   directory only the agent's account can open (`chmod 700`). It holds the
   subscribers' addresses: keep it out of Git and delete it after the move.
3. The agent runs the dry run, then the import:

   ```sh
   rer signin --as operator --json | node --experimental-strip-types scripts/move-in-saved.mjs \
     --source instatus --page-id PAGE_ID --responses /absolute/private/path --history-is-public --preview
   ```

   Leave `--preview` out to import. For Better Stack, use `--source betterstack`
   without `--page-id`. The directory may hold the separate response files instead of
   the one download.

The output counts each kind of record and lists under `notCarried` what stays behind,
by the old service's IDs. The import sends nothing. Each later run needs a fresh
copy: an old one brings back nobody who has joined since. Whoever Lamp knows to have left
after it stays stopped. Undo with `--source instatus --undo PLAN_ID` and a fresh sign-in.

## Business import door

The door opens when the owner links Lamp to the Business with the signed link. There
is no second consent in Lamp and no variable to set where it is deployed. The owner
turns it off, and back on, on the **Agents** page under **Records coming in**; **Allow
Business imports** in Settings → Export and restore is the same switch.

| State | New imports | Status and undo |
| --- | --- | --- |
| Linked | Open | Open |
| The owner turned imports off | Refused | Open |
| Agents are paused | Refused | Open to the Business and the owner |
| The link ended | Refused. The owner can open them again for Lamp's own rer agent; the Business stays out | The owner, and Lamp's own agent once the owner opened them again |
| `RER_IMPORT_DOOR=off` where Lamp is deployed | Refused | The owner only |

A refusal is 403 `imports_closed`, and its `details` say who can open the door
(`message`) and where (`next`). Only the holder of a valid grant sees it; every other
request gets 404. The answer to `POST /api/rer/owner-claim-status` names the state in
its `rer-import-switch` header: `open`, `off`, `paused`, `ended`, `deployment` or
`unlinked`.

An installation that already carries `RER_IMPORT_DOOR=on` keeps working, and an
update keeps the setting a Worker holds. Without a link, the door stays closed until
the owner turns it on in Settings, or until the first owner claim where that setting
is `on`. The trusted grant key selector
in Settings → Export and restore permanently revokes a key immediately. Opening the
door again does not restore a revoked key; provisioning must rotate to a new key id.
The door uses the installation ID, issuer, app origin and ES256 public keys from
owner-claim trust. After setup, Business import grants must name the stored
Owner's current sign-in email. Move in keeps using the same stored owner ID after
an email change. It never accepts an operator cookie as an import grant.

### What Business sends

Business uploads the same UTF-8 JSON envelope as Move in: `source`
(`statuspage`, `betterstack`, `instatus` or `sorry`), `files` (the unchanged
saved responses as `{name,text}`), and the same optional `pageId`,
`publicAccessAcknowledged` and `publicUrl` fields as Lamp's move-in form. The
grant namespace equals `source`. For saved authenticated Sorry responses only,
set `"subscriberMode": "inactive"` in the uploaded JSON envelope to retain
preferences inactive. Omission or `"live"` selects the existing active default.
The option belongs to the reviewed bytes. Apply accepts only the plan ID and
reviewed fingerprint. In `plan` and `reconcile`, read
`subscriberReconciliation.subscriberMode` and `basis` (review or native).
`source` equals `mapped` (active) plus `inactive`, `suppressed`, `unsupported`,
`duplicate` and `unresolved`. In inactive mode, match each `unresolvedRows`
entry's `sourceId` and `code` to the saved files and `reasons` list. Keep these
reports private. The saved responses must fit Lamp's 8 MiB /
5,000 record limits; the envelope, which carries them as JSON text, may take
16 MiB. Upload chunks, per-action
grants, plan fingerprints, reconciliation and bounded undo follow the
[Base door protocol](../modules/import-kit/src/door/README.md). Original bytes
stay in this installation.

For a large export, send `{ "uploadId": "...", "stepped": true }` to
`POST /api/rer/import/plan`. While the response is `{ "state": "preparing" }`,
repeat the same request with a fresh single-use plan grant. If the door returns
`catchup_required`, add `"catchup": true` and keep it on subsequent requests.
The finished response supplies the plan ID and fingerprint for approval.

After approval, repeat the same apply body with a fresh apply grant for each
request while the returned job is `queued` or `applying`. Keep the original
approval record, approval time and reviewed fingerprint on each grant. The job
keeps its committed row position across retries. When a multi-batch import
completes, Lamp queues the public page and feed rebuild.

Lamp's door accepts the four sources Move in offers, `statuspage`,
`betterstack`, `instatus` and `sorry`, one namespace each, on one server-owned
allow-list shared with the owner's Move in: a grant for any other answers 403
`unknown_import_source` (Move in answers 400) before anything is stored. An
apply that fails ends that plan, which says why in **Your imports**; plan the
upload again and approve its new fingerprint. A plan applies within 30 minutes
of its dry run, as Move in's does: after that its apply, and a plan of the same
upload, answer 409 "This dry run has expired. Run the dry run again." (the plan
refusal names the expired `planId`) and store nothing; undo that plan, then plan
the upload again. A request too large for one
request's D1 reads answers 413 `import_door_too_large` and writes nothing.

The door calls Lamp's existing readers, native mapping and target adapter. A
plan makes no native changes. Applying requires the exact reviewed fingerprint
in both the signed approval and request body. **Your imports** shows the
Business owner, approval time and fingerprint alongside the ordinary Undo and
Cutover links. Owners can undo their imports even after disabling the door or
revoking its grant key; snapshots must be undone newest first.

A later upload to the same namespace is a catch-up. Records whose saved
responses did not change stay as they are, including the subscribers and
templates that namespace already brought in. A changed record is replaced in
place, keeping its id, public reference and display order, unless you edited it
in Lamp: then it is kept and listed as a conflict. Each catch-up also replaces
the namespace's source record, which names the saved responses and review time
it came from. For Statuspage, the same standing Business approval covers additions
and corrections to any share of the original page, within the signed grant’s
quotas. Every apply uses its own dry-run fingerprint. A missing source record,
a conflict with an edit in Lamp, or a rejected or newly unmapped record still
stops a standing catch-up. Other sources also require the changes to affect
less than 5% of the previous snapshot.

When a move is done, Business keeps the old tool's final export with the door's
`archive` action (in this installation's database, as `business-archive/<tool>/<time>`)
and proves it restores with `restore-check`, which reads the archive with the same
readers and writes nothing to the page. Both are grant only, and an erasure
withdraws the archive's bytes as it does the door's other content.

While Business moves a page to Lamp it checks the move with one signed read,
`POST /api/rer/cutover-status`, on the same trust: an RER grant of action
`cutover-status` under the owner-claim keys, refused 403 for a revoked key,
another action, installation or owner, or an expired grant, 401 without a grant,
405 for anything but POST, and 404 when RER's trust is not configured. It reads
and changes nothing else. Given `{since}` (an ISO time) it answers counts and ids
only: the old addresses Cutover lists (their total and up to 25 `{path, target}`
pairs), how many components, incidents and maintenance windows Lamp holds,
active and pending subscribers, incidents,
maintenance and subscribers created in Lamp since (imported records excluded), and
each alert source's id, kind and receipts since. It never returns a name, title,
address or secret.

For a public Sorry page, Business can also have Lamp read the page for it:
`POST /api/rer/source-capture`, on the same trust and only while Business imports
are on. It takes an RER grant of action `source-capture` under the owner-claim
keys (401 without a grant, 403 for a revoked key, another action, installation or
owner, or an expired grant, 405 for anything but POST, 404 when RER's trust is not
configured, 403 `imports_closed` with who can open them and where while a linked
Lamp's imports are closed, and 404 `import_door_off` while they are closed without a link) and
`{"source":"sorry","publicUrl":"https://<host>","maxBytes":<1 to 16777216>}`, at
most 4 KiB. Lamp reads the page keylessly, as **Run dry run** on a public page
does: four fixed GET paths on that origin, no credential, no redirect followed, at
most 120 s and `maxBytes` of responses. It checks the answer with its own Sorry
reader, then answers the bundle the door's `uploads` and `plan` take
(`source`, `publicUrl`, `publicAccessAcknowledged: true`, `files`). A refusal is
`{"error":<code>}` alone: `source_restricted` (409, a private, password, SSO,
unpublished or audience-scoped page), `source_invalid` (422), `source_unreachable`
(502), `capture_too_large` (413), `capture_timeout` (504) or `invalid_capture`
(400). It never writes: no record, upload, plan, nonce or setting changes, and
nothing is logged about the page. The dry run and your review still come before
any import. Managed hosting answers it: this keyless read is the one outbound
read it makes, with Move in's.

Saved text carries over byte for byte, including U+0000, emoji, combining marks
and right-to-left text; half of a surrogate pair with no partner reads as U+FFFD
(�). A field Lamp shortens is cut between characters, never inside one.
For reconcile, catch-up and undo, Lamp reads its imported records with one
query per table, not one per record.

Business applies the same subscription states as Move in. Its dry run returns
`subscriberChannels` with `read`, `carried`, `notCarried` and an `inactive` count
when it retained pending or deactivated subscriptions. Imported history never queues notices.
