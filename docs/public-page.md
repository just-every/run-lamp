# Your public status page

The page host serves your public status page at `/`, history at `/history`,
the Atom feed at `/feed.atom`, and the embed script at `/widget.js`. In Settings,
choose how customers recognize the page and where its widget may run.

## Set branding and widget access

In **Settings**, edit the page name, tagline, hostname, accent color, time zone
and footer credit. Upload a logo or remove it; Lamp serves the logo from its own
origin and generates the status favicon and social image. List the full origins
where you embed the widget. The widget refuses requests from other host origins.

Add the single script tag for `/widget.js` to your product page. It displays the
overall status and unresolved incident information from the public snapshot.

## Status pages for operators

In **Settings → Page → Status pages**, add a **Staff** or **Operators only**
page. Each has its own fixed path on the operator host, branding and
component selection. Every active operator signed in to this Lamp can read
both types, including Viewers. Everyone else receives a sign-in screen with
HTTP 401. Page-specific reader grants are a planned capability.

When publishing an incident or scheduling maintenance, choose the status
pages that should show it. Records published only to protected pages stay
off the public page, public feeds, widget and public API.

## Read history and uptime

History lists resolved incidents and completed maintenance for the previous
12 months and links to earlier populated months. Each `/history/YYYY-MM` page
links to adjacent months with records and to permanent incident pages, including
imported history. These pages work without JavaScript and remain available from
the published snapshot when the database is unavailable.

The oldest mark is on the left and today is on the right. Point at, tap or
focus a mark to see its period. Select a listed incident to read its timeline.
Use the arrow keys or slide a finger along the bar. **Home** and **End** go
to the oldest and newest marks. **Escape** closes the details.

On the default page, **Updated** can change while a focused mark still
shows the earlier record. After a correction, press **Escape**, move focus
outside **Components** and wait for the next refresh. To check straight
away, reload the page.

**Daily marks** cover the component's recorded states, normally over 90 days.
Days follow the page's time zone. By default, Down and Partly down count in
full, Slow counts at half weight and Maintenance counts as zero. To compare
time Down, use **Recorded time** on each day. If the breakdown is missing,
even zero weighted minutes cannot establish how long the service was Down.
For example, 30 minutes Down and 60 minutes Slow count as 60 weighted minutes.
Another service could have been Down for 60 minutes and lost the same amount.
Those totals alone cannot tell you whether the services were Down together.

**Incident duration** runs from opening to resolution, or to the time shown
for the latest snapshot while the incident is open. It covers the whole
incident, even on a mark for just one day or month. **Peak impact** is the
most severe state reported across the affected components. Follow the
incident link to read what was reported at the time. A notice can keep its
original wording when a daily record changes. A difference alone does not
prove a correction. Operators can check the component's **History** for
corrections. Use the UTC offsets if the clock repeats an hour.

For example, a machine goes Slow at 08:12 UTC and Down at 09:12 UTC. At
09:48 UTC the incident has been open for 96 minutes. The machine has been
Down for 36 minutes. The daily mark counts 66 weighted minutes, including
half of the first hour.

On the default page the key under **Components** explains the colours.
Green means at least 99.9% up, amber means 99.0% to under 99.9%, red means
under 99.0% and grey means no record. A notice alone does not colour a mark.
The History minimum can hide a short resolved notice from the details while
its effect still counts toward availability.

The **All time, every service** bar counts the time any public component was
affected. Each mark covers a month. Longer histories group months into up to
36 marks. A component or group shows its own all-time bar only where its
colours differ from the page's.

All time counts every public incident, including history brought in through
**Settings › Move in**. On each affected component, the calculation applies
the weight of the incident's peak impact to the whole incident, even when the
state changed. Where incidents overlap, only the most severe one counts.
Scheduled maintenance does not count.

The page shows when its record starts. Within that record a component's
all-time figure starts at its uptime start date if set, otherwise at its
creation or its first incident, whichever is earlier. A group combines the
downtime of its components over their tracked time. Lamp works these figures
out when it builds the stored page, so a page view reads nothing from the
database.

The public page, feed and widget show published information. Internal components
and incident notes are not included in those public surfaces.

## Accessibility evaluation

Read the [Accessibility Conformance Report (VPAT)](accessibility/vpat.md) for the current release, measured surfaces and evaluation limits. It is also served on the operator app host at `/docs/accessibility/vpat`, without sign-in. This report does not claim conformance for private pages, email clients or surfaces that have not been evaluated.


## Older history

The retained current snapshot includes current incidents and maintenance, the latest
50 public completed incidents and maintenance windows, and the last 90 days of component
observations with the boundary facts needed for correct uptime. The history page
shows up to 50 completed records per page. A page can be empty when the previous
one was full or the History minimum hides short incidents. If **Older history**
is available, follow it to continue, even from an empty page. From the index
this can take you past the last 12 months. On a month page it stays in that
month. Internal-only records do not consume public history slots.
Atom and RSS publish up to 50 recent events with a `rel="next"` link for older
entries in their twelve-month window. Component feeds keep their component filter
on subsequent pages. Native incident and maintenance JSON collections expose the
same explicit page size and a `nextCursor` until the complete collection is read.
Compatibility collection responses link to those full collections and history.

Repeated HTML footers share one retained copy; each served document keeps the
complete original footer and component resources. The retained bundle still has
the same 25 MiB limit.

Current status, summary and the first history and global feed pages remain
snapshot reads. A cold older page uses indexed bounded reads and is cached with
its generation outside the retained current bundle. Previously cached pages can
continue serving during an origin failure. No older page is silently folded into
the current bundle as the installation's history grows.
