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

The public page shows a 90-day uptime window for each visible
component. It counts Major outage and Partially unavailable as full downtime,
Degraded performance as half downtime, and Under maintenance as no downtime.
Lamp computes this from component state history, and the page states the method.
Under the components the page names two dates for what they are: availability is
counted since the earliest visible component's recorded start (its creation, here or
on the page it moved from, or its uptime start date), and, when they begin later,
incident and maintenance records since the oldest public incident or maintenance
window Lamp stores.

Every bar names its ends: its oldest mark on the left and **Today** on the right.
A mark's colour follows how much of its period was lost, in weighted downtime
minutes: green at 99.9% up or more, amber from 99.0% to under 99.9%, red under
99.0%, and grey with no data. A notice alone does not colour a mark, so a
one-minute blip in a quarter stays green. The key sits under the Components
heading. Point at, focus or tap any mark to see its period, the share up, the
time lost and the worst state, and each public incident in that period with a
link to its notice; the arrow keys move along a bar.

Above the groups, one **All time, every service** bar shows the whole stored
history with one mark per month (longer histories fold several months into each
mark, up to 36 marks). It counts the time any public component was affected. A
component or group shows its own all-time bar only where its colours differ, or
only its figure where just the figure differs. All time counts every public
incident, including history brought in through **Settings › Move in**, from its
start to its resolution, or up to now while it is still open, on each component
it affected. Each incident counts at the downtime weight of its impact, and when
incidents overlap only the most severe one counts. A component's record starts
at its uptime start date when one is set, otherwise at its creation or its first
incident, whichever is earlier. A group combines the downtime of its components
over their tracked time. Scheduled maintenance does not count. Lamp works these
figures out when it builds the stored page, so a page view reads nothing from
the database.

The public page, feed and widget show published information. Internal components
and incident notes are not included in those public surfaces.

## Accessibility evaluation

Read the [Accessibility Conformance Report (VPAT)](accessibility/vpat.md) for the current release, measured surfaces and evaluation limits. It is also served on the operator app host at `/docs/accessibility/vpat`, without sign-in. This report does not claim conformance for private pages, email clients or surfaces that have not been evaluated.


## Older history

The retained current snapshot includes current incidents and maintenance, the latest
50 public completed incidents and maintenance windows, and the last 90 days of component
observations with the boundary facts needed for correct uptime. The history page
shows up to 50 completed records per page. Use **Older history**, a month link, or
an incident's permanent address to reach older records; nothing is deleted.
Internal-only records do not consume those public history slots.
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
