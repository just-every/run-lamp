# Changelog

## 1.11.133

**See how your public Statuspage history looks in Lamp.** [Run Lamp on your computer](https://run-lamp.com/run), open the private link after `RER_OPEN` and enter the website that links to your public Statuspage. Choose **Read website**, review the services, tick **Bring its incident history too** and choose **Looks right, open Lamp**. Open **View your page** and then **History**.

This first look takes a snapshot without an API key. Services start **Operational**. Lamp copies eligible resolved and postmortem incidents among the newest 50. It leaves out open incidents, maintenance and followers. It sends no notices and does not follow later changes. Your Statuspage stays as it is. For a full transfer, use **Settings → Move in** in the installation you plan to keep.

**Visitors can open more of that history.** On a new public Statuspage import, a notice about the whole page or only about retired services now appears in History. Lamp shows the former names when the public feed supplies them. Leaving a current service out does not turn its incidents into page-wide notices. An incident that names an omitted service only in its updates can still appear privately.

Upgrading keeps earlier hidden incidents private. It does not undo an import or read your source again. To see the new behavior without disturbing an earlier import, try a fresh local installation.

**Past incidents no longer fill Follow-ups with overdue reports.** Imported history owes no report in Overview, the report list or the incident itself. This includes earlier imports. You can write an optional report. Once you publish a live update in Lamp, the usual rules apply. Reopen and resolve a severe incident and the seven days start at that new resolution. Publishing a report or waiving it with a reason stops reminders.

The earlier limits on late entries still apply. After a late resolution, Lamp can refuse the next late entry on the same component because it cannot reconstruct the state history. The draft stays and nothing is published. Detaching a component can remove the incident link from the day's detail while keeping its downtime. Where the calendar date repeated just after midnight, some minutes can fall on the wrong day. Lamp cannot correct an old entry for a deleted component and leaves imported history as the source told it. Follow-up webhooks about an old entry repeat its original component changes.

We checked these changes with fictional records and simulated email. No real message was sent.

### Updating an existing installation

From v1.11.132 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain, use a version-only deploy.

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy.

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the new version at `/health` on the app host. Review a previously imported incident in History and in Overview. Its visibility stays the same and a historical-only incident should no longer owe a report. Check that a live report deadline is still there. Do not undo or repeat an import as part of the update.

### Putting back

Return to signed v1.11.132 on the same stores. Practise first on a complete copy of the stopped, newest installation. Keep the original untouched and block delivery independently of Lamp. Never go back with notifications waiting. Keep all later updates, drafts, reports, subscriber choices and settings. Do not restore an older database, replay an import or resend updates.

On your own domain, run this from the same checkout before switching its source back.

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Check the returning version at `/health` and confirm the latest incident, draft, report and visitor history. Page-wide incidents imported on v1.11.133 keep their visibility. New public imports on v1.11.132 have the old limitation and silent history can show overdue reports again.

For older installations, v1.11.115 can attempt held notices on return because it does not enforce the pause. Keep delivery isolated and avoid returning to that version with notices waiting.

## 1.11.132

Your public history, feeds and brief now match what happened when an entry is made late or corrected.

**A late resolution no longer announces a recovery that did not happen.** If you resolved an incident with a past time while another incident still held the component down, the incident page and both history pages said "Slow → Working". They now say the component remains down, as they already did when you resolved it on time. Lamp looks at what held the component at the time you chose, so a problem that has ended since still counts and one that began later does not. The preview shows the same words. Status, downtime and exports were right and have not changed.

Entries published this way before the update are corrected when read. Their stored records stay as they were. Lamp cannot correct an entry whose component you have since deleted, and it leaves imported history as the old page told it. Follow-up webhooks about an old entry repeat its original component changes.

**The brief follows a correction.** When you edit a published update, the open **Brief** shows the new wording at once. A draft Lamp prepared earlier keeps its words and says its source was corrected. The note goes once you save your own changes to that draft.

**Feeds say when work happens.** Atom and RSS now show the affected components and the window each maintenance notice announced, so a notice that changes only the dates makes sense. A component's feed keeps a late correction to an older incident even after many newer ones have been resolved.

**A dry run no longer guesses who was told.** It compares what the two pages show. It lists channel counts separately, marks missing counts as unknown and no longer claims that equal numbers mean the same people.

The overall uptime figure is now added up before it is rounded. It could read 30.60% beside a component's own 30.61%.

Three older faults remain. After a late resolution, Lamp can refuse the next late entry on the same component and say it cannot reconstruct the state history. Your draft stays and nothing is published. If you detach a component from an incident, that day's detail loses the link to the incident but keeps its downtime. In the rare time zones where a date came round again just after midnight, such as St John's in 2009, some minutes can fall on the wrong day. Dates in 2026 are right.

We checked this release with invented records and simulated email. No real message was sent.

### Updating an existing installation

From v1.11.131 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain, use a version-only deploy.

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy.

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the new version at `/health` on the app host. Lamp rebuilds its public pages and feeds on the first scheduled run after the deploy. If you resolved an incident with a past time while something else held its component, open that incident's page and check the last entry. Feed entries keep their IDs and times, so a feed reader may keep the text it already has. Lamp sends no notice for any of this.

Make a new dry run if you relied on an earlier one to retire a notice script. Earlier runs still open and say what they cannot show.

### Putting back

Return to signed v1.11.131 on the same stores. Practise first on a stopped, isolated copy that cannot send. Never go back with notifications waiting. Keep all later updates, drafts, subscriber choices and settings. Do not restore an old database, replay an import or resend updates.

On your own domain, run this from the same checkout before switching its source back.

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Check the returning version at `/health` and confirm the latest incident and draft. On v1.11.131 the entries this version corrected on reading say "Working" again, and a new late resolution has the old fault. Those published on v1.11.132 keep their words. A dry run made on v1.11.132 does not open there. Run it again.

For older installations, v1.11.115 can attempt held notices on return because it does not enforce the pause. Keep delivery isolated and avoid returning to that version with notices waiting.

## 1.11.131

People who follow an incident directly can still receive updates, corrections and the resolution even if you clear every box in **Notify**. Those boxes control page subscribers and connected accounts. Lamp now shows the distinction beside **Publish update** and inside **Notify**.

An owner or admin can resume sending while you write. Lamp labels a pause as the last check and checks again when you return to the draft, reopen it or open **Notify**. If you see **Sending status unknown**, reopen **Notify** to check again. Your text and choices stay in place. You can still publish, so if the update must stay quiet, wait until you know who could hear.

**Send nothing to subscribers** in **Settings → Notifications** covers both audiences while it is on. Resuming skips notices held during the pause. Operator alerts are separate. This release changes the guidance only.

### Updating an existing installation

From v1.11.130 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain, use a version-only deploy.

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy.

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the new version at `/health` on the app host. Reload Lamp and open **Notify** on an existing public incident draft. Check the page channels and the warning about incident followers without publishing. Check the current sending setting in **Settings → Notifications**. A last check can go stale before publication. Keep the existing setting. The v1.11.129 guidance on setting aside pending import approvals still applies.

### Putting back

Return to signed v1.11.130 on the same stores. Keep all later updates, drafts, subscriber choices and settings. Do not restore an old database, replay an import or resend updates.

On your own domain, run this from the same checkout before switching its source back.

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Check the returning version at `/health` and confirm the latest incident and draft. On v1.11.130 a returning author can see stale advice about a pause. Even when **Notify** says **No one**, direct followers may hear. Check the current setting and account for followers before publishing.

For older installations, v1.11.115 can attempt held notices on return because it does not enforce the pause. Keep delivery isolated and avoid returning to that version with notices waiting.

## 1.11.130

On a busy status page, **Older history** could skip a resolved incident when the page hid short incidents and listed older maintenance. You can now follow the link to find the incident in the month it was resolved, with its original updates and duration.

Each page lists up to 50 records. If a page is empty, look for **Older history**. More records may follow. If you saved a link to a later page before this update, start again from **History** so you pick up any entries the old link skipped.

### Updating an existing installation

From v1.11.129 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain, use a version-only deploy.

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy.

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the new version at `/health` on the app host. A saved page can still show the previous history until the public snapshot rebuilds. After the next successful refresh, open `/history` in a fresh tab. Follow **Older history** and compare a known incident with its permalink and affected component. Keep the current history minimum and notification settings. The v1.11.129 guidance on setting aside pending import approvals still applies.

### Putting back

Return to signed v1.11.129 on the same stores. Keep all later records. Do not restore an old database, replay an import or resend any updates.

On your own domain, run this from the same checkout before switching its source back.

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Check the returning version at `/health` and reload the public page after the next successful refresh. On v1.11.129, filtered history can skip an incident again. Use the incident permalink or the affected component’s daily record to check it.

## 1.11.129

Two saved Sorry lists can have the same totals and different subscribers. Count eligible email subscriptions with `--count-only` or compare two complete copies with `--compare-from` before uploading anything. The offline comparison points to changed rows in the originals without printing addresses. Use your capture records to tell which copy came last.

A new active subscriber-only preview replaces your pending preview for the same public import, even after a restart. Check `earlierImports` for active subscribers whose choices differ or who are missing, disabled or withdrawn in the new copy. An import only adds eligible subscriptions. Existing choices and opt-outs stay in place. Resolve conflicts separately, even when there are zero additions.

### Updating an existing installation

From v1.11.128 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain, use a version-only deploy.

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy.

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the Worker version at `/health` on the app host, the published history and feed, subscriber states and delivery settings. Upgrading alone imports nothing. Set aside pending approvals and review again after a version change. Keep both originals, the capture order, plan IDs and fingerprints private.

In Settings → Move in → Sorry, choose **Check public import** and follow **Subscriber-only Sorry batches** in `docs/moving-in.md`. Reconcile any applied batch first. Compare complete copies locally and check subsequent changes, including opt-outs. The comparison cannot establish consent or current Lamp preferences. Use the latest complete copy for a fresh `--subscribers-only` preview. Preview stores private records. The ordinary Move in form can also import history.

Only approve the exact reviewed plan and fingerprint under existing authority. A result of `already imported` gives the original receipt. Reconcile that plan to check it against Lamp. The import sends nothing, but active subscribers can receive future updates under the existing settings.

### Putting back

Return to signed v1.11.128 on the same stores. Returning code leaves applied subscriptions active. If a batch needs reversal, reconcile it first. With separate approval, use its subscriber-only undo and reconcile again before switching versions. Undo keeps edits, opt-outs and records in use. Preserve the current public import, private evidence, audit and delivery records. Do not restore an old backup, replay an import or resend anything.

v1.11.128 can reconcile committed batches but lacks the offline comparison, earlier-batch summary and protection against superseded approvals. Discard pending plans and review again on the version you will use. Never rely on an earlier preview being refused there.

On your own domain, run this from the same checkout before switching its source back.

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Check the returning version at `/health` on the app host. Confirm the published notices, subscriber states, delivery settings and pending work are as expected.

## 1.11.128

Already moved a public Sorry page to Lamp? You can now review and bring over just the eligible email subscribers. In Settings → Move in → Sorry, choose **Check public import**. Follow the subscriber-only instructions in the moving-in guide. The usual Move in form can also import old incidents and maintenance.

Check the saved export, review the component choices and exclusions, then approve the exact subscriber-only plan. Lamp respects recorded withdrawals and local stops. Existing subscriptions and inactive preferences stay as they are. The import leaves public history and delivery settings alone and sends or queues no messages. New active subscriptions can receive future matching updates under your current settings. Check mail delivery separately.

### Updating an existing installation

From v1.11.127 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain, use a version-only deploy.

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy.

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the Worker version at `/health` on the app host. Confirm the existing status page and feed still match. Upgrading alone carries no subscribers. If you already imported public Sorry history, check that import first. A ready result leaves management parity and consent unverified. Follow **Subscriber-only Sorry batches** in `docs/moving-in.md` with a private, complete saved copy and explicit owner approval. Keep `--subscribers-only` on preview, apply, reconcile and undo. Reconcile the result before relying on it. Keep the plan ID and reviewed fingerprint private.

### Putting back

Returning the Worker leaves active subscriptions active. If the owner wants to reverse a carry, first reconcile the plan on v1.11.128. Use the same operator and a fresh sign-in for each command.

```sh
rer signin --as operator --json | node --experimental-strip-types scripts/move-in-sorry.mjs \
  --subscribers-only --undo PLAN_ID --reviewed-fingerprint SHA256
rer signin --as operator --json | node --experimental-strip-types scripts/move-in-sorry.mjs \
  --subscribers-only --reconcile PLAN_ID
```

Check the reversed and retained counts. Undo keeps later reader decisions and records still in use. v1.11.127 cannot manage the active batch or read a zero-page template collection. Return to signed v1.11.127 on the same stores. Keep the current public import, subscriber choices, private batches, audit and delivery records. Do not restore a backup, replay either import or resend updates.

On your own domain, run this from the same checkout before switching its source back.

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Check the returning version at `/health` on the app host. Confirm the published notices, subscriber states, delivery settings and pending work are as expected.

## 1.11.127

On phones, Lamp’s Calm layout gives the page name its own line above the email form or updates notice. Longer names can wrap, and the full email field stays in view with or without JavaScript. Reload an open tab to see the new layout.

On large status pages with email updates enabled, the initial HTML can still exceed 50 KiB compressed on the Default and Calm layouts. In our 200-service examples, both layouts published with all services and records intact.

### Updating an existing installation

From v1.11.126 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain, use a version-only deploy.

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy.

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the Worker version at `/health` on the app host. The previous page can remain visible until a successful publication or scheduled refresh, normally within about five minutes. After the page rebuilds, reload the status page on a phone. Check the page name, email form or updates notice, latest reading and a corrected day.

### Putting back

Return to signed v1.11.126 on the same stores. Keep current readings, corrections, incidents and delivery records. Do not restore a backup, rewind the snapshot pointer, replay updates or resend notifications.

On your own domain, run this from the same checkout before switching its source back.

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Check the returning version at `/health` on the app host and let it publish a fresh page. Reload and confirm the latest reading and corrected day. The Calm page name and updates notice can overlap again on a phone.

## 1.11.126

Lamp sends less HTML for busy status pages. You can still open each service’s daily and monthly records, follow incident links and compare distinct performance graphs. On narrow Uptime pages, the updates notice now has its own row so you can read the page name.

- **Returning to an open tab.** An Uptime or Regions tab left open on v1.11.125 can reload once when it receives the first new page. You may need to reopen your selected day.
- **Checking a correction.** Ordinary refreshes keep your place. On the default page, **Updated** can advance while the selected day still shows the earlier record. Press **Escape**, move focus outside **Components** and wait for the next refresh, or reload to check immediately.

Graph sampling and duration calculations are unchanged. Check the source readings for the time of a peak. For a period that includes part of a day, use the daily details because the whole-day caption omits fractions.

### Updating an existing installation

From v1.11.125 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain, use a version-only deploy.

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy.

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the Worker version at `/health` on the app host. The previous page can remain visible until a successful publication or scheduled refresh, normally within about five minutes. After the page rebuilds, reload and check the latest reading, a corrected day and its incident link.

### Putting back

Return to signed v1.11.125 on the same stores. Keep current readings, corrections, incidents and delivery records. Do not restore a backup, rewind the snapshot pointer, replay updates or resend notifications.

On your own domain, run this from the same checkout before switching its source back.

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Check the returning version at `/health` on the app host and let it publish a fresh page. Reload and confirm the latest reading and corrected day. Large pages can again exceed 50 KiB compressed, and the updates notice can overlap the Uptime title on a phone.

## 1.11.125

To compare time Down, open each service’s daily mark and read **Recorded time**. A day with 22 minutes Down and 148 minutes Slow costs 96 weighted minutes at the default weights. Only 22 of those 170 minutes were Down.

- **Check what the notice covers.** The link opens the original notice. Its wording can stay the same when the daily record changes. Duration and peak cover the whole incident. A difference alone does not establish that anyone corrected the record.
- **Look for a breakdown.** If the day shows a notice and weighted loss alone, the details say that state times are missing. Even zero weighted minutes cannot tell you how long the service was Down without those times.
- **Choose a day on Calm.** On phones, the daily marks have more space above the monthly bar. After sliding along the bar, you may still need to tap Close again.

The calculations, notices, links and public API are unchanged.

### Updating an existing installation

From v1.11.124 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the new Worker version at `/health`. The previous public page can remain visible until the next successful publication or regular refresh, normally about five minutes. Reload open tabs after the page rebuilds. Open a day with a notice, check the recorded times if available and follow the link to the original incident.

### Putting back

Return to v1.11.124 code on the same stores. Keep the current records of incidents, maintenance and deliveries. Do not restore a database backup or replay any updates or notifications.

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

After the next successful page build, reload open tabs. On v1.11.124, check the component’s History if a day lacks state times. The earlier page omits the new guidance and the extra space between bars on Calm.

## 1.11.124

Two services lost 60 weighted minutes during a two-hour incident. Which was Down longer? Open each service’s daily mark. One was **Down 30 min** and **Slow 60 min**. The other was **Down 60 min**. By default, each minute Slow counts as half a minute lost. The totals alone cannot tell you whether the outages overlapped.

- **Read a corrected day.** Each daily mark uses the component’s corrected history in the page’s time zone. The incident duration and peak still cover the whole notice. The weighting and the public API are unchanged.
- **Compare CSV downloads.** In **Components**, open a component, choose **History**, select a month or quarter and download a fresh CSV after a correction. For the same component and period, compare the UTC times after `generated-` in the original filenames. A tie or missing time leaves the order unknown. A later export can still predate a correction. The CSV columns stay the same. Clear the filename option for the previous name. Direct CSV requests keep that name unless you ask for `filename=dated`.
- **Follow older records.** A blank continuation in public History describes only that page. Follow **Older history** if available. On a month page the link stays within the month.
- **Find a renamed component.** On the default page, **Feeds and badges** keeps the matching links and keyboard focus when the name refreshes. Amber badges use darker text for readability.

### Updating an existing installation

From v1.11.123 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the new Worker version at `/health`. A saved public page can show its previous content until the next successful publication or regular refresh, normally about five minutes. Reload open tabs after the page rebuilds. Check a corrected day on the public page and download the matching period in History. Existing downloads stay as saved.

### Putting back

Return to v1.11.123 code on the same stores. Keep the current records of incidents, maintenance and deliveries. Do not restore a database backup or replay any updates or notifications.

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

After the next successful page build, reload open tabs. On v1.11.123, use the timeline and corrected component history to check minutes Down. Reload to confirm renamed badge links and check dates on older History pages. New CSVs use the previous name and direct requests must omit `filename=dated`. Keep your dated files and record the export time separately for new ones.

## 1.11.123

An incident lasted 96 minutes. Was the service Down that whole time? If it was Slow for an hour and Down for 36 minutes, Lamp now shows **Incident duration 1 h 36 min** and **Peak impact Down** separately. The daily record still counts 66 weighted minutes lost with the default weights.

- **Read the timeline.** Point at a day or month, tap it or use the arrow keys. The details show when the incident opened and when it was resolved. For an open incident, the duration runs to the time of the snapshot. Follow the incident link to check individual changes.
- **Check which component changed.** The peak is the worst reported impact across the entire incident. It can come from another component or another day. If an older record lacks the changes, you cannot tell how long a particular state lasted. The daily calculation still uses recorded states. The all-time calculation still weights the full incident by peak impact.
- **File a loose PDF sheet.** Every page of a new availability report identifies the component by name and ID, repeats the period, time zone, observation window and totals, and keeps each entry together. Maintenance alone does not imply downtime. Download the report again to replace an older copy.

### Updating an existing installation

From v1.11.122 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

Note the current Worker version from `/health` on the app host. Keep the same database, storage, deployment settings, `.rer/deploy` folder and Business pairing. Bring this version into the checkout that deployed Lamp.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

Check the new Worker version at `/health`. A saved public page can still show the old wording until the next successful publication or regular refresh, normally about five minutes. Reload an already open tab after that, especially for keyboard and pointer access to monthly bars. Check a known incident and a newly downloaded report. There is no need to republish an incident or resend a notice.

### Putting back

Return to v1.11.122 code on the same stores. Keep the current records of incidents, maintenance and deliveries. Do not restore a database backup or replay any updates or notifications.

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

After the next page build, v1.11.122 can again describe the entire incident as time in its worst state. Check individual changes on the timeline. Keep the first page with any PDF you download on that version because later sheets can lack identifying details. Existing downloads stay as they were.

## 1.11.122

You and your visitors now see the same dates, losses and maintenance windows, also when the clocks change. And when you move planned work, the earlier announcement no longer disappears.

- **Days start at midnight on your page.** Around a clock change, Lamp could start a day an hour early or late. In Sydney, an outage just before midnight counted towards the next day. The status page, the reports and their downloads now use the same start of day.
- **Percentages are exact.** A day that was up for 45.00% could read 44.99%. Lamp still never rounds up.
- **Each day says what it lost.** A day's bar names the weighted minutes lost and the worst state. That also holds when your shortest incident length keeps the incident out of History. Its title stays hidden there, but the bar no longer says that no notice was published.
- **Every announced window stays readable.** Under Maintenance, open **Window history** on a row. Visitors find the same on the maintenance page and in History: each planned window, what an extension moved, a new title, and the wording used at the time.
- **Recorded work stands apart from the plan.** Finished work shows when it really started and ended, and how long that took. If the clocks changed in between, each time shows its own UTC offset.
- **Check a change before you send it.** **Preview notice** now also works when you change dates or extend a window. It publishes nothing.
- **Two days and longer keep their minutes.** 48 hours and 20 minutes used to read "2 days". It now reads "2 days 20 min", for incidents too.

**What Lamp cannot tell you**

- **Windows announced before this update** kept their wording, but not the dates announced with it. Lamp then says "Window at announcement unavailable".
- **Work without a recorded finish** says "Completion time unconfirmed". A planned end does not prove that the work was done.
- **Recorded work is not downtime.** It is the time between start and completion.

### Updating an existing installation

From v1.11.117 to v1.11.121 there is no migration, no new setting and no new dependency. If you are still on v1.11.120 or older, come straight to this version and read the update section of 1.11.121 in `CHANGELOG.md` as well. From v1.11.116 or older, read the one of 1.11.117 too: its five migrations and what you notice after them apply to you.

The update itself writes to nobody and changes no stored record. Lamp works out the figures again from the same history. If your page's time zone changes its clocks, a past percentage or a day's bar can therefore change a little.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into the checkout that deployed Lamp, with its `.rer/deploy` folder and the Business pairing lines kept.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

To see that it worked, open `/health` on the app host: it names another Worker version than the one you noted.

**The public page follows a little later.** Lamp keeps finished pages and shows the earlier one until it builds the next: when you publish something, or at the regular refresh about every five minutes. You need not clear anything.

### Putting back

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

**Change only the code and keep the same database.** Do not restore an older copy or a D1 bookmark. That would lose the record of what was sent, and Lamp could send it again.

Going back to v1.11.121 sends nothing again. The earlier figures and the shorter maintenance history return with the next page build. The announced windows stay stored and show again when you return to this version. **A window you announce or move while you are back on v1.11.121** keeps its wording but not its dates.

Back to v1.11.121, v1.11.120, v1.11.119, v1.11.118 or v1.11.117, agents of a connected Business go on working. Before you go back to v1.11.120 or older, read "Putting back" under the versions in between in `CHANGELOG.md`.

## 1.11.121

When an alert to your operators is interrupted, you now see for each person whether the mail provider accepted it, refused it, or left it unclear. Until now Overview gave one general warning for the whole list, so you could not tell whom to contact.

- **A result for each operator.** Under Overview, then Follow-ups, an interrupted operator alert lists the operators it was meant for, each with their own result. Two open alerts keep separate lists: closing one, or an unclear result in one, changes nothing in the other.
- **A refusal no longer holds up or repeats the rest.** Lamp tries again only for the operator whose mail was refused for now, for example after a 429. Whoever's alert was accepted gets no second one.
- **An alert without a clear answer is sent once.** After a gateway's 502, 504, 520 or 524, version 1.11.120 mailed an operator again and posted the alert in Teams again. Lamp no longer does. With Resend, Lamp asks again under the same key for up to 24 hours, by which Resend recognises the repeat. In exchange, an operator may miss an alert that nobody confirmed. Lamp stops there and tells you.
- **An unclear alert in Teams** is listed in Follow-ups too, with the name of the channel.

**What the results mean**

| Follow-ups says | What to do |
|---|---|
| Provider accepted | Your mail provider took it. That does not prove it reached the inbox. |
| Pending, Marked for retry | Wait. Lamp is still trying. |
| Provider refused, Retries stopped, Attempt failed | Contact this operator another way. |
| Acceptance unconfirmed, No individual result | It may have arrived. Look in your mail provider's log before you contact them. |
| Sending suppressed | Lamp did not send it to this person. |

When you have checked everybody, dismiss the follow-up with a reason. Later alerts go out as usual.

**What Lamp cannot tell you**

- **Two operators with the same name look the same in the list.** An operator who has left, or whose name is an address, shows as "Unnamed recipient" with a number. Compare with the recipients in your mail provider's log.
- **Alerts interrupted before this update** often kept no result for each person. If one operator was refused and another's answer was lost, Lamp cannot tell which was which. It shows both as "No individual result", sends neither again, and leaves the check to you.

### Updating an existing installation

From v1.11.117 to v1.11.120 there is no migration, no new setting and no new dependency. If you are still on v1.11.116 or older, come straight to this version and read the update section of 1.11.117 in `CHANGELOG.md` as well: its five migrations and what you notice after them apply to you.

The update itself writes to nobody. An operator alert the earlier version was still trying again goes on only where Lamp can tell that it was refused, or where Resend recognises the repeat. The others stop and wait for you in Follow-ups.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into the checkout that deployed Lamp, with its `.rer/deploy` folder and the Business pairing lines kept.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

To see that it worked, open `/health` on the app host: it names another Worker version than the one you noted. Then open Overview and read Follow-ups.

### Putting back

**First let open alerts finish.** In Follow-ups, wait until every "Operator alert dispatch" is gone or says that automatic attempts have stopped. That usually takes about an hour at most. Write down whom you still have to check: the earlier version does not show results for each operator.

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

**Change only the code and keep the same database.** Do not restore an older copy or a D1 bookmark. That would lose the record of what was sent, and Lamp could send it again.

Going back sends nothing for an alert that has stopped or that you dismissed. Its results and your reasons stay stored, and the results show again when you return to this version. **While you are back on v1.11.120,** a new operator alert without a clear answer can be repeated by email and in Teams, and an interrupted one shows only a general warning. Do not send an unclear alert again to find out: check the provider's log.

Back to v1.11.120, v1.11.119, v1.11.118 or v1.11.117, agents of a connected Business go on working. Before you go back to v1.11.119 or older, read "Putting back" under the versions in between in `CHANGELOG.md`.

## 1.11.120

One status update stays one message when a service takes it and its answer gets lost. Until now Lamp could send the same update to a subscriber up to six times. In exchange, a subscriber may now miss a message that nobody confirmed. Lamp says so and tells you where to look.

- **One update, one message.** Slack, Teams, X, Postmark, Mailgun or Amazon SES may have taken a message although no clear answer came back. Lamp now sends it once, and the log says that it may have arrived. The same holds when Lamp cannot save what became of a message.
- **The all-clear gets through.** On X, a post without a clear answer held back every later post of that incident. With Managed email, a first message whose record was lost did the same. Later updates now go out.
- **Every operator gets the alert.** One address that failed used to stop the alert for those after it. Alerts are still sent again after a gateway error: a second copy is better than none.
- **Links that arrive work.** A sign-in or email-change link stays valid when your mail service did not confirm the mail, or Lamp could not save that it left. A clear refusal still ends the link.
- **People who sign up are told to look in their inbox** when the answer to their confirmation email was lost. Until now they saw an error. When you or your agent add a subscriber, Lamp says that the confirmation may have arrived.
- **Resend with a second provider:** an unclear answer no longer hands the mail to the second provider, which could not know about the first copy. Lamp asks Resend again under the same key.

**What Lamp still sends again:** after 429, and after most server errors such as 500 and 503. SendGrid, Managed email, Slack and Twilio give less certain answers, so there Lamp repeats fewer of them. A subscriber's own webhook is repeated after any failure, always with the same `webhook-id`. The table is under "When an answer is lost" in `docs/subscribers-and-notifications.md`.

**To check a message nobody confirmed,** open Subscribers, then Delivery log, and choose Failed. The reason says that it may have arrived. Look in your mail service's log, the Slack or Teams channel, the social account or the Twilio message log. If it is not there, tell the person another way or publish the next update. Your agent reads unclear emails and posts to a subscriber's Slack address as `uncertain`. With Resend, an email still unclear after every repeat counts as failed.

**What Lamp cannot promise:** it takes 502, 504, 520 and 524 as a gateway's answer. A gateway that answers in another way can still lead to a repeated message.

### Updating an existing installation

From v1.11.117, v1.11.118 and v1.11.119 there is no migration, no new setting and no new dependency. If you are still on v1.11.116 or older, come straight to this version and read the update section of 1.11.117 in `CHANGELOG.md` as well: its five migrations and what you notice after them apply to you.

The update itself writes to nobody. A message the earlier version was still trying again goes on being tried, so it can go out once more. A post on X that waited behind one without a clear answer goes out if it is less than two hours old. An older one closes as not sent.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into the checkout that deployed Lamp, with its `.rer/deploy` folder and the Business pairing lines kept.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

To see that it worked, open `/health` on the app host: it names another Worker version than the one you noted.

### Putting back

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Only the code changes, and no message is caused by going back. What this version closed without a clear answer stays closed. The earlier version shows such texts as queued, but does not send them again.

**After going back,** a lost answer can lead to repeated messages again, and a post on X without a clear answer holds back the later posts of its incident.

Back to v1.11.119, v1.11.118 or v1.11.117, agents of a connected Business go on working. Before you go back to v1.11.118 or older, read "Putting back" under the versions in between in `CHANGELOG.md`.

## 1.11.119

Whoever stopped your news stays stopped, also when you undo an import, copy an older list again or restore an older backup beside your newest one. And Lamp's own pages now promise only what Lamp does.

- **Undoing an import subscribes nobody who stopped.** Until now, undoing a later copy of your old list subscribed again whoever that copy had stopped, and your next notice reached them. Now they stay stopped, whoever stopped them: the person, the old service, you, an agent or a failing address. Move in says beside an import how many people that is before you undo it, and the result says it again.
- **An older list brings nobody back.** A list from Instatus, Better Stack or Statuspage that you saved before somebody left still names them. Once a copy has shown Lamp that they left, that older list no longer subscribes them. The dry run says so beside their record. Whoever subscribes again at the old service afterwards, or on your page, does get news.
- **You can undo a copy that brought somebody back,** also after they were sent a notice. They are stopped again.
- **A local restore keeps later stops.** Name your newest backup with `--journal` when you restore an older one. Whoever stopped news in between stays stopped, and the restore says how many they are.
- **Unsubscribe links in earlier mail go on working** after your page gets another name, as long as the former name still leads to Lamp. Until now they answered Not found, and the person kept getting news.
- **Your agent can read who stopped and how,** by ID, channel, time and cause, never with an address. It can also ask how many people stay stopped before it undoes an import.
- **The homepage and the run page are exact.** They say that you put Lamp online on your own Cloudflare account, that email goes out through your own mail provider, that a reworded update keeps its old wording in your audit log, and what Managed hosting does not offer yet. The pictures show the words Lamp really uses.

**What Lamp still cannot know:** a page data file, a full archive restored on a hosted Lamp, or a local backup restored without `--journal` holds only the stops made before it was saved. Use your newest file. Whoever a wrong or incomplete list stopped also stays stopped after an undo, so read who left in the dry run before you copy.

### Updating an existing installation

From v1.11.117 and v1.11.118 there is no migration, no new setting and no new dependency. If you are still on v1.11.116 or older, come straight to this version and read the update section of 1.11.117 in `CHANGELOG.md` as well: its five migrations and what you notice after them apply to you.

The update writes to nobody and subscribes or stops nobody. People an earlier undo or an older list already subscribed again are not found by it: compare Subscribers with the people who left your old service, and remove whoever should not be there.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into the checkout that deployed Lamp, with its `.rer/deploy` folder and the Business pairing lines kept.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

To see that it worked, open Move in: a finished import says how many people stay stopped if you undo it.

### Putting back

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Only the code changes. Whoever is stopped stays stopped, records and subscribers stay, and no email is caused by going back.

**After going back, do not undo an import and do not copy an older list.** The earlier versions subscribe people again who had stopped. An unsubscribe link on a former page name answers Not found again there.

Back to v1.11.118 or v1.11.117, agents of a connected Business go on working. Before you go back to v1.11.116 or older, read "Putting back" under 1.11.118 and 1.11.117 in `CHANGELOG.md`: those versions refuse your agents until one more step.

## 1.11.118

After an update from v1.11.116 or older to v1.11.117, a Lamp that is connected to a Business stops answering its agents about 15 minutes later. This version puts that right.

- **Who is touched:** a Lamp connected to a Business and updated to v1.11.117 from v1.11.116 or older. A Lamp without a Business is not, and neither is one that started with v1.11.117.
- **What happens there:** your Business sends Lamp your rules for agents again every few minutes, and each copy holds for at most 15 minutes. v1.11.117 took the copy an older version had stored for a different one and refused every new copy of the same rules. When the stored one ran out, Lamp refused every agent. Your status page, notices and sign-in went on.
- **What this version does:** it takes the next copy your Business sends, and your agents work again. That is a matter of minutes, about 15 at most. You do not have to connect again, make a key or say yes to anything.
- **What stays as strict as before:** rules that differ, a pause or an agent you stopped still need a newer decision from your Business. An altered copy of the same one is refused.

### Updating an existing installation

From v1.11.117 there is no migration, no new setting and no new dependency. **If you are still on v1.11.116 or older, come straight to this version** and read the update section of 1.11.117 in `CHANGELOG.md` as well: its five migrations and what you notice after them apply to you. Your agents then work through the update without the break.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into the checkout that deployed Lamp, with its `.rer/deploy` folder and the Business pairing lines kept.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

To see that it worked, let an agent read something in Lamp, such as the list of components, about 15 minutes after the update.

If you cannot update a v1.11.117 whose agents have stopped, confirm a change to your rules for agents in your Business. Lamp takes the changed rules, and later copies of them.

### Putting back

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

**Back to v1.11.117:** agents go on working once this version has taken a copy of your rules. Before that, the fault returns.

**Back to v1.11.116 or older: your agents stop again, about 15 minutes later.** Those versions refuse a copy of the same rules once v1.11.117 or this version has stored one. One of these two helps, after the older version runs:

- Confirm a change to your rules for agents in your Business.
- Or have whoever deploys Lamp run this once on Lamp's database. It takes out one note the older versions do not know and changes no rule:

```sh
pnpm exec wrangler d1 execute <name of Lamp's database> --remote --command "UPDATE agent_door_state SET envelope=json_remove(envelope,'$.receipt_sha256') WHERE id=1"
```

Before you go back to v1.11.116, also read "Putting back" under 1.11.117 in `CHANGELOG.md`, about Send nothing to subscribers.

## 1.11.117

A company on Instatus, Statuspage or Better Stack can move its status page, its history and its subscribers with its agent, and run both pages side by side until it is sure. People who left the old service hear nothing more from Lamp.

- **People who left stay left.** Copy the old list again whenever you like. Whoever left there since the last copy is stopped here too, and whoever came back is subscribed again. The dry run names for you who joined, who left, and who differs between the two lists. Your agent gets the numbers, not the addresses.
- **Send nothing while the old page speaks.** Settings → Notifications has a new switch, Send nothing to subscribers. While it is on, no email, text, webhook, chat message or social post goes out and nobody can subscribe. Turning it off never sends what waited. It is off until somebody turns it on. Notices to you and your team go on.
- **One message each.** Somebody who follows both your page and an incident at the same address gets each update once.
- **Your agent brings in saved Instatus and Better Stack exports.** It could do that for Statuspage and Sorry already. Copying a list writes to nobody.
- **See the new page before its name moves.** Lamp shows you the whole public page while the address still leads to the old one, and says so.
- **Planned work that is over in fact can be closed quietly,** without a late notice to anybody.
- **Alarm addresses stay when the page moves.** They now use the hostname you sign in on. An address you copied earlier keeps working while the page's hostname leads to Lamp.
- **The guide covers the way there and the way back** for Instatus, Statuspage and Better Stack, with who to tell by hand.
- **What your agent asks reaches you.** When an agent has to wait for your yes, it now gets what it needs to put the question in front of you in your Business. Open Lamp from the Business once and you can answer there, also in a Lamp without email.
- **Let an agent you run in.** Under Settings → Team → Operators you can make a key for an agent such as Claude Code or Codex, choose what it may do, and stop it on the same page.
- **The dry run tells you the truth on workers.dev.** It refuses an update the real run would refuse, and it runs for a linked Lamp without the two hostnames.
- **An older backup no longer brings deleted people back** when you name your newest backup beside it.

### Updating an existing installation

This release adds five migrations, `0111` to `0115`. They only add to the store: no subscriber, incident or setting changes, and no customer is written to. The rer pin moves to 0.2.282 and the lockfile with it. There is no new setting. Keep the `.rer/deploy` folder of the checkout that deployed Lamp, and keep the Business pairing lines in the input file.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into that checkout. Which command you run depends on Lamp's address.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

This applies the migrations and changes the Worker version. It works from v1.11.116, also with a key that has no rights on routes or DNS.

**On `workers.dev`,** where Lamp runs as two Workers, use the standard deploy. It updates both:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

What you notice after the update:

- An agent's request that was waiting for a yes is closed. The agent asks again.
- To say yes to an agent, make a key for one or turn imports on, open Lamp from your Business once, or sign out and sign in again by email. A session from before the update, from setup or from `rer signin` can still read, pause agents and take access away.
- Slack, Teams, webhooks and email go on as before. Send nothing to subscribers is off.

### Putting back

**First look at Settings → Notifications. If Send nothing to subscribers is on, v1.11.116 does not know it: it sends the next news to everybody, and what is still waiting can go out as well.** Turn the switch off first, which settles what waited, and publish nothing until you are sure.

On your own domain:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

Run it from the same checkout, before you switch its source back. On `workers.dev`, switch the checkout's source back to v1.11.116 instead, and run `rer install` and the standard deploy again.

Only the code changes. The added tables stay and v1.11.116 works with them. Imported records and subscribers stay, and no email is caused by going back. An agent key made in this version does nothing in v1.11.116.

## 1.11.116

Once Lamp is linked to your Business, your agent can load your records and your subscriber list by itself. An update no longer touches your addresses or your DNS.

- **Link, and your agent can bring everything in.** There is no setting to add where Lamp is deployed and no second yes in Lamp. It works the same on a workers.dev address and on your own domain. Loading a subscriber list sends nobody an email, and you can undo it.
- **You can turn it off.** Your Agents page has a new part, Records coming in, with one button. While it is off, Lamp refuses imports and tells your agent who can turn them on and where. An earlier import can still be undone. Pausing your agents, or ending the link, stops imports too. Your own Move in always works.
- **An update leaves your addresses alone.** Updating a Lamp on your own domain could replace the DNS record of your status page when it was a Cloudflare route and the deploy key could not read DNS. An update now reads what serves your addresses, says so and leaves it as it is. If the key cannot read it, the update still goes through and says that.
- **Going back works.** Lamp refused to put the previous version back after a version-only update on a Lamp with secrets. It now puts it back.
- **Uptime's test counts as a success.** Send test in Uptime shows as accepted there and as Test received in Lamp. It opens no draft.
- **Clearer answer for planned work.** When a field is missing, Lamp names it.

### Updating an existing installation

There is no migration, backfill, setting or new grant. Keep rer 0.2.251, bindings, stores, migration ledgers, the lockfile and the `.rer/deploy` folder of the checkout that deployed Lamp.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into that checkout and run:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

This changes the Worker version and nothing else. It works from v1.11.114 and v1.11.115, on a Cloudflare route, on a custom domain and with a key that has no rights on routes or DNS. The standard `rer deploy` also leaves installed addresses alone. It writes one only when you change `LAMP_APP_HOST` or `LAMP_PAGE_HOST`, or newly set `LAMP_PAGE_HOST_ROUTE_ZONE`.

A Lamp that is linked to its Business accepts imports from the Business and its agent as soon as this version serves, unless the owner had turned them off. An owner who does not want that opens the Agents page and turns off Records coming in.

If `RER_IMPORT_DOOR=off` is set on the Worker, it stays, and imports stay closed. An earlier deploy may have written it without anybody asking. The deploy says so. To open imports, set `RER_IMPORT_DOOR=on` in the input file and run the standard `rer deploy`. If Lamp then says that the owner turned imports off, the owner turns them on once on the Agents page.

A route or custom domain you removed yourself is not brought back. Add it to the Worker in Cloudflare under Domains & Routes.

The update writes to no customer.

### Putting back

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

Run it from the same checkout, before you switch its source back. Only the code changes. Imported records and subscribers stay, and no email is caused by going back.

v1.11.115 again needs `RER_IMPORT_DOOR=on` or the owner's yes in Settings before an agent can import. If the owner used the new button, v1.11.115 follows that choice. A standard deploy with v1.11.115 can replace the page's DNS record again, so go back with the command above.

## 1.11.115

The dry run before a switch no longer flatters Lamp, a maintenance email says the same as your page, and customers hear once that an incident is over.

- **A dry run you can decide on.** It used to count people Lamp could not reach. It now leaves out channels you have not connected and people who follow a part Lamp does not have, and says how many there are. Where the old page's history does not show who did better, it says that nobody can tell, and why. Give your agent the old page's own export: an import alone cannot answer everything.
- **Maintenance emails match your page.** When the end of running work moves, the email says In progress, as the page does. It used to say Scheduled.
- **A title that names the wrong time.** If you move work called “Database upgrade until 10:40”, Lamp tells you that the title still says 10:40 and lets you change it in the same step. Lamp never changes a title by itself.
- **One end for each incident.** Publishing the same Resolved text a second time is refused, and nobody is written to again. New wording from you still goes out, and so does the end of an incident you reopened.
- **Start planned work early.** You or your agent can start it before its planned time, also when it would start by itself. Customers hear of the start once, and no reminder follows.
- **Approvals.** A request from your agent stays valid when a customer joins or leaves while it waits. It says the most subscriptions it may reach and shows times in your page's timezone. Overview lists the requests waiting for you.
- **Moving in.** The guide now says how to turn on the import door for a Lamp you deploy yourself.

### Updating an existing installation

There is no migration, backfill, setting or new grant. Keep rer 0.2.251, bindings, stores, migration ledgers and the lockfile.

The update itself writes to no customer. Email already waiting leaves once, as before. The stored public pages are built again on the first run after the update.

Finish or reject waiting agent requests before you update. One made by v1.11.114 may be refused once and then has to be asked again.

If a company policy limits how many people an agent may reach, check that number. Lamp now measures the most subscriptions a request may reach, never fewer than 10, and one more for the public page, so a limit below 11 now applies to every notice an agent sends to subscribers.

An agent can now call lamp.maintenance.start with the lamp:publish scope it already has. A resolution that repeats the published text and was scheduled before the update is held with its draft, and nobody is written to.

If you ran a dry run in v1.11.114, run it again with the old page's own export before you decide.

### Putting back

Restore signed v1.11.114 on the same installation and stores. Only the code changes, and no stored data changes shape. Finish or reject waiting agent requests first. The public pages are built again, and no email is caused by going back.

v1.11.114 again calls running work Scheduled in the email about a moved end, writes to followers again when a Resolved is repeated, and gives the earlier dry run answer. Work you started early stays started.

## 1.11.114

Your agent can now show you what Lamp would have done with your old status page's history before you switch, and Lamp tells your customers about changes it used to miss.

- **See it before you switch.** Open Settings, Move in, and read each past event beside what the old page did: what it showed, when, and how many people it told. Nothing is published and nobody is told.
- **Your agent can bring in a saved copy of a Sorry page.** That includes the people who follow it by email, with their choices. A copy loaded after the public import keeps the steps of your past updates. Text, Slack and Teams followers have to subscribe again.
- **Text message customers.** Your agent cannot send paid texts. Lamp now says how many text customers a notice left out, and one button texts them.
- **Planned work.** People are reminded again when work moves after its reminder, and about work you brought from your old page. Everyone who follows moved work hears about it, not only those told earlier. Each text starts with what happened to the work.
- **Incidents.** A backdated entry no longer silences later updates. When you resolve an alert rule's incident, the rule leaves it alone.
- **Fewer wrong notices.** An alert rule waits while its component is in announced maintenance. An update you send to nobody no longer reaches webhooks. A text that has waited an hour is not sent.
- **New email to your team.** If an alert rule changes your page without telling customers, Lamp emails your operators once per incident and component.

### Updating an existing installation

Apply migration 0110 with the application migrations. There is no backfill, setting or new grant. Keep rer 0.2.251, bindings, stores, migration ledgers and the lockfile.

If Twilio is connected, or once it is, the next scheduled run marks texts that have waited more than an hour as not sent, with the reason in the delivery log. Planned work imported earlier gets its day-before reminder from now on, so expect subscribers to hear about it. If an alert rule only claims a component's state, tell the operators that Lamp now emails them once per incident and component.

An agent can load a saved Sorry copy where a connected Business has turned on the import door; docs/moving-in.md gives the command. Only an owner or admin can still review a private preference batch in Lamp.

If the company is moving from another status page, run the dry run described in docs/agents.md and give the owner its page, /app/dry-run.

### Putting back

Restore signed v1.11.113 on the same installation and stores, and leave migration 0110 applied. The earlier code checks for a reminder before it writes one, so it runs on the new index. Do not recreate the old index: a window with two reminders would refuse it.

## 1.11.113

Lamp no longer emails you that customers may be seeing a problem because two people opened a page. A minute now counts as a traffic spike only when it is above your multiple of the usual level and also has at least 30 requests.

- **If you get these emails today.** On a quiet page the usual level can be well under one request a minute, so two requests were enough. They now send nothing. A real flood still emails once, on a quiet page or a busy one, and on a quiet page a rise that keeps climbing emails when it reaches 30 requests in a minute.
- **Where to change the number.** Settings → Notifications → Traffic alerts → **Fewest requests in a minute**, from 1 to 100000. Your saved multiple is kept.
- **The recovery check uses the same minimum.** A few requests no longer hold back a resolution, including a scheduled one.
- **The email says what was counted.** It gives the minute, the number of requests and the usual level, and claims no cause: Lamp counts requests, not people.

A minute under the minimum is not a spike, however far above usual it is. If a smaller number would be a real problem for your page, lower it. If you raise it, the recovery check also reads anything under it as no spike.

### Updating an existing installation

There is nothing to set up: no migration, backfill or new grant. Keep rer 0.2.251, bindings, stores, migration ledgers and the lockfile.

The update itself sends no email. A page that one of the old alerts left marked as spiking clears after one quiet minute, one with no more than your multiple of the usual requests. A larger rise that starts before that minute counts as the same spike and is not emailed, as before.

### Putting back

Restore signed v1.11.112 on the same installation and stores. Only the code changes, and no stored data changes shape. Reload any Settings page that was left open.

v1.11.112 ignores the minimum, so a few requests to a quiet page email operators and hold a recovery back again. Your saved minimum stays stored until someone saves the traffic multiple in v1.11.112. After that, updating again starts from 30.

## 1.11.112

An agent can now move a company from Statuspage without its subscribers going silent, tell the page's owner who heard about each maintenance notice and whether the audience grows, and learn why it may not replace a waiting draft.

- **Subscribers keep hearing after a move.** The import itself still sends nothing. After it, the next live update of an open incident reaches the carried subscribers on the channels you name. The first change, extension or cancellation of planned work reaches the subscribers to its components. Before, both reached nobody except the people who followed that one incident. Unconfirmed, unsubscribed and deactivated subscribers receive nothing.
- **The move takes fewer steps.** `scripts/move-in-statuspage.mjs` lists every record that stays behind, with the reason. When one address has several Statuspage records, Lamp settles them from their own states and dates, and never subscribes someone who left. The pairs it cannot settle are named together in one refusal. A dry run that was interrupted continues with the same command.
- **Old addresses keep working.** The old address of every public imported record redirects to it. Before, only the most recent records did.
- **Say who heard about maintenance.** `lamp.maintenance.reach` returns, for each notice of a window and each channel, how many it was meant for, accepted, delivered, bounced, failed and still waiting.
- **Say whether the audience grows.** `lamp.subscribers.changes` returns the totals at the start and end of a period, with joins, confirmations and departures by cause.
- **Know why a draft is in the way.** `lamp.incidents.inspect` returns `pending_draft` when a saved draft holds a public incident: whose it is, any schedule, whether the agent may replace it, and why not.

What Lamp did not record is unknown in both new tools, never zero.

### What changes for people already using it

- **An agent is now refused where text messages would be sent.** `lamp.maintenance.cancel` on an imported window answers `paid_channel_requires_operator` when text subscribers chose its components. It used to be accepted, and nobody was told. `lamp.maintenance.extend` answers the same. Texts cost money, so a person makes that change in Lamp, and everyone hears about it.
- **Agents hear about two refusals before anyone is asked to approve.** `lamp.incidents.update` and `lamp.incidents.resolve` answer `paid_notification_requires_operator` if someone follows the incident by text, and all three publishing tools answer `incident_draft_incomplete` if the draft does not say who is affected and how.
- **Pages that already moved in are included, from any source.** The next live update of an incident they imported, and the first change to a window they imported, now reach their active subscribers.

### What still needs a person

- Before the import: enable the text message countries your subscribers use. Afterwards: verify the sending domain, move the hostname's DNS, and point the monitoring tool at Lamp.
- Publishing an update, or changing maintenance, that would send a paid text message. Moving maintenance that has not started.
- A draft that is scheduled, that another operator saved, or that Lamp prepared and a person reviewed.
- Telling Slack subscribers about the move. Statuspage does not export them.

The move command needs a connected Business that has turned on this installation's import door. Otherwise the owner gives the same files to Move in. Someone who subscribes to the page and also follows an open incident has two subscriptions, as in Lamp itself, and receives one message for each.

### Updating an existing installation

Existing grants keep working. There is no migration, backfill or new scope. Keep rer 0.2.251, bindings, stores, migration ledgers and the lockfile.

- `lamp.maintenance.reach` and `lamp.subscribers.changes` need `lamp:read`.
- If this page moved in from another service and has an open imported incident or a planned imported window, its next update or change now reaches the carried subscribers. Check that the old service no longer sends its own messages first.

Have connected agents list the tools again. See docs/agents.md for each step, and docs/moving-in.md for the order to switch over from Statuspage.

### Putting back

Pause new requests, and finish or reject pending approvals. Restore signed v1.11.111 on the same installation and stores. Only the code changes, and no stored data changes shape. The two new tools and `pending_draft` go away.

A page that moved in with this version keeps its incidents, windows, subscribers and their choices. The same files still read as already imported. These things change back:

- **An imported open incident goes quiet again.** Its next update reaches only the people who follow that incident, even if this version already reached everyone. Tell the others another way, or stay on this version until it is resolved.
- **An imported window depends on whether this version sent a notice about it.** If it did, later changes still reach the people it told. If it did not, a change or cancellation tells nobody, and the agent is not refused when text subscribers chose its components.
- **Old addresses of imported records beyond the most recent ones answer 404 again.** The addresses of recent and open records keep working.
- **A new export in which one address has several different records is refused again** until the rows are reconciled by hand.

## 1.11.111

An agent can now carry a week of incidents and maintenance on its own: say when a problem really began, replace the update Lamp prepared, correct a wrong notice, extend and finish maintenance, and answer how long a component was down.

- **Give an incident its true start.** `lamp.incidents.draft` accepts `opened_at` on a new incident. Customers read that start, and downtime counts from it. The approver sees it, and a future time is refused. Without it, an incident starts when the alert that opened it arrived, or else at its first publication. It no longer starts when a private draft was saved.
- **Correct a notice so it points at what it corrects.** `lamp.incidents.draft` accepts `corrects_update_id`. The page marks the new update as a correction of the old one, and the approver sees the words being corrected.
- **Extend and complete maintenance.** `lamp.maintenance.extend` moves the end of maintenance in progress and tells the customers already notified about it. `lamp.maintenance.complete` finishes it once the work has ended. Moving maintenance that has not started stays with a person, and so does any change that would send a paid text message.
- **Answer the uptime question.** `lamp.components.uptime` returns one component's uptime and downtime for up to 31 days, its 90-day figure, and each stretch it was not shown as Operational, with the cause.
- **Know what showing or hiding a component does.** Preparing a component says that it is hidden and how to show it. The approval to show one names the state customers will see, its note, and that incidents already published on it appear too. The approval to hide one says that incidents affecting only hidden components leave the page. Publishing an incident that nobody can see says so.

### What changes for people already using it

- **Reviewed reminder drafts stay with people.** A reminder draft that Lamp prepared, and that a person reviewed but did not save, is no longer offered to agents, and no tool can publish or replace it. A person can save it, which makes it that person's draft, or publish it.
- **A corrected incident keeps its real end.** A correction published after an incident was resolved, by an agent or a person, no longer moves the time it was resolved. The page, the public API and the `incident.resolved.v1` event all give the real end.
- **Both uptime figures now count from the same start.** They still count partial problems differently. The 90-day figure counts each published state for as long as it was shown. The all-time record counts the whole incident at its worst state until it is resolved. If a component has no recorded history that goes back to the start, the 90-day figure counts from publication. Incidents published before this version keep the start they have.
- **Badly formed header or footer HTML no longer makes saving fail.** Some malformed characters in the custom header or footer made Lamp answer "Operation unavailable". They are now saved, and show as replacement characters. This updates parse5 to 8.1.1, which fixes a published security advisory.

### Updating an existing installation

Existing grants keep working, and no tool needs a new one. There is no migration, backfill or new scope. Keep rer 0.2.251, bindings, stores and migration ledgers. Install this release's own lockfile: parse5 moves to 8.1.1 and entities to 9.0.0.

- `lamp.components.uptime` needs `lamp:read`, from an operator who can read availability reports.
- `lamp.maintenance.extend` and `lamp.maintenance.complete` need `lamp:publish`. They follow the company's external and live rules, so they may wait for approval.
- `opened_at` and `corrects_update_id` are inputs to `lamp.incidents.draft`, which needs `lamp:draft`.

Have connected agents list the tools again. See docs/agents.md for each step.

### Putting back

Pause new requests, and finish or reject pending approvals. Restore signed v1.11.110 on the same installation and stores. Only the code changes, and no stored data changes shape. The three new tools go away, and `lamp.incidents.draft` ignores `opened_at` and `corrects_update_id` without saying so.

- **An incident with an earlier start keeps it.** The page, history, API and uptime figures keep the time already counted. A draft saved with a start and first published on v1.11.110 also keeps that start, but its 90-day figure counts only from publication.
- **A corrected notice stays linked to the notice it corrects, and its incident keeps its real end.** A further correction published on v1.11.110 moves the end to the time of that correction, as before. An agent cannot link one there. A person can.
- **Extended maintenance keeps its new end.** With automatic completion on, Lamp completes it at that end and tells customers. Otherwise a person extends or completes it.

A reminder draft that a person reviewed but did not save can be offered to agents again. Malformed characters in the custom header or footer can make saving fail again, and v1.11.110 brings back parse5 8.0.1.

## 1.11.110

An agent can now take a failing check through to a closed public notice: find the draft its alert opened, name the component the way customers know it, keep the notice up to date, and close it once every monitor behind it has recovered.

- **Find the draft an alert opened.** `lamp.incidents.drafts` lists the drafts your operator can edit or publish now, with the ID, revision, opening time and components. It also returns the revision of a draft the agent saved and lost. It leaves out alert titles, wording, other operators' drafts and Lamp's own untouched reminder.
- **Name components for customers.** `lamp.components.edit` renames, describes, shows or hides a component at the revision the agent last read. Monitors, history and subscribers stay with it, and nobody is notified. The approval summary shows a change that customers can see.
- **Keep updating after Lamp's reminder.** Ten minutes before a promised update, Lamp saves its own private reminder draft. It used to lock the agent out of its own notice. The agent's next draft now replaces it. A draft that a person saved is still protected.
- **See notices that are already open.** `lamp.incidents.inspect` on an untouched alert draft returns `open_public_incidents`: the open public notices on the same components. The agent can update one of those instead of publishing a second.
- **See why slow-response events open no draft.** Lamp still refuses them from Uptime, and now says that only outages open drafts.

### Closing can now be refused where it used to succeed

A notice can no longer close while another monitor on one of its components is still failing, even if that failure opened a separate private draft. Each of those monitors must have been recovered for five minutes. This applies to people, agents and scheduled updates. The agent gets `incident_recovery_required` with the reason. If the check itself is wrong, correct it so that it passes and reports a recovery, because pausing or removing it reports none.

A person can still close early: publish the resolution in Lamp and give a reason. An agent cannot. A notice that an approved alert rule published keeps that rule's own recovery.

### Updating an existing installation

Existing grants keep working, and there is no migration, backfill or new scope. Keep rer 0.2.251, the frozen dependencies, bindings, stores and migration ledgers.

The two new tools use existing scopes:

- `lamp.incidents.drafts` needs `lamp:read`, from an operator who can draft incidents.
- `lamp.components.edit` needs `lamp:publish`, from an owner or admin. Reading the component's ID and revision with `lamp.components.list` needs `lamp:read`. A change that customers can see follows the company's external and live rules, so it may wait for approval. An edit to a component that stays hidden follows the standard rule.

Have connected agents list the tools again. See docs/agents.md for the steps from a new page to its first notice.

### Putting back

Pause new requests, and finish or reject pending approvals. Restore signed v1.11.109 on the same installation and stores. Only the code changes, and no stored data changes shape. Component names, descriptions and visibility that an agent edited stay as they are, and a person can change them in Components. The two new tools go away, Lamp's reminder can lock an agent out of its notice again, and a notice can again close while another monitor on its component is failing.

## 1.11.109

An agent can now publish how bad each component is, and that it is back. Before this version it could write the notice but not set the states, so the page could still say Down after the agent had published that the service was working.

- **Set component states in a draft.** `lamp.incidents.draft` takes `components`, a list of `id` and `state`, for a new incident or a later update. The approval summary shows the states, and changing one afterwards needs a new approval. Without `components`, drafts work as before.
- **Rename a draft that an alert opened.** Send a new `title` with the draft's ID and revision. This works only for an incident that was never published. The approver sees the new title and the audit log keeps the old one.
- **See why closing is refused, and when it can close.** Linked monitors must have been recovered for five minutes. Until then `lamp.incidents.resolve` returns `incident_recovery_required` with the reason, `hold_minutes` and `can_close_at`. An agent that can read alert sources also sees which monitors are still waiting. Only a person can close an incident early.
- **See why an alert's draft cannot be discarded.** The refusal is now `incident_opened_by_alert` with the reason. The draft is not public, and it closes by itself when the alert recovers.

A published state lasts until an update changes it or the incident is resolved. A monitor recovering does not change it. When the service is back, publish an update that sets the component to `Operational`, then resolve the incident. The 90-day uptime figure follows the published states. The all-time record counts the incident at its worst state until it is resolved.

### Updating an existing installation

There is nothing new to switch on. Keep rer 0.2.251, the frozen dependencies, bindings, stores, migration ledgers and grants. No migration, backfill or new scope is needed. Component names and states in publication answers need `lamp:read`. The list of waiting monitors also needs native access to alert sources. Under the second policy catalogue, an agent can add a component state to a draft but cannot replace one already saved there. See docs/agents.md for the states and refusals.

### Putting back

Pause new requests, and finish or reject pending approvals. Restore signed v1.11.108 on the same installation and stores. Only the code changes. Keep incidents, drafts, published states and audit entries as they are. An agent can then no longer set component states or rename a draft, and its refusals go back to a code without a reason. A person can still set states in Lamp.

## 1.11.108

A tool-health check is no longer counted as public-page traffic. A plain GET whose user agent is exactly `Run Edit Run tool health` gets the same answer as before and adds nothing to any traffic counter. Every other request still counts, including a HEAD with that agent, a longer or differently cased agent, browsers, crawlers and other monitors. Responses, caching, stored counter fields, the multiple and the alert path are unchanged.

### Updating an existing installation

Keep rer 0.2.251, the frozen dependencies, bindings, stores, migration ledgers and grants. No migration, binding, backfill or new scope is needed. Counts already stored are kept. A surface whose last seven days included the check keeps those reads in its same-hour baseline, so until they age out a spike needs a little more traffic than it will afterwards. Stored alert state and any pending alert are unchanged and deliver as before.

### Putting back

Restore signed v1.11.107 on the same installation and stores. Counts recorded under 1.11.108 stay as they are; 1.11.107 counts the check again from its first request.

## 1.11.107

An operator can now check a component’s Uptime routes while it is internal or healthy and shown only when degraded. With `lamp:read`, take an existing ID from `lamp.components.list` and pass it as `component_id` to `lamp.alerts.uptime_monitors`. The sponsor must have native read access to both components and alert sources. Company policy and Stop apply.

Keep each `source_id` with its `monitor_id`. An empty list means there is no explicit mapping for that component now. An unknown or deleted ID returns `component_not_found`, even if a source still lists it. The check leaves the public page, history and notifications unchanged. Mappings can be stale and cannot establish past routing, an observation, impact or delivery.

### Updating an existing installation

Keep rer 0.2.251, the frozen dependencies, bindings, stores, migration ledgers and existing grants. No new migration or scope is needed. Confirm the tool in the operator host’s signed Business catalogue with `tools/list`. See docs/agents.md for the request and evidence limits.

### Putting back

Pause requests and scheduled work. Finish or reject pending approvals and reconcile executing claims on the current Worker. Pause writes and restore signed v1.11.106 on the same installation and stores. Retain mappings, history, private evidence, audit, usage, policy and revocations. The older lookup returns `component_not_found` for hidden components. Leave their visibility unchanged.

## 1.11.106

A manager can now set `max_records` when reviewing one saved private Sorry upload for inactive staging. Choose a fixed ceiling from 1 to 5,000 before opening the file. Every source subscriber counts, including duplicates and exclusions. If the upload exceeds the ceiling, Lamp leaves it intact without saving a batch or charging the review.

Even when the review fills the daily allowance, repeating the exact request can return the original fingerprint after approval or a lost response. Lamp checks current authority, policy and evidence again. Collection neither spends again nor extends the 30-minute staging window.

### Updating an existing installation

Keep the same stores, bindings, migration history, grants, policy and rer 0.2.251. No migration or dependency change is needed. Finish or reject pending approvals before switching versions. Business imports must be enabled. A Business MCP token cannot upload files. See docs/moving-in.md for private upload custody.

Check that the first catalogue offers `max_records` for review. Use a current owner or admin sponsor and separate review, stage and reconciliation consents. Omitting the ceiling reserves 5,000 sensitive records. Leave enough allowance to stage within the review window. See docs/agents.md for a worked budget.

### Putting back

Pause new requests and scheduled work. Finish or reject all pending approvals on the originating Worker, including reviews with an explicit 5,000 ceiling. Reconcile executing claims privately before switching. Pause writes and restore signed v1.11.105 on the same installation and stores. Preserve evidence, usage, claims, audit, revocations and erasures. Omit `max_records` only on new review calls and check the default fits. Use native batch undo separately to reverse unchanged staged preferences.

## 1.11.105

A manager can now review a private saved Sorry upload without an operator session. The new `lamp:sorry-review` scope returns aggregate counts and the references for separately authorized inactive staging. The public import stays in place. No subscription is activated and nothing is sent.

### Updating an existing installation

Keep the original installation, private stores, bindings, migration history and rer 0.2.251. There are no new migrations or dependencies. Business imports must be enabled. Use the private helper with an authorized single-use upload grant issuer or have the owner upload privately. Current Business seed tokens cannot upload. See docs/moving-in.md.

Use a current owner or admin sponsor and explicit first-catalogue scopes. Existing scopes grant no review access. Review reserves 5,000 sensitive records. Stage and reconciliation now reserve 5,000 by default to keep batch size private on hold or refusal. For smaller standing limits, configure max_records and, for stage, max_staged as described in docs/agents.md. Check daily allowances and finish pending approvals before upgrading.

### Putting back

Stop private uploads, revoke review consents and verify withdrawal. Pause writes and scheduled work. Restore signed v1.11.104 on the same stores with evidence, earlier grants, revocations, policy, audit and erasures intact. Drop the new limit arguments on older clients. Native batch undo separately reverses unchanged staged rows.

## 1.11.104

A Business agent can now check the retained public Sorry import before anyone collects subscriber files. Call `lamp.subscribers.preflight_sorry_inactive` with no arguments. It reports the same status and reason or counts as the native owner or admin check. Management parity stays unknown. This check establishes no consent and grants no access to subscriber lists.

### Updating an existing installation

Keep the stores, bindings, migration history and rer 0.2.251. There are no new migrations or dependencies. On the first policy catalogue, explicitly request only `lamp:sorry-preflight` for a current owner or admin sponsor. Sensitive policy and Stop apply. Existing grants remain unchanged. The second catalogue has no new surface. Review, inactive staging, reconciliation and Apply remain separate. See docs/agents.md.

### Putting back

Retire preflight grants, revoke their consents and confirm revocation on the installation. Pause writes and scheduled work. Restore signed v1.11.103 on the same stores with policies, revocations, audit and import evidence intact. No schema reversal is required. Use native batch undo only for separately staged preferences. Leave the public import in place.

## 1.11.103

In Settings → Move in, select Sorry and choose Check public import before collecting subscriber files. Owners and admins can see whether Lamp still has the public evidence required for subscriber-only review. The check cannot establish consent or compare management records.

Compare saved page and component responses locally with scripts/sorry-compare.mjs. Both responses need an explicit matching page ID. The comparison and subscriber-only review now recognize public child links and uptime summaries that management omits. Review still checks ownership and edits. Staging keeps preferences inactive. Move in still applies the whole source.

### Updating an existing installation

Keep the existing stores, bindings, migration history, grants and policies. No new migrations or dependencies are required from v1.11.102. Keep rer 0.2.251. See docs/moving-in.md for the offline comparison and the separate review and staging steps.

### Putting back

Pause writes and scheduled work. Restore signed v1.11.102 on the same stores. Keep import evidence, existing batches and erasures. Use native batch undo on the original installation to reverse unchanged staged preferences. Leave the public import in place.

## 1.11.102

For an existing public Sorry import, a manager can review saved authenticated responses and authorize an agent to stage only inactive email preferences. Check the original counts, current evidence and reversible rows without exposing addresses. This operation leaves the public page and history alone. Move in still imports the whole source and can replace history, even when you choose inactive email.

Direct Resend and SendGrid setup now asks for a sender and private key. Fresh local setup keeps email off. The dispatch-only project build installs pinned pnpm under Node 22.20.0.

### Updating an existing installation

Keep the original stores, ext/0006 and all earlier migrations. Apply ext/0007_sorry_preferences.sql once before starting this Worker. Keep rer 0.2.251 and frozen dependencies. Existing grants stay unchanged. With the first Business policy catalogue, explicitly authorize lamp:sorry-stage and lamp:sorry-reconcile separately. See docs/moving-in.md for the 30-minute review and native reversal. An earlier local trial may have saved SendGrid. Choose MAIL_PROVIDER none explicitly to keep local mail off.

### Putting back

Pause writes and scheduled work. Reverse unchanged preferences on this version with the reviewed batch ID and fingerprint if needed. Keep edited records and erasures. Restore signed v1.11.101 on the same stores with both extension migrations, bindings, keys, policies, approvals and history intact. Leave subscriber operations paused until returning to v1.11.102. Never undo the original public import to reverse a subscriber batch.

## 1.11.101

Import Lamp from this repository at v1.11.101. Enter the owner, page details and first components. Hosted projects need mail configured. Use the assigned mail settings or a verified sender and private provider key. After the owner claim, open the public page and check the components.

### Updating an existing installation

Existing installations can keep their current setup. The import files serve new projects. Keep the built-in installation on its own release path. No migration, rer update or new agent consent is needed.

### Putting back

Pause setup and writes. Restore signed v1.11.100 on the same stores with the same bindings and keys. Keep the owner, page, components, mappings and history. That version cannot start a generic import or finish interrupted setup. Resume those operations on v1.11.101.

## 1.11.100

A Viewer’s agent can now read private Uptime mappings with explicit `lamp:read` consent and native access to `GET /api/app/intake/sources`. In the first policy catalogue, call `lamp.alerts.list_uptime_mappings` with one exact `source_id`. Pass each `next_cursor` back as `cursor` until null. Restart on a revision conflict. Keep monitor and component IDs private.

### Updating an existing installation

Publish-only clients need explicit consent for `lamp:read` and a token with that scope to list mappings. Clients with both scopes can continue. Check `tools/list` again. No grants change automatically. Reads follow the company’s standard policy. Connecting, editing and replacing still require an owner or admin with `lamp:publish` under the live policy. Never send a single page as a full replacement.

Keep rer 0.2.251 and the frozen dependencies. No migration is needed from v1.11.99.

### Putting back

Pause mapping work and restore signed v1.11.99 on the same stores. Keep all sources, mappings, credentials, ledgers, policies, revocations, approvals, audit and drafts. Leave held decisions in place. Refresh tool discovery and restart pagination. Listing again requires an owner or admin with `lamp:publish`. Stop read-only inventory clients on that version.

## 1.11.99

An owner or admin’s Business agent can now add, change or remove individual Uptime mappings across pages on the same source. Read `lamp.alerts.list_uptime_mappings` and pass the source ID and revision to `lamp.alerts.patch_uptime_monitors` with up to 200 changes at a time. Use the exact monitor ID and component ID. A null component ID removes that mapping. Omitted monitors keep their routes.

The editor shows mappings read-only above 200. The older `lamp.alerts.map_uptime_monitors` tool still replaces the entire list, including on larger sources. Use it only when every omitted monitor should stop routing.

### Updating an existing installation

Keep rer 0.2.251 and the frozen dependencies. No migration is needed from v1.11.98. Close open forms before editing. Use the existing grant and company policy. Check tool discovery first. Retry an uncertain patch with its original key and arguments. After a revision conflict, read again and reconcile before submitting a new change.

### Putting back

Pause mapping changes. To undo individual edits, restore the previous component IDs with a fresh revision before downgrading. Restore signed v1.11.98 on the same stores. Keep the sources, credentials, indexes, ledgers, policy, revocations, approvals, audit and drafts. Leave held decisions in place. Larger lists still route, but the old editor can overwrite them. Avoid saving those sources, changing their addresses or submitting replacement lists until you upgrade again.

## 1.11.98

To publish an incident on the status page without sending notifications, set `channels` to the string `"page_only"` on `lamp.incidents.declare`, `lamp.incidents.update` or `lamp.incidents.resolve`. Lamp checks native subscriptions and responder destinations in the same transaction. If delivery would be required, publication fails and the draft stays private. Omitting channels or passing an array keeps the existing delivery behavior.

An agent can edit or publish only its sponsoring operator’s saved draft. Viewers with read access can inspect public incident history by ID without receiving a draft revision. Publication still requires native rights and the company’s external and live policy decisions. The second policy catalogue still excludes agent publication and replacement of unique private wording.

This patch updates Vite to 8.2.6, Hono to 4.13.16 and Babel’s semver 6 dependencies to 6.3.2. Semver 7 stays separate.

### Updating an existing installation

Use rer 0.2.251 with frozen dependencies. No migration is required from v1.11.97. Keep all stores, settings and deployment records. Check tool discovery for page-only support. Keep pending decisions with their original requests. If the author or evidence differs, review the current draft before starting a new request.

### Putting back

Pause agent work and restore signed v1.11.97 on the same stores. Keep the indexes from `migrations/ext/0006_component_history.sql`, migration ledgers, policies, revocations, approvals, audit, drafts and public history. Stop page-only calls. The prior release lacks this delivery guard and the tighter author check. Do not replay writes or deliveries. Correct published wording with a new update. Rolling back code cannot recover replaced draft text.

## 1.11.97

With `lamp:read` and native access to components and alert sources, call `lamp.alerts.uptime_monitors({component_id})` for a public component before the first alert. Keep each `source_id` and `monitor_id` together. Different sources can use the same monitor ID. Lamp never matches by name or contacts Uptime for this lookup.

An empty list means there is no explicit mapping now. A hidden or missing component returns `component_not_found`. Stop if access is refused. Current mappings can be stale and cannot establish past routing, observations, customer impact or notification delivery. Use the incident and maintenance windows separately for public history.

### Updating an existing installation

Use rer 0.2.251 with frozen dependencies. No new migration is required from v1.11.96. Keep all stores, settings and deployment records.

### Putting back

Restore signed v1.11.96 on the same stores. Keep the indexes from `migrations/ext/0006_component_history.sql` and the `lamp_ext_migrations` ledger. Both history windows remain available. Stop using the monitor lookup. No data rewrite or replay is needed.

## 1.11.96

With `lamp:read`, pass the same `window` containing `component_id`, `from` and `to` to `lamp.incidents.list` and `lamp.maintenance.list`. Use UTC intervals of up to 31 days, including the start and excluding the end. Follow each tool's own cursor for prior context, matching public updates and maintenance, and public links.

Check timeline dates against recording and revision times. Backdated entries can appear later. Current state and later resolution are separate from the wording retained for the interval. Edits and visibility changes can leave gaps. These records cannot establish individual impact or subscriber receipt.

### Updating an existing installation

Use rer 0.2.251 with frozen dependencies. Apply `migrations/ext/0006_component_history.sql` through the normal migration runner before starting the updated Worker. It adds three indexes. Keep all stores, settings and deployment records.

### Putting back

Restore signed v1.11.95 application code on the same stores. Retain the indexes and the `lamp_ext_migrations` ledger. Stop using window arguments on the older tools. No data rewrite or publication replay is needed.

## 1.11.95

With `lamp:read` and drafting rights, call `lamp.incidents.inspect` with an incident ID. Only the operator who owns an untouched alert intake can read its initial revision. Edited drafts stay private and publication still requires the existing approvals.

Follow the public incident through resolution. Pass each published update ID to `lamp.incidents.reach` as `update_id` alongside the incident ID. Only delivered counts confirm delivery. A provider can accept a notification while delivery is still pending.

### Updating an existing installation

Use rer 0.2.251 with frozen dependencies. No migration is required. Keep the database, settings, backups and deployment records. Inspect a public update and check reach again as receipts arrive.

### Putting back

Restore signed v1.11.94 on the same stores. Keep all data, the migration ledger, drafts, snapshots, pending work and delivery history. Reconcile outstanding receipts without replaying publications.

## 1.11.94

Paired agents with `lamp:read` can call `lamp.incidents.reach` with an incident ID and update ID to check aggregate email and webhook outcomes for one public update. Provider acceptance can overlap pending and delivered counts. Unconfirmed mail submissions appear separately from failures.

### Updating an existing installation

Use rer 0.2.251 with frozen dependencies. No migration is required. Keep the database, settings, backups and deployment records. Recheck the same update as receipts arrive. Never resend an uncertain notification.

### Putting back

Restore signed v1.11.93 on the same stores. Keep delivery history, pending work and unsubscribe records. Use the operator log to reconcile outstanding receipts without replaying publications.

## 1.11.93

Public History now shows the scheduled maintenance window separately from the recorded completion. If a five-hour window starts at 20:00 and completion is recorded at 21:41, History shows 1 h 41 min after the scheduled start. Cancelled maintenance shows no duration. When the scheduled end is the only evidence of completion, History marks the time as unconfirmed.

### Updating an existing installation

Use rer 0.2.251 and run `pnpm install --frozen-lockfile`. Keep your data, settings, backups and deployment records. No migration is required. Check the History index and month page after the next public snapshot is published.

### Putting back

Restore signed v1.11.92 in a separate checkout with frozen dependencies to compare the previous display. That version shows the planned interval as elapsed time. Changing the checkout leaves deployed Workers and existing snapshots unchanged.

## 1.11.92

On workers.dev, Lamp now updates the operator app and public page using each Worker's own existing secrets. A successful code update returns two entries in `workerUploads`. Each names the Worker and links its prior version to the uploaded version. A dry run, first installation or explicit secret replacement cannot establish both links.

### Updating an existing installation

Use rer 0.2.251 and run `pnpm install --frozen-lockfile`. Keep the database, saved settings, deployment records and private backups. No migration is required. A code update ignores new values for existing secrets and stops if an integration needs a secret the Worker lacks. If either record is incomplete or an upload is uncertain, stop and preserve both records, including any pending upload.

### Putting back

Reverting the source leaves deployed Workers unchanged. Do not redeploy v1.11.91 to recover workers.dev secrets. Before considering recovery, verify each Worker's serving version, settings and upload history independently. A later change can invalidate an earlier link.

## 1.11.91

Paired agents with `lamp:read` can compare component groups and traverse published incident history. `lamp.components.list` includes group membership and order. `lamp.incidents.list` returns active and resolved public incidents with ordered updates. Follow each cursor until it is null. The existing private draft read is unchanged.

### Updating an existing installation

Install v1.11.91 with `pnpm install --frozen-lockfile`. Preserve the database, pairing, policy and deployment inputs. No migration is required.

### Putting back

Restore the recorded Worker version on a custom domain or redeploy signed v1.11.90 on Managed and workers.dev hosting. Keep the database and pairing. The earlier release lacks these paired comparison fields and history.

## 1.11.90

Move in accounts for each Sorry subscriber once. The dry run shows the proposed email mappings and component choices. View report checks a saved import against current Lamp subscriptions and flags changed scope. Conflicting source preferences stay unresolved and an opt-out takes precedence over another row for the same address. The move sends no mail and cannot establish relay delivery.

### Updating an existing installation

Install v1.11.90 with `pnpm install --frozen-lockfile` and retain the database, import history, pairing and deployment inputs. No migration is required.

### Putting back

Restore v1.11.89 with the same database and inputs. Use the recorded Worker version on a custom domain or redeploy v1.11.89 on Managed and workers.dev hosting. Keep the import journal and all later opt-outs.

## 1.11.89

A Managed Lamp export stops immediately when Platform reports that the hosting grant parent is unavailable. Private export diagnostics can include a Platform reason and request reference. Object conflicts and validator changes still use bounded per-key recovery.

### Updating an existing installation

Install v1.11.89 with `pnpm install --frozen-lockfile` and keep the existing deployment records and hosting inputs. No new migration is required.

### Putting back

Restore v1.11.88 with the same deployment records and inputs. Use the recorded Worker version for a custom-domain put-back or redeploy v1.11.88 for Managed and workers.dev hosting.

## 1.11.88

Managed Lamp exports refresh and retry an object that changes during the copy. If the object disappears or remains unreadable after the allowed attempts, export exits with the affected key in private stderr and leaves the archive incomplete. A successful export records the downloaded sizes and SHA-256 checksums. A live copy can miss concurrent writes.

### Updating an existing installation

Install v1.11.88 with `pnpm install --frozen-lockfile` and deploy to the original environment with the same database, pairing, deployment records and hosting inputs. No new migration is required. Run the Managed export into a new private empty directory and verify that it exits successfully with a complete manifest, zero skipped objects and matching sizes and checksums.

### Putting back

Restore v1.11.87 using the same deployment records and inputs. Use the recorded Worker version for a custom-domain put-back or redeploy v1.11.87 for Managed and workers.dev hosting.

## 1.11.87

A paired Lamp manager can prepare a hidden component for a service discovered after installation and use it in an Uptime monitor mapping. The owner can publish it from Components by clearing **Hidden from the public page** and saving.

### Updating an existing installation

Install v1.11.87 with `pnpm install --frozen-lockfile` and deploy to the original environment with the same database, pairing, deployment records and hosting inputs. No new migration is required. Check that the paired manager can prepare a hidden component and that the signed-out status page shows it after the owner saves it as visible.

### Putting back

Restore v1.11.86 using the same deployment records and inputs. Use the recorded Worker version for a custom-domain put-back or redeploy v1.11.86 for managed and workers.dev hosting.

## 1.11.86

Lamp opens on Overview with a direct link to your published status page. Incident reporting and maintenance scheduling are available from their own cards, alongside the latest page check.

### Updating an existing installation

Install v1.11.86 with `pnpm install --frozen-lockfile` and deploy to the original environment with the same database, pairing, deployment records and hosting inputs. No new migration is required. Open Lamp as the owner and follow View status page to the company's public page. Check that Report an incident opens the incident form.

### Putting back

Restore v1.11.85 using the same deployment records and inputs. Use the recorded Worker version for a custom-domain put-back or redeploy v1.11.85 for managed and workers.dev hosting.

## 1.11.85

Lamp 1.11.85 enforces acknowledged Business access revocations on the next agent request. A signed revocation retires one bearer. Other valid bearers keep their current access.

### Updating an existing installation

Keep the deployment records, hosting inputs, pairing configuration and serving Worker version. Install v1.11.85 with `pnpm install --frozen-lockfile` and deploy to the original environment using rer 0.2.230. The deployment applies migration 0109 before activating the Worker. A custom-domain installation can use `rer deploy --version-only`. Managed and workers.dev installations use the standard deploy.

Verify signed owner access and scoped reads in a disposable installation using synthetic credentials. Confirm both synthetic bearers can read, then revoke one and confirm it receives 401 while the other still reads. Repeat delivery and check both results again.

### Putting back

Before serving an earlier release, wait for all acknowledged revoked bearers to expire or close Business access on Lamp. Keep access closed until the affected bearers expire or a version that checks revocations serves again. Keep the migration and its rows on the same database.

For custom domains, run `rer deploy --put-back VERSION_ID --environment production --env-file FILE` from the v1.11.85 checkout with the recorded working Worker version. For Managed or workers.dev hosting, deploy the last working checkout with the original records and inputs.

## 1.11.84

Lamp 1.11.84 restores signed owner verification for paired Business installations. The deployed Worker returns Lamp's native owner decision, including the current owner mailbox, revoked keys and the installation's import settings.

### Updating an existing installation

Keep the deployment records, hosting inputs and serving Worker version. Install v1.11.84 with `pnpm install --frozen-lockfile` and deploy to the original environment. Before accepting the update, run `app.verify_owner`, obtain `lamp:read` through `app.access` and read `lamp.components.list`. The update requires no migration or new pairing identity.

### Putting back

For custom domains, use `rer deploy --put-back VERSION_ID --environment production --env-file FILE` with the recorded working Worker version. For Managed or workers.dev hosting, deploy the last working checkout with the original records and inputs. Use v1.11.82 for an installation affected by the v1.11.83 owner-check fault.

## 1.11.83

Lamp 1.11.83 pins rer 0.2.230 and uses scoped reads for Managed backups. It adds no migrations.

- A new D1 database applies the shipped core migrations in ordered batches and confirms both migration ledgers before setup continues.
- A custom-domain update waits for Cloudflare to make the uploaded Worker version readable before activation. It verifies the exact version before it switches traffic.
- An existing Business installation can apply its trust file with `rer deploy --pair`. Pairing checks the installation identity and preserves the public page Worker and its deployed settings.
- A Managed backup reads D1 and R2 through the installation's lease. The lease must allow D1 queries, R2 listing, and individual R2 object reads. A refused read or a still-listed object with missing bytes leaves the archive incomplete. Managed export also refuses keys that the provider URL would normalize.

### Upgrading from 1.11.82

1. Keep the deployment records and record the currently serving Worker version ID from `.rer/deploy/<environment>.json`.
2. Update to v1.11.83 and run `pnpm install --frozen-lockfile`.
3. With your own Cloudflare account and custom domains, use `rer deploy --version-only --environment production --env-file FILE`. On workers.dev and Managed hosting, use the standard deploy on the original environment. Keep the existing `LAMP_PAGE_WORKER` and its matching hostname in the hosting inputs if configured.

### Putting back to 1.11.82

With custom domains, use `rer deploy --put-back VERSION_ID --environment production --env-file FILE` from the updated checkout before switching source back. Use the Worker version ID you recorded before the update. On workers.dev or Managed hosting, use the standard deploy from the v1.11.82 checkout with the original deployment records and hosting inputs.

## 1.11.82

Lamp 1.11.82 lets the first deploy take the company's answers. Lamp pins rer 0.2.209, as 1.11.81 did, and adds no migration.

- `rer deploy --answers FILE` now supplies the page name, page description, time zone, accent colour, owner email and owner name to Lamp's deploy. Before, the deploy refused with "Missing deployment inputs" unless the env file repeated them. A value in the env file still wins.
- Once the owner is claimed, the deploy keeps those answers in `.seed/installer/setup-answers.json` (private to you, ignored by Git), so a later deploy from the same checkout needs only the env file.

### Upgrading from 1.11.81

1.11.82 adds no migration and changes no data. An env file that holds the page fields keeps working as it is.

1. Record the serving Worker version ID; it is the put-back target. It is `receipt.provider.versionId` in `.rer/deploy/<environment>.json` and must be the only version serving in Cloudflare.
2. Move the checkout to v1.11.82 and run `pnpm install --frozen-lockfile`.
3. A custom-domain installation updates in place with `rer deploy --version-only --environment production --env-file <input file>`; on your own Cloudflare account put `RER_DEPLOY_TRUST=operator-trusted` in front. A workers.dev installation, and one on managed hosting, uses the standard `rer deploy`.

### Putting back to 1.11.81

No schema or data changes, so nothing needs undoing. From this v1.11.82 checkout, before switching its source back, run `rer deploy --put-back <the version ID you recorded> --environment production --env-file <input file>` (with `RER_DEPLOY_TRUST=operator-trusted` in front on your own Cloudflare account), then move the checkout back to v1.11.81 and run `pnpm install --frozen-lockfile`. A workers.dev or managed installation puts back with the standard `rer deploy` from a v1.11.81 checkout; keep the page fields and `SETUP_OPERATOR_EMAIL` in its env file or keep the saved answers file.

## 1.11.81

Lamp 1.11.81 lets the company's agent join Lamp to the company's Uptime without anyone signing in. Lamp pins rer 0.2.209, as 1.11.80 did, and adds no migration.

- Two new agent tools do what Settings › Connected tools › Uptime does, on the Business grant of an owner or admin (the same people who may make an alert source in the console), with scope `lamp:publish` and policy class live. `lamp.alerts.connect_uptime` makes the Uptime source: the agent supplies the address key (32 random bytes, base64url) and may pick each Uptime monitor's component up front; Lamp returns `address_base`, keeps only the key's hash, and the Uptime address is `address_base`, a slash and the key. `lamp.alerts.map_uptime_monitors` replaces an Uptime source's monitor picks.
- Uptime 0.5.62's `uptime.destinations.connect_lamp` takes that address, so a company's manager joins the two tools end to end with no owner sign-in. Alerts still open private drafts only; alert rules that claim or publish stay the owner's to approve.

### Upgrading from 1.11.80

1.11.81 adds no migration and changes no data.

1. Record the serving Worker version ID; it is the put-back target. It is `receipt.provider.versionId` in `.rer/deploy/<environment>.json` and must be the only version serving in Cloudflare.
2. Move the checkout to v1.11.81 and run `pnpm install --frozen-lockfile`.
3. A custom-domain installation updates in place with `rer deploy --version-only --environment production --env-file <input file>`; on your own Cloudflare account put `RER_DEPLOY_TRUST=operator-trusted` in front. A workers.dev installation, and one on managed hosting, uses the standard `rer deploy`.

### Putting back to 1.11.80

No schema or data changes, so nothing needs undoing. An Uptime source an agent made stays and keeps working on 1.11.80; only the two tools go away. From this v1.11.81 checkout, before switching its source back, run `rer deploy --put-back <the version ID you recorded> --environment production --env-file <input file>` (with `RER_DEPLOY_TRUST=operator-trusted` in front on your own Cloudflare account), then move the checkout back to v1.11.80 and run `pnpm install --frozen-lockfile`. A workers.dev or managed installation puts back with the standard `rer deploy` from a v1.11.80 checkout.

## 1.11.80

Lamp 1.11.80 completes setup and deployment on Run Edit Run's managed hosting. Lamp pins rer 0.2.209, as 1.11.79 did, and adds no migration.

- On managed hosting every Cloudflare call Lamp's own scripts make now goes through the platform's Cloudflare proxy. In 1.11.79 setup's migrations and page settings did, but the Worker uploads (the app Worker and the page Worker), the first-run read after the upload, the version-only update and put-back, a `--restore-from` import, `export --remote` and `signin-link --remote` still called Cloudflare directly, and Cloudflare refused them (Authentication error 10000). Each of those entry points now sets Wrangler's API address to the proxy before its first provider request, so every Wrangler it starts inherits it.
- The managed Worker names are unchanged from 1.11.79: the app Worker `lamp-<environment>` and the page Worker `lamp-page-<environment>` (`LAMP_PAGE_WORKER` still wins), with D1 `lamp-<environment>-db`, R2 `lamp-<environment>-files` and queue `lamp-<environment>-jobs`.
- Nothing changes for an installation on its own Cloudflare account: Lamp uses the proxy only when the platform supplies both its origin (`RER_MANAGED_CLOUDFLARE_ORIGIN`) and a managed Cloudflare lease.

### Upgrading from 1.11.79

1.11.80 adds no migration and changes no data. An installation on its own Cloudflare account behaves exactly as on 1.11.79 and need not update.

1. Record the serving Worker version ID; it is the put-back target. It is `receipt.provider.versionId` in `.rer/deploy/<environment>.json` and must be the only version serving in Cloudflare.
2. Move the checkout to v1.11.80 and run `pnpm install --frozen-lockfile`.
3. A custom-domain installation updates in place with `rer deploy --version-only --environment production --env-file <input file>`; on your own Cloudflare account put `RER_DEPLOY_TRUST=operator-trusted` in front. A workers.dev installation uses the standard `rer deploy`.

On managed hosting, a setup that stopped at the Worker upload on 1.11.79 resumes with the same deploy command from a v1.11.80 checkout: it reuses the D1 database, bucket, queue and deployment records setup already made. A checkout that carries a local change routing `scripts/deploy.mjs` through the proxy can drop it; 1.11.80 does the same for every entry point.

### Putting back to 1.11.79

No schema or data changes, so nothing needs undoing. From this v1.11.80 checkout, before switching its source back, run `rer deploy --put-back <the version ID you recorded> --environment production --env-file <input file>` (with `RER_DEPLOY_TRUST=operator-trusted` in front on your own Cloudflare account), then move the checkout back to v1.11.79 and run `pnpm install --frozen-lockfile`. A workers.dev installation puts back with the standard `rer deploy` from a v1.11.79 checkout. On managed hosting a put-back to 1.11.79 brings back its direct Worker upload, which managed hosting refuses.

## 1.11.79

Lamp 1.11.79 accepts Business agent policy under the second agent class set, `rer-agent-classes/2`, limits public sending to what an operator published, lets an installation take its first Business trust through the version-only update, and sets up on Run Edit Run's managed hosting. Lamp pins rer 0.2.209, as 1.11.78 did.

- Each agent action is admitted only for the exact effect it planned, bound to the installation's signed policy, the paired deployment and the signed-in owner. A /2 grant needs a matching installation-local enrollment for this deployment and scope; until the Business records it, Lamp holds the grant. Requalify the destination after a restore. Grants issued under the earlier class set keep working while the signed predecessor policy they name is still current; reissue any bearer that carries no class-set version. Day-long Business bearers (1.11.78) work the same under /2: Stop and every policy revision still end them on their next request.
- An agent can start a new private incident draft or edit an existing one. A draft stays private, unscheduled and unattached to any channel. An agent edit that would remove the only retained copy of the draft's wording is refused with `incident_draft_last_copy_requires_operator`. Read tools run as planned effects, and Lamp refuses with `approval_evidence_changed` if the result changes before it is returned.
- After the policy is adopted, subscriber email, SMS and channel posts (including chat) for incident updates, incident reports, component changes and maintenance notices go out only when an operator published them. A delivery an agent published, or one queued earlier with no recorded operator origin, is suppressed for subscribers and SMS and rejected for channels with `publication_policy`. Existing component and maintenance notices keep an unknown origin. A restored queue keeps the requirement. If Lamp cannot read the evidence, the delivery stays queued and no failure mail is sent. Channel jobs published after adoption are dispatched before their retries are checked.
- An operator's existing maintenance schedule keeps its timers after adoption. A schedule an agent created needs an operator reschedule before its timers run.
- A custom-domain installation that holds no Business trust can take its first pairing through the version-only update: supply all five values `app.pair` returns (`RER_OWNER_CLAIM_ISSUER`, `RER_OWNER_CLAIM_INSTALLATION_ID`, `RER_OWNER_CLAIM_APP_ORIGIN`, `RER_OWNER_CLAIM_PUBLIC_KEYS`, `RER_BUSINESS_TRUST`) and run the same version-only command; routes, the custom domain and the import setting stay as they are, and the put-back crosses that pairing while the same five values stay supplied. A partial set, different values on a version that already holds trust, or removing the trust is refused before any write; use the standard `rer deploy` for those.
- On Run Edit Run's managed hosting, setup's own Wrangler calls (the core and company migrations and the page settings) now go through the platform's Cloudflare proxy, and the default page Worker is `lamp-page-<environment>`, the name managed hosting accepts. `LAMP_PAGE_WORKER` still wins. Nothing changes for an installation on its own Cloudflare account.
- Local development carries a Miniflare receive-loop patch; deployed Workers are unaffected.

### Upgrading from 1.11.78

1.11.79 adds five migrations: `0104_agent_effect_head.sql`, `0105_public_notice_authority.sql`, `0106_receiver_qualifications.sql`, `0107_publication_policy_floor.sql` and `0108_legacy_maintenance_timers.sql`. They apply in order, all five before the updated Worker starts (0107 needs 0104 and 0108 needs 0105). The same five apply from 1.11.77.

1. Record the serving Worker version ID; it is the put-back target. It is `receipt.provider.versionId` in `.rer/deploy/<environment>.json` and must be the only version serving in Cloudflare.
2. Let queued subscriber, SMS and channel deliveries finish.
3. Move the checkout to v1.11.79 and run `pnpm install --frozen-lockfile`.
4. A custom-domain installation updates in place with `rer deploy --version-only --environment production --env-file <input file>`, which applies the five migrations before it activates the new version. For an installation on your own Cloudflare account, put `RER_DEPLOY_TRUST=operator-trusted` in front; without it rer 0.2.209 picks an isolated deploy, which Lamp's version-only update and put-back refuse. A workers.dev installation uses the standard `rer deploy`.

Nothing else is needed: hosts, routes, the custom domain, secrets, Business pairing and the import setting stay as they are, and a paired installation keeps working on its current policy until the Business adopts a /2 policy. An installation already on Run Edit Run's managed hosting needs nothing new either: the platform supplies the proxy, and a page Worker set with `LAMP_PAGE_WORKER` keeps its name.

### Putting back to 1.11.78

The added schema stays in place and 1.11.78 ignores it, but 1.11.78 does not require an operator to have published a delivery: it sends every queued subscriber email, SMS and channel delivery, including agent-published ones and ones 1.11.79 held for lack of evidence. Deliveries 1.11.79 already suppressed or rejected are not restored by a put-back.

1. If the Business adopted a /2 policy, apply its signed Stop and withdraw this installation's /2 enrollment.
2. Review every queued subscriber email, SMS and channel delivery, deleting or letting finish what must not go out.
3. From this v1.11.79 checkout, before switching its source back, run `rer deploy --put-back <the version ID you recorded> --environment production --env-file <input file>`, with `RER_DEPLOY_TRUST=operator-trusted` in front on your own Cloudflare account and the same trust values supplied. No migration or data change is needed.
4. Then move the checkout back to v1.11.78 and run `pnpm install --frozen-lockfile`.

A workers.dev installation puts back with the standard `rer deploy` from a v1.11.78 checkout, after steps 1 and 2.

## 1.11.78

Lamp 1.11.78 deploys to Cloudflare's free workers.dev addresses with only a Cloudflare account and API key. With `LAMP_HOSTING=workers-dev`, the deploy derives `LAMP_APP_HOST` and `LAMP_PAGE_HOST` from the two Worker names and the account's workers.dev subdomain, which it reads with the deploy key. A fresh workers.dev install no longer reads every zone's Workers routes, so an account-scoped Workers key with no zone scope completes it; the route check now runs only when a deploy moves an installed Worker onto workers.dev, and a key that cannot read those routes is refused there, before any change, with Cloudflare's own refusal and the permission to add. Hosts you set still win. A dry run without a key says which addresses the real deploy will derive instead of asking for them. Lamp now pins rer 0.2.209.

The agent door now accepts Business bearers that live up to 24 hours. Stop, a lost owner or sponsor, revoked consent and every policy change still end a day-long bearer on its next request.

### Upgrading from 1.11.77

No migrations; the app itself is unchanged. An existing installation can keep the hosts in its input file. On workers.dev they may now be left unset; the derived hosts are the ones the installation already uses. Move the checkout to v1.11.78 and run `pnpm install --frozen-lockfile`. A custom-domain installation updates in place with `rer deploy --version-only --environment <name> --env-file <input file>`; a workers.dev installation uses the standard `rer deploy`. For an installation on your own Cloudflare account, run the version-only command with `RER_DEPLOY_TRUST=operator-trusted` in front; without it rer 0.2.209 picks an isolated deploy, which Lamp's version-only update refuses.

The agent door now accepts Business bearers that live up to 24 hours and advertises that limit as `bearer_max_lifetime_seconds` in its resource metadata. Stop and policy changes still stop a day-long bearer on its next request, so nothing needs reissuing early. Before returning to v1.11.77, the put-back, remove the door's adoption time from the stored policy with `UPDATE agent_door_state SET envelope=json_remove(envelope,'$.adopted_at') WHERE id=1`, or have the Business adopt a new policy sequence straight after the put-back: the earlier Worker refuses a same-sequence renewal of a policy that carries it.

## 1.11.77

Lamp 1.11.77 starts on the first try behind a proxy or without internet access. Building the local Run site no longer asks GitHub for the latest release, so `npx -y @runeditrun/rer dev just-every/run-lamp` reaches the one-click owner entry in a sandbox that reaches the internet only through `HTTPS_PROXY`. The Run site deployment still names the published release on run-lamp.com/run.

### Upgrading from 1.11.76

No migrations; the app itself is unchanged. A local Run site build names a published release only when `LAMP_SITE_PUBLISHED_RELEASE_TAG` is set.

## 1.11.76

Lamp 1.11.76 pins rer 0.2.195 for custom-domain installations. An existing unpaired installation can change its serving Worker version using its original deployment credentials. Business pairing is a separate operation.

### Forward from signed 1.11.73

Start in the clean checkout that deployed this installation. Retain its original environment name, deployment inputs, saved secrets and `.rer/deploy` directory. Verify the signed v1.11.76 release before checking out its tag. Keep the existing workers.dev, app domain, status route, import and pairing settings. Supply no new owner or pairing inputs.

In Cloudflare, read the single Worker version serving 100% and set `SERVING_VERSION_ID` to that ID. Set `ENVIRONMENT` to the original environment name, `DEPLOY_ENV` to the absolute path of its deployment inputs, and `WORK` to a new private directory outside the checkout. Run the following in Bash. Keep the saved ID for recovery.

```bash
set -euo pipefail
umask 077
: "${ENVIRONMENT:?}" "${DEPLOY_ENV:?}" "${WORK:?}" "${SERVING_VERSION_ID:?}"
record=".rer/deploy/$ENVIRONMENT.json"
jq -e --arg id "$SERVING_VERSION_ID" '
  .receipt.source.sha == "fdbb9349b82e7ea480943f30a18eee5b2de017a3"
  and .receipt.provider.versionId == $id' "$record" >/dev/null
mkdir -m 700 "$WORK"
printf '%s\n' "$SERVING_VERSION_ID" > "$WORK/serving-73.id"
git checkout --detach v1.11.76
pnpm install --frozen-lockfile
args=(--environment "$ENVIRONMENT" --env-file "$DEPLOY_ENV"
      --non-interactive --allow-seed-defaults --json)
pnpm exec rer deploy --version-only "${args[@]}" > "$WORK/forward.jsonl"
jq -es --arg id "$SERVING_VERSION_ID" '
  map(select(.event == "result")) | last | .ok and .previousVersionId == $id
' "$WORK/forward.jsonl" >/dev/null
```

Forward applies pending migrations 0096 through 0103 to the existing D1. After each operation, compare the serving deployment with the local receipt and both hosts’ `/health` responses. Check the status page, retained owner session and stored content. Confirm the routes, domain bindings, D1, bucket and ownership settings still match the recorded installation.

### Recover the recorded 1.11.73 Worker

From the same v1.11.76 checkout and shell, use the saved Worker version ID. Keep the migrated D1 and its ledgers, R2, settings and signing secrets in place.

```bash
prior=$(cat "$WORK/serving-73.id")
pnpm exec rer deploy --put-back "$prior" "${args[@]}" > "$WORK/put-back.jsonl"
jq -e --arg id "$prior" '.receipt.provider.versionId == $id' "$record" >/dev/null
```

Repeat the host, owner and content checks. While serving .73, pause agents, operator erasure, technical backup/export and restore, sender qualification, and operations relying on installation-local owner-mail authority. To move forward again, run `pnpm exec rer deploy --version-only "${args[@]}"` and repeat the checks. Repeating a completed forward reports `unchanged`. A later technical restore requires fresh destination owner confirmation and a successful sender check before resuming local owner-mail operations.

## 1.11.75

Lamp now requires a fresh destination owner confirmation after a technical restore. The retained page and existing owner session remain available.

### Upgrading from 1.11.74

Use rer 0.2.194 and apply `0102_local_mail_authority.sql` and `0103_terminal_link_authority.sql` in order before starting the updated Worker.

Signed .74 641019d561c3ff93ee5a7cf797c33e1d8e26a458 is qualified for serving and owner access only on the same D1/R2, original installation settings and signing secrets, applied 0102/0103 and ledgers.

On .74, hold technical backup/export and restore, sender qualification, and every operation relying on installation-local owner-mail authority. Its exporter carries proof rows and its .192 sender accepts older evidence. Resume those workflows on a qualified forward release after fresh destination confirmation and a successful sender check.

## 1.11.74

Connect a Business agent to Lamp for private incident drafts, component and maintenance operations, and subscriber counts. A signed policy can require approval for actions that reach customers.

Owner deployments carry the saved Business pairing settings. Run Edit Run can verify the native owner and import-door status with a signed request. When a retry uses saved settings, Lamp checks the installed import setting and stops before upload if it cannot verify it. The owner can still explicitly change the setting.

### Upgrading from 1.11.73

Back up the installation. Run `rer install` and `rer deploy --dry-run` with the retained settings. Use the published rer 0.2.192 for this upgrade. Apply the additive migrations in order before starting Lamp v1.11.74: `0096_agent_door.sql`, `0097_business_settings.sql`, `0098_business_people.sql`, `0099_business_retired.sql`, `0100_maintenance_sms_policy.sql`, `0101_agent_erasure_checkpoint.sql`.

To roll back, pause agents and redeploy v1.11.73 with the existing database and settings. Leave the added schema in place. While on v1.11.73, postpone operator erasure and new archives until you roll forward. The older Worker cannot redact agent and Business records, and its archives can include private replay aliases.

## 1.11.73

Lamp verifies its managed relay after the installation owner signs in with a verified identity or an emailed sign-in link. Terminal-issued owner links grant access without verifying the mailbox.

### Upgrading from 1.11.72

Back up the installation and apply `migrations/core/0094_owner_mailboxes.sql` and `migrations/core/0095_terminal_link_mailbox.sql` in order before starting Lamp v1.11.73 with rer 0.2.189. To roll back, redeploy v1.11.72 using the existing database and settings.

## 1.11.72

Lamp can move a company's data and subscribers in from Atlassian Statuspage, verify its owner-mail sender, and publish the first status page from the company's setup answers without another owner step. This release uses rer 0.2.188 so agents can run larger catch-ups under standing approval.

### Upgrading from 1.11.66

Back up your data and source changes and exercise a restored copy. Update to `v1.11.72` and run `rer install`. Apply `migrations/ext/0001_statuspage_page_settings.sql`, `migrations/ext/0002_statuspage_component_records.sql`, `migrations/ext/0003_statuspage_page_wide_incidents.sql`, `migrations/ext/0004_statuspage_update_presentation.sql`, and `migrations/ext/0005_statuspage_public_identifiers.sql` before starting the Worker. To roll back, redeploy `v1.11.66`.

## 1.11.71

- Lamp uses rer 0.2.187 to publish the company's first status page from setup answers, so the owner can open Overview directly unless the company requests a browser review. For upgrades from 1.11.66, back up first, run `rer install`, and apply `migrations/ext/0001_statuspage_page_settings.sql`, `migrations/ext/0002_statuspage_component_records.sql`, `migrations/ext/0003_statuspage_page_wide_incidents.sql`, `migrations/ext/0004_statuspage_update_presentation.sql`, `migrations/ext/0005_statuspage_public_identifiers.sql` before starting the Worker.

## 1.11.70

- **1.11.67** holds operator alert email while the sender is off and shows the held count in Follow-ups.
- **1.11.68** sends one digest per active operator for alerts held more than 24 hours once a sender is connected.
- **1.11.69** moves Atlassian Statuspage data and subscriber consent into Lamp through an authorized rer agent. Pending and inactive subscribers stay held, and catch-up preserves withdrawals.
- **1.11.70** verifies the configured sender in hosted smoke with one message to the installation owner.

### Upgrading from 1.11.66

Back up your data and source changes and exercise a restored copy. Update to `v1.11.70` and run `rer install`. Apply the bundled Statuspage migrations `migrations/ext/0001_statuspage_page_settings.sql`, `migrations/ext/0002_statuspage_component_records.sql`, `migrations/ext/0003_statuspage_page_wide_incidents.sql`, `migrations/ext/0004_statuspage_update_presentation.sql`, and `migrations/ext/0005_statuspage_public_identifiers.sql` before starting the Worker. To roll back, redeploy `v1.11.66`.

## 1.11.69

- **Move in from Atlassian Statuspage with your rer agent.** Carry page settings, components and groups, incident and maintenance history, and uptime. Lamp reads the original subscriber CSV and preserves email, SMS and webhook consent and component choices. Pending and inactive people stay held. The move sends no notifications.
- Catch-up honors consent withdrawals for the original page when switching between the subscriber CSV and the Management API.

## 1.11.68

- **Alerts held while mail was off arrive as one summary.** When a mail sender is connected, operator alerts Lamp held for more than a day are no longer sent one by one: each current operator gets one email saying how many were held, between which times, with a link to Overview. Alerts held for less than a day send as usual. Operators removed since the alerts were raised get none of them, and an alert whose failure an operator dismissed on Overview is not sent. Held alerts are marked complete, not deleted. Lamp settles them within a minute of the sender being connected, even when nothing else is due.

## 1.11.67

- **Operator alert email waits quietly while no mail sender is connected.** Lamp no longer queues an operator alert email it cannot send; before, every alert added a failing Operator alert dispatch to Overview's Follow-ups. Alerts already held that way now show there as one line, “Mail is off: N operator alerts held since …”, and are sent once a mail sender is connected. Slack and Teams operator alerts are unchanged.

## 1.11.66

- Native deploy reuses the brand accent colour saved by `rer setup` in the checkout when `LAMP_ACCENT_COLOR` is omitted, and defaults to `#2563eb` when neither command specifies one.
- Overview checks the public page through its Worker on workers.dev hosting. When Lamp cannot complete a check, it says the page could not be verified. A page that returns an error still shows as not answering.

## 1.11.65

- The app host’s `/health` reports the deployment identity of the Worker serving the request as soon as the new version starts serving.
- Updated the bundled rer CLI to 0.2.180. Custom domains get three minutes to become ready. A backup restore now marks restored teammates who are waiting for a fresh invite as deactivated, so they no longer receive operator alert email.

## 1.11.64

- Updated the bundled rer CLI to 0.2.176. Local start and setup use the current launcher and avoid unnecessary process inspection prompts.

## 1.11.63

- **A company's subscribers come across subscribed when it moves in.** Move in (and a Business import) from Statuspage, Better Stack, Instatus or Sorry now brings the old page's email subscribers across as they were: subscribed, with the components they chose. Nobody gets a confirmation email or is asked to subscribe again, and the move sends them nothing; every update they get from Lamp has an unsubscribe link. Send invitations, the Sorry and Business hold until cutover, and the 30-day release deadline are gone; new sign-ups and CSV lists still confirm.
- **Channels Lamp can't carry are counted, not dropped.** The dry run and the import show Subscribers by channel: for Email, SMS / phone, Slack, Microsoft Teams, Google Chat and any other channel the old page had, how many were read, how many came across subscribed and how many were not carried. Business's dry run answers the same counts as `subscriberChannels`. Cutover shows how many subscribers came across.
- **Sorry's old links tell subscribers they still get updates.** The page that Sorry's old subscribe, manage and notice links open now says the email subscribers were brought over and still get updates here, with an unsubscribe link in every email, and offers the Subscribe form to anyone no update has reached. It no longer says updates ended. A move that carried no subscribers, or a page on Managed mail, only offers the form.

## 1.11.62

- **Deploy finishes on a status address that already has its own DNS record.** When the page host is in a zone your Cloudflare account holds and already has its own CNAME, A or AAAA record (an existing status address moved to Lamp, often with CAA records beside it), `rer deploy` attaches it as the Workers route `<host>/*` on that zone instead of a custom domain, which Cloudflare refuses there (error 100117). The deploy then runs to the end: it checks the app and the page and removes the one-time setup token. The record, its CAA records and the zone's certificate are left as they are. While the record is DNS-only, the page check is skipped with a line saying so. A deploy with `LAMP_HOSTING=workers-dev` is refused while such a route sends visitors to Lamp's Worker, because the page would then answer 404. Page hosts without their own record keep their custom domain.
- **The minute's page build no longer fails while subscribers wait on the mail relay.** Lamp now reads the relay's subscriber status once the page build ends instead of beside it, so those reads no longer time out behind the build's storage writes. Before this, a page with pending subscribers logged "The mail relay could not answer N subscriber status reads" about every 6 minutes, and the queue retried the whole scheduled run.

## 1.11.61

- **Security: public reads can no longer fill your storage.** History, month and feed pages are stored only when they are pages your status page links to; any other address is answered without being kept.
- **Security: invented subscriber links write nothing.** Confirm, manage and unsubscribe links are checked as Lamp's own before anything is recorded, and the per-link limit no longer stores the link itself.
- **Security: paid messages and AI have allowances.** A number gets at most 3 SMS HELP replies a day (100 a day for the page), and AI suggestions and connection checks allow 30 calls per operator an hour and 300 a day for the installation.
- **Security: withdrawn and internal details stay off the public page.** A deleted or private incident is no longer served from the edge's outage copy, and an incident's public impact, feeds, widget, API, reliability bars and subscriber thresholds count only components the public page shows.
- **Security: sign-in and mail checks reuse keys.** The linked Auth provider's keys and Amazon SNS certificates are kept briefly instead of fetched for every anonymous request, and the first-owner claim page no longer shows the owner's email before the claim is verified.
- **What you type while the page loads is kept.** On the new-incident page and the incident update box, text typed or chosen before the page finished loading (the impact, the audience, what still works, the details, the status and the next update time) now stays in its field and is saved with the draft. Before this, a Resolved update typed on a slow first load could lose its impact and audience when the recovery check answered.

## 1.11.60

- **Short incidents can stay off History.** Settings → Look → History takes "Shortest incident in History (minutes)", 0 to 1440, 0 (show every incident) by default. With it set, resolved incidents shorter than that leave History (each month and every older page), the front page's recently resolved list and the bars' details panels. They still count in every uptime and all-time figure and bar colour, keep their own page, and stay in the feeds, the public API and notifications; an open incident always shows.
- **Subscribe says "busy" when the mail relay holds a sign-up back.** When the relay has sent its daily confirmations to one email domain, the page answers "Too many sign-ups right now; try again in N hours" instead of the one-minute rate-limit copy, and the accepted answer says a confirmation arrives "if this address can get updates" rather than promising one.

## 1.11.59

- **The day-mark details panel stays in view.** It always opens below the bar's end labels, so it never covers the key or the bar's name, and a tapped panel scrolls into view whole.
- **A resolved notice offers updates about future incidents.** Its Get updates box says "Subscribe to <page> to hear about future incidents" instead of promising this incident's later updates; an open notice keeps its earlier copy.
- **Marks read with scripts off.** Each mark carries a title with its date and state, so hovering one tells what it is without script; the script drops the title once its own details open.
- **Deploy takes the relay's answer as given.** With the platform mail relay (`MAIL_PROVIDER=rer`) and owner-only mail, deploy no longer refuses `MAIL_SUBSCRIBE_SITE_KEY`: it leaves the key unbound, prints one line saying so, and goes on. `MAIL_RECIPIENTS=subscribers` still requires and uses it.

## 1.11.58

- **Links into a page moved from Sorry no longer end at "We couldn't find that page".** A notice posted on Sorry after the move (which Sorry emails with a link to the moved address), and Sorry's subscribe, subscriber and manage-subscription pages (`/subscriber/...`, `/subscribers/...`, `/audience/...`), now open a page that says the status page has moved here, links the current status and History, says email updates from the previous page have ended, and carries the Subscribe form. Notices Lamp holds keep their exact redirect, and Sorry's month form of a notice link (`/history/2025/november/<id>-<slug>`) now redirects the same way as `/notices/<id>-<slug>`. A complete undo of the Sorry import removes these answers with the other Sorry addresses.
- **A wide link preview is shared as a large card on X too.** The page now names `twitter:card`: `summary_large_image` when the link preview image is wide (such as 1200 × 630), `summary` for a square icon.

## 1.11.57

- **A tapped mark's details are always seen whole on a phone.** The panel opens below the bar's end labels, never over them, or above the bar when only that fits, and a tapped panel scrolls into view. On touch screens each mark answers a little above and below the bar, and a tap between two marks picks the nearer one.
- **The details say what happened in plain words.** A mark shows the share of its period that was up, then each notice with when it opened and what happened, such as "Slow for 4 h 59 min" or "Slow for under a minute". The weights, "worst" and "0 min" are gone, and every length on the page reads the same way.
- **One way of writing a time.** Every time on the default page reads "Nov 18, 2025, 12:07 UTC" (or "23:07 UTC+11"), and the foot names the zone, so the Time details fold-outs that repeated each time are gone. The operator's page preview writes times the same way, and maintenance windows add the offset for zones with seasons.
- **One set of state names.** "How availability is calculated" names the states as the page does (Working, Slow, Partly down, Down, Maintenance) and says how each counts.
- **Notice pages read cleanly.** An update's component changes read as one line per kind of change instead of one line per component, an update with no promised next update leaves that field out instead of saying "Not yet committed", and a notice page links to the page's Subscribe where it cannot follow one incident by email instead of saying email updates are off.
- **No record before the page holds one.** The all-time bar and every all-time figure start at the page's set-up, or at its oldest moved-in incident or maintenance record, whatever a component's start date says. A component or group shows its own all-time bar only where its colours differ from the page's.
- **Components change during an incident without a reload.** When a newer page is published, the open page swaps in the status card, what is happening now, the components with their states and bars, and the records after them.
- **Smaller wording.** A missing address says "We couldn't find that page"; a History month's tab reads "November 2025 · History"; Subscribe says "Choose how" only where there is a choice; the "Uptime over the last 90 days" line above the all-time bar is gone.
- **Company controls for the public page.** Settings → Page takes a square icon for the browser tab and a link-preview image (served as a PNG, with a built-in status image when neither is uploaded), support contacts and links (including mailto) for the public footer, whether the footer shows the operator sign-in link, and the accessibility report address, which by default is on the status host. Components → Edit all → Public page order lets standalone components sit among the groups, with no invented heading.
- **Reword a published update in place.** An Owner or Admin can replace a published incident update's wording from its Timeline entry; it keeps its time, lifecycle and the incident's resolution time, notifies no one, and the earlier wording is kept in the private audit record. Linked corrections remain available.

### Upgrading from 1.11.56

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.57`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The core migration `0092_component_page_order.sql` adds a nullable `page_order` column to `components`; apply it before starting the updated Worker. It changes no existing value. The stored public page rebuilds once. This release has no Durable Object class or binding changes. To roll back, redeploy `v1.11.56`; the column is additive and nullable, so it stays and the earlier release ignores it.

## 1.11.56

- **Every status bar says which end is today.** Each bar is labelled at both ends: "90 days ago" (or the first month of its history) on the left and "Today" on the right, with its uptime figure between them.
- **Point at, tap or focus any mark to see what it covers.** A panel opens beside the bar with the day or months the mark covers, the share that was up, the time lost and the worst state, and each public incident in that period with its start, length, impact and a link to its notice. The arrow keys, Home and End move along a bar, a finger can slide along it on a phone, and Escape or × closes it. Without script each mark still speaks the same words.
- **Colour follows how much time was lost, not whether a notice touched the period.** Green is 99.9% up or more, amber 99.0% to under 99.9%, red under 99.0%, grey no data, counting weighted downtime. A one-minute blip in a quarter stays green; a long outage stands out.
- **The all-time record is shown once.** One "All time, every service" bar sits above the groups; a component or group shows its own all-time bar only where its colours differ, or only its figure where just the figure differs.
- **The key sits under the Components heading**, beside the first bar, instead of at the page foot.

### Upgrading from 1.11.55

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.56`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.55`.

## 1.11.55

- **The header band is the plain brand colour.** The darker wave shapes drawn over the band's top right on every public page are gone; the band is one flat colour edge to edge, for any brand colour. The logo, tagline, tabs, Subscribe and the status card overlapping the band are unchanged.
- **The current-status card has no decorative line.** The state-coloured squiggle on the card's right is gone; the state icon, headline and update stay.

### Upgrading from 1.11.54

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.55`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.54`.

## 1.11.54

- **Every public page carries the status page's header.** The subscribe answer, the confirm, manage and unsubscribe pages, and the Teams, Slack and SMS answers show the uploaded logo whole, the tagline and the page tabs, as the status, incident and history pages do. Before, they showed a small square mark and no tagline.
- **The current tab is a pale pill with the brand colour as its writing**, darkened where needed so it reads for any brand colour. The subscribe form's buttons take the header Subscribe's deep brand shade with white writing.
- **A relay unsubscribe lowers the subscriber count without a send.** Every five minutes Lamp also reads the next active email addresses from the relay and deactivates any the relay says unsubscribed.

### Upgrading from 1.11.53

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.54`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.53`.

## 1.11.53

- **Visitors can subscribe by email through Run Edit Run's mail relay, confirm-first.** With `MAIL_PROVIDER=rer`, set `MAIL_RECIPIENTS=subscribers` and the relay's `MAIL_SUBSCRIBE_SITE_KEY`. Every other email stays owner-only. The public form carries the relay's Turnstile check and gives every address the same answer. The relay sends the confirmation in its own words, and Lamp makes the address active once the relay says it confirmed. Published updates reach confirmed addresses only, each with the relay's one-click unsubscribe. Until the relay takes the company's subscribers (its domain is proved), the page stays owner-only: no email form, and direct signup gets HTTP 409.
- **The subscribe answer no longer claims a mail was sent.** It says a link is on its way if the address can get updates, so an address held by a confirmation limit is not told otherwise.
- **A relay update whose incident's first message went to no one is sent.** Before, it waited for that message's relay ID forever.

### Upgrading from 1.11.52

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.53`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.52`.

## 1.11.52

- **The default status page uses the approved 2A design.** Settings → Look → Brand lets you set Header text to Automatic (by contrast), White or Dark. Existing pages start with Automatic.
- **The status card has a white surface and a visible clock.** Its edge and icon show the current state. The timestamp shows the full date and time with the UTC offset in the page’s time zone. Time details stays available. A cool grey-blue page and a deep brand-colour Subscribe button finish the design.

### Upgrading from 1.11.51

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.52`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. The stored public page rebuilds once. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.51`.

## 1.11.51

- **The public status page explains when email updates are off.** The page shows a notice in place of email signup and keeps its feed links. Direct signup attempts receive HTTP 409 and create no subscription.

### Upgrading from 1.11.50

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.51`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.50`.

## 1.11.50

- **The public subscribe challenge works in started Lamp demos.** In 1.11.49, the challenge returned HTTP 503 because the Hono routes received the raw demo bindings. Lamp now passes the prepared bindings to Hono so the public challenge and subscription handler can use the copy’s signing material. The sign-in and authentication paths keep their existing bindings.

### Upgrading from 1.11.49

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.50`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release has no migrations or Durable Object class changes. To roll back, redeploy `v1.11.49`.

## 1.11.49

- **Your uploaded logo, the public history and the subscribe form fit on Workers Free.** In hosted measurements the Worker used about 2 ms of CPU or less on these paths, down from peaks of 73 ms for the logo, 49 ms for history and 39 ms for a subscription. The logo streams from the current stored snapshot and revalidates without opening the image. Public history uses the `public-snapshot-reads` Durable Object instance that already serves incident pages. A subscription runs the existing form, bot check and mail handler in a separate `public-subscribe` instance, and owner-only mail still sends nothing to visitors.

### Upgrading from 1.11.48

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.49`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. Upgrade in place with the existing SnapshotCache class, `SNAPSHOT_CACHE` binding and jobs Queue. This update requires no new resources or migrations. The stored public page rebuilds once after the update.

## 1.11.48

- **Signing in, setting up Lamp and running the console fit on Workers Free.** The affected paths used about 1 ms of Worker CPU or less in hosted measurements, down from a cold peak of 224 ms. This includes creating an incident, previewing it and saving its draft.
- **Public incident pages and publication checks fit on Workers Free.** The homepage streams a current snapshot directly from storage. If Lamp needs a retained copy, it reads it in the same Durable Object instance that serves incident pages. An incident document request uses about two Durable Object requests. The public host continues to keep console and sign-in routes private.

### Upgrading from 1.11.47

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.48`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. Upgrade in place with the existing SnapshotCache class, `SNAPSHOT_CACHE` binding and jobs Queue. The stored public page rebuilds once after the update.

## 1.11.47

- **Publishing a status page and opening the console fit on Workers Free.** The Worker now uses about 1 ms of CPU or less on these paths, down from roughly 100–400 ms in hosted measurements. The existing jobs Queue hands the page build to a named `publication-builds` instance of the SnapshotCache Durable Object. Sign-in and console reads, including Settings, use a separate `operator-console-reads` instance in the same namespace.
- **Settings loads the Page pane first.** Other panes fetch their data when opened.

### Upgrading from 1.11.46

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.47`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. Lamp reuses the existing SnapshotCache class, `SNAPSHOT_CACHE` binding and jobs Queue. This update requires no new resources or migrations. The stored public page rebuilds once after the update. The stored public page rebuilds once after the update.

## 1.11.46

- **Status updates fit on Workers Free.** In local measurements, saving page branding, adding a component or publishing an incident used a few milliseconds of Worker CPU per save, down from more than 100 ms. The existing SnapshotCache Durable Object handles these signed-in saves and the existing Queue publishes the page. The Queue now batches for up to one second.
- **Slow publishing keeps a save intact.** Lamp confirms a stored save even when the Queue refuses it or publication takes more than ten seconds. The Queue or the next scheduled run publishes the saved change without creating a duplicate.
- **Fresh setup works after removal.** Lamp cleans up resources from an interrupted setup and waits for Cloudflare to release the deleted storage bucket name so the next setup can reuse it.

### Upgrading from 1.11.45

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.46`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release requires no new bindings or migrations. The stored public page rebuilds once after the update.

## 1.11.45

- **A request builds the stored page only when it safely can.** Cloudflare cancels a request's work when its client hangs up and ends it 30 seconds after its answer. A page build cancelled there kept its `building` record, and nothing else could publish the page until that record was five minutes old, logged as "Snapshot build lease expired before completion". 1.11.44 moved the `/health` build to the Queue. Now a pushed metric point and an Uptime timing also hand the due publication to the Queue, and an operator's save builds in its own request only while the page's last published build took under 10 seconds. A slower page is built by the Queue consumer, and the save answers at once. Cron publishes the change within a minute if the Queue cannot take the message. When publication is due and cannot start, Lamp logs the ID of the build that holds the page, when it started and when its claim is released.
- **The public page's header takes the business's brand colour.** The saved accent colour fills a band across the top of every public page, with a soft wave shaded from the same colour, and the current-status card overlaps it. Header text is white, the page ink or black, whichever reads at 4.5:1 or better on that colour, and a white or black logo that would vanish into the band gets a thin outline. The rest of the page is white with cooler ink and no warm glow. Status colours are unchanged, and the update time and time details now sit inside the status card. Custom CSS that coloured the masthead is no longer needed and can be removed.
- **A deploy that sends through the Run Edit Run relay accepts the relay's sender.** With `MAIL_PROVIDER=rer`, `rer deploy` refused every real `MAIL_FROM` with "Conflicting MAIL_FROM senders" (exit 4), because the deploy declaration for that provider carried a placeholder sender beside the real one. The placeholder is gone: `MAIL_FROM` and `MAIL_RELAY_URL` come only from the environment or `--env-file`.

### Upgrading from 1.11.44

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.45`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations. The stored public page rebuilds once after the update.

## 1.11.44

- **`/health` answers without waiting on a page build.** On a new Worker isolate, `/health` used to rebuild the stored public page before answering when work was pending or the page came from another release. On a large page that took 30 to 50 seconds, so uptime monitors timed out after 8 to 10 seconds. The cancelled build then held the page for five minutes, logged as "Snapshot build lease expired before completion". `/health` now answers from the database and bindings only and hands that publication to the Queue, which builds it under the same lease as Cron. A workers.dev installation's app and page Workers now share one release identity (the deploy fingerprint), so neither rebuilds the page the other built. Previews still publish their own page through their Queue; their other queued effects stay off.
- **The public page names what each history date is.** Under the components, the page says availability is counted since the earliest visible component's recorded start. When incident and maintenance records begin later, it also says when they begin. It no longer shows one "History since" date taken from a moved-in component's creation. The Statuspage-compatible scheduled-maintenances API now lists the updates of maintenance windows carried over by **Settings › Move in**, the same messages their permalinks show. Their status is the source lifecycle, or null where the source kept none.

### Upgrading from 1.11.43

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.44`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations. The stored public page rebuilds once after the update.

## 1.11.43

- **Stored public pages rebuild faster.** Lamp batches database reads, shares imported history across snapshot inputs and reuses prepared reliability history during timed refreshes. Cron publishes the page independently of traffic analysis. Failed builds log the step and error so operators can tell where they stopped.

### Upgrading from 1.11.42

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.43`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations.

## 1.11.42

- **Each component and group shows its reliability over all history.** Under the 90-day record, the public page shows an **All time** figure and a compact bar for every component and group on every layout. Each mark covers one month, or several consecutive months for longer histories. The page states the method. Lamp works it out from stored incidents. Each public incident counts from its start to its resolution, or up to now while it is open, on the components it affected, at the downtime weight of its impact. Overlapping incidents count once, at the most severe. A component's record starts at its uptime start date, or else at its creation or its first incident, whichever is earlier. A group combines its components' downtime over their tracked time. History moved in through **Settings › Move in** counts, including an incident still open. Lamp computes the figures when it builds the stored page, with one query per build, so page views read nothing from the database. In a local test, a build with 7 incidents read 43 D1 rows for them.

### Upgrading from 1.11.41

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.42`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations. The stored public page rebuilds once after the update.

## 1.11.41

- **`/health` is cheap enough for an uptime monitor.** It checks that D1 answers (one `select 1`, reused for 30 seconds within an isolate) and that the R2 and Queue bindings are present, and returns 503 naming the failed dependency. It no longer writes an R2 object or puts a Queue message on a refresh, so a cold or long-idle Worker answers within a 2-second monitor limit. `/health/deep` on the app host runs the full check: D1, an R2 write, read and delete, and a Queue message, reusing a passing answer for 30 seconds. The heartbeat runs the deep check live. The dependency-health D1 row is no longer written or read.
- **An unavailable vendor source no longer shows a stale all-clear.** After three failed reads, the public page shows when the vendor's status became unavailable and names a last reported state only when it was a disruption. The public vendor API returns `state: null` while the source is unavailable and its last observation was Operational. Operators keep the last observation. For a custom Statuspage v2 source, enter the public URL ending in `/api/v2/summary.json`.
- **Published reports confirm on the reader view.** After you publish an incident report, Lamp queues the page build in a separate Worker invocation, and the editor confirms publication once every selected page serves a generation that includes the report. The editor stops checking after five minutes or a reported build failure and offers a page-build retry, which uses the saved report and its original publication and does not repeat subscriber notifications.
- **Queued Move in jobs resume.** A reviewed import that was queued before the door recorded its job ID can be applied again with the same reviewed fingerprint.
- **Local readiness matches local mail.** A local installation with suppressed mail omits the email form and its readiness check. The page address is still checked, and hosted mail still requires the form.

### Upgrading from 1.11.40

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.41`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations. Point uptime monitors at `/health`; use `/health/deep` on the app host when you need the storage and queue round trip.

## 1.11.40

- **Lamp sets a Worker CPU limit on Workers Paid.** `rer deploy` sends `limits.cpu_ms = 30000` on Workers Paid. On Workers Free it omits the setting, and Cloudflare retains its 10 ms CPU limit per HTTP request. The deploy credential must be able to read the account’s Workers settings. In workers.dev mode, the Paid limit applies to the app Worker and the separate public page Worker. Verification of the Sorry import changes is local. Whether they resolve Cloudflare Error 1102 on the hosted import remains unverified.
- **Move in resumes large imports.** Lamp keeps a private review draft and prepares it across bounded requests. Apply requires the reviewed fingerprint, resumes the same job from its last committed row position, and queues publication of the public page and feed after the final batch. If an older review was interrupted while saving its draft, Lamp returns its plan ID so you can cancel it and replan. Lamp records its local Base import-kit adaptations in `base-copies.json`. In local testing with the 1,113-record Sorry export, peak sampled CPU on the Business door fell from 2.09 s to 0.77 s.
- **Scheduled work no longer rereads history.** Lamp's minute Cron read rows in proportion to everything it had ever stored: about 1,100 rows a run after thirty days and over 7,000 with a month of provider callbacks, on a database whose Workers Free allowance every tool on the account shares. Each scheduled query now reads only work that is still due through a matching index: unfinished alert rule work, chat and social posts not yet queued for delivery, and provider callbacks not yet applied. In a local D1 test, a scheduled run read under 100 rows at both one and thirty days of history.
- **Other senders' provider callbacks leave the minute sweep.** On a shared mail provider account, a callback no Lamp send claims within fifteen minutes is set aside instead of being reread every minute. If its send is recorded later, Lamp still applies it. A callback for a Lamp send looks up its delivery directly instead of reading every delivery ever recorded.
- **Sending a notification reads only its own delivery's records.** Claiming each email or webhook delivery read every delivery attempt Lamp had ever recorded, so publishing one update cost more with every past send: about 210,000 rows for 30 subscribers after thirty days. Each claim, the update's retry schedule and the subscriber's notification links now seek their own rows, and ending an incident follow suppresses only that follower's queued notifications. In the same local test, publishing now reads about 12,000 rows, mostly for the public page rebuild.
- **Public metric charts read one stored series per metric.** A pushed or pulled minute point no longer rebuilds the whole public page, which read every incident and every minute of every metric on each push. A metric's first data, a reset to no data and a source going stale or resuming still republish at once; later points appear at the next five-minute refresh.
- **Communication performance reads on view and on Refresh.** The Settings → Reports card read every delivery in the month every 15 seconds while visible. It now reads when it comes into view and when you choose **Refresh performance**, and its month query seeks only that month's incidents and deliveries. An incident's reach panel still refreshes every 15 seconds.
- **Health reads the migration ledger once an hour.** `/health` keeps its schema observation for an hour per Worker instead of five minutes. A release applies its migrations before its Worker starts, so new instances observe them at once; `ageMs` reports the observation's age.
- **Release verification upgrades from the declared previous release.** The upgrade journey helper uses the Move in plan request supported by that release.
- **Known mobile issue.** A long imported component group heading (`.component-group h3`) can overflow the public status page at 390 px. This predates the release and remains a follow-up.

### Upgrading from 1.11.38

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.40`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. Apply `0091_bounded_scheduled_reads.sql` before starting the updated Worker. It adds indexes for due work and delivery lookups, markers for queued posts and unmatched provider callbacks, and a table with one public series row per metric. The migration writes zero data rows. After the upgrade or an archive restore, the minute sweep marks posts whose deliveries were already queued and sets aside old unmatched provider callbacks. The metrics repository builds missing series rows from stored minute points as scheduled work or metric writes run.

## 1.11.38

- **Owners can update or hand over their account.** Save a name-only change in **Settings → Team → Operators → Owner account** or through `POST /auth/owner-profile`. Email changes stay pending until confirmed in the requesting session. A confirmed handover revokes the confirming session and every session, minted management credential, linked identity and passkey of the previous Owner. With mail on, Lamp notifies the previous address and sends a separate one-time sign-in link to the new address when email sign-in is available. If the installation requires a sign-in provider, the incoming Owner signs in with that provider. With mail off, Lamp shows the one-time sign-in link to the signed-in outgoing Owner as their session ends. The outgoing Owner hands it directly to the holder of the new address, who opens it to sign in. With mail off, Lamp cannot verify the new address. Copy the already-verified address verbatim and check it before confirming. The audit log records the addresses and the revocation choice. Turn off revocation for a rename that keeps access. Move in keeps its history.
- **Business grants follow the stored Owner email.** After a handover on a platform-installed Lamp, the RER grant signer must name the new stored Owner email. Business reads go from HTTP 200 to HTTP 403 `invalid_grant` until RER signs grants for that address. A Lamp deployed by an agent with `rer deploy` mints no RER grant and is unaffected.
- **Owner email changes use Base’s recent-proof window.** In Base 0.2.133, step-up proof applies across actions. A recent email-link sign-in or step-up completed for another action can authorize an email change. Binding step-up proof to the action is pr’s follow-up.
- **Hosted Staff publication waits for the reader view.** Lamp confirms that readers can see an incident update only after the Staff landing page and the other selected pages serve the generation that includes it. This change passed the Opus review labeled 1.11.38.
- **Public incident follow respects the mail setting.** With mail off, public incident pages no longer offer email follow. The page shows the other follow options only when they are available.
- **The first-run guide explains set-up order and the first check.** Set Lamp up after the tools whose components it shows. For the first check, open the public page signed out and verify that each visible component shows its state.
- **The retained-snapshot test fixture declares its subscription channels.** The fixture defaults to no available channels unless the test supplies them.

### Upgrading from 1.11.37

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.38`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. Apply the owner email confirmation migration before starting the updated Worker. If you hand over the account, verify the new Owner can sign in, check that Move in still uses the same owner account and take a new backup. Restoring an earlier archive can revert the handover by restoring the previous Owner address and linked identities from that archive. On a platform-installed Lamp, the RER grant signer must then name the restored address.

## 1.11.37

- **Local archive restore explains what to do next.** Held subscriber confirmations stay on hold. When email is enabled, use **Restore page data → Send confirmation emails** so subscribers can confirm by following their own links. To use a localhost passkey again, run `rer setup` and then `rer dev --host localhost`, open the new private owner link, and re-enroll it in **Settings → Sign-in**.
- **Hosted backups report progress.** The terminal shows when Lamp is backing up D1 data, listing R2 objects, and copying them. While an export runs, Lamp updates progress every 15 seconds, including the copied and total object counts during the copy.
- **Lamp pins rer 0.2.133.** Hosted `rer signin` prints the one-time owner link on a `RER_OPEN` line. Local D1 migration apply retries once on a Wrangler internal error, and a first local start can wait for machine load to ease while reporting progress. Deployment removal rechecks the recorded identity before deleting a Worker by name and before replaying named Worker or R2 writes.

### Upgrading from 1.11.36

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.37`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations. After a local restore, run `rer setup` with the original owner before starting Lamp and follow the printed confirmation and passkey guidance.

## 1.11.36

- **Move in shows when the public page is still publishing.** After a hosted import or undo, Lamp shows publication progress and waits for the public page and feed before reporting **Imported** or **Undone**.
- **Cloudflare deploys can recover a partially uploaded Worker.** Lamp pins rer 0.2.132 and marks each uploaded Worker version. If a later step such as queue setup fails, a retry can verify and adopt that upload before continuing. The removal command can also verify and remove the pending upload.
- **Deployment removal can resume.** Removal uses a resumable Cloudflare bulk purge for the R2 bucket. If removal reports `remove-incomplete`, rerun the same command with the same environment and input file until it says `read back: none remains`.

### Upgrading from 1.11.35

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.36`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations. After upgrading, check that Move in waits for the public page and feed to reflect an import or undo.

## 1.11.35

- **Add subscriber follows the installation's mail settings.** On a hosted installation with email off, Email and Webhook are disabled before submission. SMS is available when configured. The restore preview explains that email must be enabled to send confirmations to held subscribers.
- **Local sign-in explains how to set up a passkey after restore.** Local passkeys must be enrolled again after restoring an archive. Open the private owner link on localhost and choose **Settings → Sign-in → Set up a local passkey**.
- **Recovery and maintenance guides clarify what to expect.** New webhook subscribers need a contact email and start receiving notifications after the contact confirms. With email off, a public maintenance reminder needs an active subscriber on an available non-email channel who follows a selected component. If removal reports `remove-incomplete`, run the printed retry with the same environment and input file until it says `read back: none remains`.
- **Scheduled refreshes reuse unchanged snapshot inputs.** Lamp tracks changes with D1 triggers and reloads the snapshot inputs when they change. On quiet ticks it can refresh the public page and feeds from the saved inputs while advancing time-based views. The scheduler also skips idle reminder and metric work. In local testing, a five-minute refresh of the 18-incident fixture read 54 D1 rows, down from 1,230.
- **Import invalidation follows public changes.** Subscriber-only import rows avoid repeated writes to the public snapshot marker. Imports still refresh affected public projections, including Sorry history redirects. An unreadable saved snapshot source is reloaded from D1.

The Opus D1 review labeled 1.11.35 raised two non-blocking findings, both fixed here. The subscriber and passkey fixes passed the Opus review labeled 1.11.36.

### Upgrading from 1.11.34

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.35` and run `pnpm install --frozen-lockfile`. Apply `0088_snapshot_source_revision.sql` and `0089_import_snapshot_invalidation.sql` through the standard migration path before starting the updated Worker. After upgrading, check the channels offered by **Add subscriber**, re-enroll a local passkey if you restored an archive, and verify scheduled maintenance on the public page and feed.

## 1.11.34

- **Hosted webhook enrollment and subscriber confirmations use the validated deployment sender.** Redeploying with email enabled fills an empty sender in Settings from the validated deployment address and preserves any sender already saved.
- **Restored email subscribers stay held while email is off.** The Restore section disables **Send confirmation emails** and explains how to enable it. Held subscribers receive nothing while they wait for confirmation.
- **Protected pages explicitly include Viewers.** The sign-in message explains that any active operator signed in to this Lamp, including a Viewer, can open the page.
- **One-minute health monitoring uses far fewer D1 reads.** Each Worker isolate reuses its schema observation for up to five minutes. The response reports the observation time and age, and reports the observation as unavailable when a refresh fails. In local testing, one-minute polling used about 28,000 D1 rows per day, down from 1.55 million, within the Workers Free allowance. The public status page, Atom feed and widget script read no D1 rows in the same test. Snapshot rebuilds reuse the selected incidents when fetching their updates and reports.

### Upgrading from 1.11.33

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.34` and run `pnpm install --frozen-lockfile`. This release adds no migrations. If your hosted installation had email off and saved an empty sender, run `rer deploy` with the same environment and your deployment input file configured to enable email and supply a valid sender. The redeploy fills the saved sender so webhook enrollment and subscriber confirmations can send. After upgrading, check subscriber confirmations for the mail setting you use, protected-page access with a Viewer account, and `/health` from your monitor.

## 1.11.33

- **Protected pages explain who can read them.** Settings labels the former Named audience option **Operators only**. Settings, the protected-page sign-in screen and the documentation explain that every active operator signed in to this Lamp, including a Viewer, can read both Staff and Operators only pages. Page-specific reader grants are planned separately.
- **Setup identifies invalid component names.** Lamp points to the line for a name that is too long, blank or duplicated, including components inside a group. Correct the draft and select **Retry publishing** to continue from the same setup.
- **Overview shows maintenance reminder follow-ups only where they apply.** With email off, public maintenance only shows subscriber reminders when a configured non-email channel has active subscribers. Protected-only maintenance stays out of subscriber reminder follow-ups.

### Upgrading from 1.11.32

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.33`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations. Check protected page access, correct an invalid component on a fresh setup and retry publishing, and check Overview with email off and no non-email recipients.

## 1.11.32

- **Open Lamp waits for your public page.** Setup stays on `/setup` with a disabled **Publishing…** button until the public snapshot includes all your components. If a component fails to publish, Lamp names it and lets you retry from the same draft. The retry publishes any saved components still missing from the public page before opening the workspace.
- **Setup agents can confirm publication.** Poll `GET /setup/state` for `state: "claimed"`. Lamp records that state after the public snapshot includes the setup changes.
- **Only one setup publication runs at a time.** Lamp keeps an in-flight publication running if the browser or agent disconnects and refuses overlapping setup requests.

### Upgrading from 1.11.31

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.32`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations. On a fresh installation, check that Open Lamp waits for all components to appear publicly before opening the workspace.

## 1.11.31

- **Incident previews follow the mail setting.** With email off, the incident composer offers only the page preview. The Email tab is hidden when drafting or editing an incident update.
- **Hosted terminal sign-in returns to the Staff page you opened.** Open the one-time owner link in the same browser that opened the protected page to return to its original address, including its query string.
- **Cloudflare dry-run errors explain where to put credentials.** Set the account ID and API token together in the shell environment or together in the private deployment file. The deployment guide also explains what to do when a credential helper injects the token.
- **Local first start uses rer 0.2.131.** Lamp can check the owner sign-in page on macOS with an isolated home directory. While Lamp starts, the proxy returns a retryable 503 and the launcher reports progress.

### Upgrading from 1.11.30

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.31`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations. Check incident previews with email off, hosted terminal sign-in from a protected Staff URL and a local first start.

## 1.11.30

- **Hosted backups handle files that disappear during export.** Lamp checks R2 again when an object vanishes during the copy and lists any skipped objects in the console and backup manifest. An interrupted export leaves an `.incomplete` marker. Retry in a new empty folder.
- **Email controls follow the mail setting locally and on hosted installations.** When email is off, incident publishing hides the Email option and maintenance hides the email preview.
- **Maintenance shows which reminder channels are active.** When email is off, the public schedule names the active Webhook, SMS, Slack or Teams channels, or says when no active subscriptions can receive the reminder. Staff-only notices still have a page preview.
- **Publish a completed incident report in one click.** Publish report saves any unsaved changes and publishes the completed report.
- **Local passkey challenges are tracked per attempt.** Starting another sign-in or enrolment in the same browser no longer replaces a pending challenge.

### Upgrading from 1.11.29

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.30`, run `pnpm install --frozen-lockfile` and use the same environment and input file for an existing deployment. This release adds no migrations. Check hosted backup completion, publishing with email off, the Staff-only maintenance preview and local passkey sign-in.

## 1.11.29

- **Local sign-in returns you to the protected page you opened.** Terminal owner entry and localhost passkey sign-in preserve the requested path and query string. Local owners can enrol a passkey for later sign-ins.
- **The embeddable banner works in local development.** The generated banner tag can load Lamp's widget script from the local status-page host.
- **Publishing explains when email is off.** Incident publishing suppresses the email option when email is disabled. Maintenance explains that reminders can still use other configured channels.
- **Local install and update instructions follow the latest published release.** The Run page shows the published tag, and the Run page, Getting started and README resolve the release at launch. The README and local update guide move an existing tagged checkout to the latest published release.

### Upgrading from 1.11.28

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.29`, run `pnpm install --frozen-lockfile`, and use the same environment and input file for an existing deployment. Apply migration `0087_local_passkeys.sql` through the standard migration path. Local passkey credentials stay outside portable archives. Check local owner entry, the local banner and publishing with email disabled.

## 1.11.28

- **Local startup makes time for Chromium.** Lamp gives Chromium up to five minutes to download on a fresh checkout before starting the app. The checkout pins rer 0.2.129, which gives browser preparation its own budget before the private owner-entry check.
- **Long deployment removals report progress and can resume.** Lamp reports each resource and progress during an R2 purge. Each invocation allows up to 60 seconds per resource readback and 10 minutes per R2 bucket purge. If it reports `remove-incomplete`, rerun the same command and wait for `read back: none remains`.
- **Staff and named audience pages show their saved accent colours.** The accent appears in the masthead, including on retained pages. Signed-out visitors opening a protected page in a browser get a sign-in link that returns them to that page.
- **The README and Run page show a tagged local install.** The homepage links to the deployment dry-run guide. The deployment instructions show the first-owner name flag and explain how to run with email disabled.
- **Setup guides explain first-owner sign-in for Run Edit Run Business.** The setup agent uses the one-time HTTPS link from `rer signin` and passes it only in `session.report` as `tools[i].sign_in`.
- **Release verification follows the documented local launch.** The journey uses the public rer installer and the tagged clone steps from the guide, checks the Run page command, and exercises owner entry and status publication.

### Upgrading from 1.11.26

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.28`, run `pnpm install --frozen-lockfile` and run `rer deploy` with the same environment and input file. Check local owner entry, deployed owner sign-in, and the saved accents and access controls on Staff and named audience pages. This release adds no migrations.

<!-- Run Edit Run fleet, 2026-11-22. -->

## 1.11.26

- **Publish to selected status pages.** In Settings, configure Staff and named audience pages with their own paths, branding and components. An operator can send one incident publication or maintenance notice to the selected pages. Protected pages require an active Lamp operator session.
- **Keep the public page in place.** Existing addresses and feed identity carry forward. Staff-only records stay out of public pages, feeds, widgets, badges, API responses and notifications.

### Upgrading from 1.11.25

Back up owner source and data and exercise a restored copy before adopting. The standard deploy applies the additive status-page migration before the updated Worker starts. Keep the existing public host and configuration. Check the public feed identity, sign-in, page settings, and Public and Staff publication on the restored copy.

### Known limits

Named audience pages currently use operator authority. Audience membership and subscriptions, full per-page themes and languages, and protected reads during database outages await their corresponding contract work.

<!-- Run Edit Run fleet, 2026-11-21. -->

## 1.11.25

- **See which ungrouped components move in a Sorry dry run.** Lamp names each ungrouped component that moves below the groups, marks it as changed and explains that Lamp lists groups first.
- **Lamp uses rer 0.2.126.** The pinned tool supports the local startup, owner entry and archive restore steps in RUN-LOCALLY.md. Local port inspection now stops at its deadline if the inspection process hangs.

### Upgrading from 1.11.24

Back up data and your source changes first. Update the checkout to `v1.11.25`, run `pnpm install --frozen-lockfile` and run `rer deploy` with the same environment and input file. This version adds no migrations. Keep the backup and exercise a restored copy. Check sign-in, first-run setup, Settings, incident publication, maintenance notices and your intended mail configuration. Review imported Sorry templates before using them. Preserve the original deployment checkout, ownership records and account credentials for `rer signin`. Earlier installations also follow the retained upgrade notes below, including the migration introduced in 1.11.17, the mail-off instructions in 1.11.19 and keeping `INSTALLATION_KEY` with their private secrets.

### Known limits

Use the source revision that created a technical archive for the initial restore, then update the restored copy normally. Restore into an empty destination. The existing accessibility evaluation covers selected journeys and leaves some WCAG 2.2 AA criteria unevaluated.

<!-- Run Edit Run fleet, 2026-11-21: Lamp 1.11.25 release metadata. -->

## 1.11.24

- **Maintenance notices follow the transition.** Starting a window sends its start notice and completing it sends its completion notice. The public status page lists upcoming maintenance through the fourteen-day boundary.
- **Component states and times are easier to read.** Lamp uses Working, Slow, Partly down, Down and Maintenance for component states. Times show a familiar zone name, such as New York time. Open Time details on the public page for exact UTC offsets. Settings → Page gives Time zone details a full-size control.
- **The public status page starts with the first published snapshot.** The page, Atom feed and widget report that status is unavailable until Lamp has published its first snapshot. After an operator publishes a new update, a request carrying the previous snapshot’s cache validator gets the current content.
- **Technical archives restore into an empty local installation.** Lamp skips rer’s internal bookkeeping tables when exporting and restoring, so those tables no longer prevent a local restore.
- **Verify old bookmarks during Cutover.** Lamp checks that each legacy bookmark redirects to the expected Lamp page and reports an unexpected destination, an unavailable page or an unreachable address.
- **Reconcile notifications in the Delivery log.** The CSV covers the full set of deliveries matching the active filters. If a subscriber delivery fails and can be retried, Lamp schedules up to five retries over one hour.
- **Local invitation guidance explains where links work.** An operator can open a pending invitation in the same browser. To send a teammate an invitation they can open elsewhere, invite them from the online copy with email enabled.
- **The checkout uses rer 0.2.125.**

### Upgrading from 1.11.23

Back up data and your source changes first. Update the checkout to `v1.11.24`, run `pnpm install --frozen-lockfile` and run `rer deploy` with the same environment and input file. This version adds no migrations. Keep the backup and exercise a restored copy. Check sign-in, first-run setup, Settings, incident publication, maintenance notices and your intended mail configuration. Review imported Sorry templates before using them. Preserve the original deployment checkout, ownership records and account credentials for `rer signin`. Earlier installations also follow the retained upgrade notes below, including the migration introduced in 1.11.17, the mail-off instructions in 1.11.19 and keeping `INSTALLATION_KEY` with their private secrets.

### Known limits

Use the source revision that created a technical archive for the initial restore, then update the restored copy normally. Restore into an empty destination. The existing accessibility evaluation covers selected journeys and leaves some WCAG 2.2 AA criteria unevaluated.

<!-- Run Edit Run fleet, 2026-11-19: Lamp 1.11.24 release metadata. -->

## 1.11.23

**The install description's declared hash matched an older file: approving Lamp on the platform said it could not be installed yet; fixed.**

- **Get your team into Lamp.** Settings → Operators explains what each role can do before you send the invitation. Communicator is the default so a teammate can publish updates without managing settings or other operators. Pending invitations show the selected role. On a local copy, open the pending link in the same browser to try the role, or put Lamp online with email enabled to invite someone on another computer.
- **Set up your page and see its identity in Lamp.** Choose an accent colour during local installation and search by city for a time zone during first-run setup. Setup keeps a valid saved zone and suggests the browser zone if the saved one is invalid. The saved page name appears in the workspace, browser tab and sign-in card. Add a wide logo and an optional separate square icon during setup or in Settings → Page. Settings → Look explains invalid colour values and keeps the last saved colour until the new value is valid. Maintenance forms show the chosen time zone.
- **See what customers can see after publishing.** The incident record links to the public page and shows the latest customer-facing update once it is public. The next draft has its own editor. Use the Page and Email previews to check the customer's update. The email preview explains how Lamp chose the incident impact and says when local email is off. Set each affected component's impact before publishing. A correction starts from the original wording and links both public updates. Resolving an incident warns when a manual component status will remain in effect and offers a way back to Automatic.
- **Know what this copy can send.** Notification settings show the actual email and text configuration, explain when a local page cannot be opened by customers, and link to setup instructions. The inactive sender field is hidden and technical deployment inputs are under Details.
- **Change maintenance plans without losing the record.** Cancel with an optional customer reason, reinstate the same window, or cancel it again. Previous subscribers receive the applicable cancellation or change notice. An announcement or change in the last 24 hours replaces the reminder. Public and email notices separate impact from affected services. The public page shows the time range in the page’s time zone. The Delivery log names the maintenance window and notice type. Overview shows when overdue work was due and where to start, complete or cancel it.
- **Review what will move from Sorry.** Dry runs and saved jobs list each supplied field, its outcome and the next action in a searchable, downloadable field ledger. Unsupported resources and shortened values are called out. Notice and update templates retain their original wording and source scope privately. Applying a template leaves the draft's status, audience and affected services for review before publication. Move in sends no notifications and preserves edited templates on undo.
- **Manage installation and connections more clearly.** Hosted setup records the exact migration files D1 confirmed, including after a partial apply, so health reports the observed schema separately from uptime. Native removal checks that both workers.dev Workers and their proven resources are gone and can resume if a provider leaves resources behind. The install guide and local sign-in page explain how to make the CLI available in a new terminal. Jira Service Management and Opsgenie settings keep matcher edits separate from saving a replacement key.
- **Keep the public page readable during a storage interruption.** When Lamp serves the last known status, the page and feeds label when it was generated. A retained page also keeps its uploaded logo.

Upgrading from 1.11.22: back up data and your source changes first, update the checkout to `v1.11.23`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. The deploy applies `0082_repeated_maintenance_cancellation.sql` and then `0083_sorry_template_metadata.sql` before starting the updated Worker. Keep the backup and exercise a restored copy. Check sign-in, first-run setup, Settings, incident publication, maintenance cancellation and reinstatement, and your intended mail configuration. Review imported Sorry templates before using them. Preserve the original deployment checkout, ownership records and account credentials for `rer signin`. Earlier installations also follow the retained upgrade notes below, including the migration introduced in 1.11.17, the mail-off instructions in 1.11.19 and keeping `INSTALLATION_KEY` with their private secrets. The checkout keeps rer 0.2.121.

<!-- Run Edit Run fleet, 2026-11-18: Lamp 1.11.23 release metadata. -->

## 1.11.22

**Published status-page snapshots no longer accumulate without limit in R2.** After a successful publication and pointer readback, Lamp keeps the current and previous snapshot generations and prunes older versions in bounded batches. An existing pile drains over successive successful publishes. A failed publication deletes nothing; deferred cleanup resumes on a later publish. Deployment removal clears snapshot objects with the rest of the files bucket.

The deployment guide explains the two-generation retention policy and its bounded cleanup. The checkout keeps rer 0.2.121.

Upgrading from 1.11.21: back up data and your source changes first, update the checkout to `v1.11.22`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations or contract meaning changes. Keep the backup, exercise a restored copy and check your installation's sign-in, first-run, Settings, incident and maintenance workflows and intended mail configuration. Preserve the original deployment checkout, ownership records and account credentials for `rer signin`. Earlier installations also follow the retained upgrade notes below, including the migration introduced in 1.11.17, the mail-off instructions in 1.11.19 and keeping `INSTALLATION_KEY` with their private secrets.

<!-- Run Edit Run fleet, 2026-11-17: release metadata for bounded R2 snapshot retention. -->

## 1.11.21

**A fresh Lamp deployment completes in one command.** `rer deploy` resumes partially applied migrations while progress continues and checks that every shipped migration is recorded before writing page settings. The deployment form exposes the public app and page addresses, the optional public Worker name, the mail choice and the resource prefix.

- **Name a second copy with `--environment`.** For example, `--environment staging` creates the `lamp-staging` copy. Leave `LAMP_RESOURCE_PREFIX` unset: a custom prefix is refused when it cannot be combined with the deployment owner claim. `rer signin` checks the recorded app Worker and its live ownership receipt; it cannot repair a failed owner claim.
- **Email-off installations say what is available.** `rer deploy` defaults to `MAIL_PROVIDER=none`; choose a provider explicitly to enable email. Overview reports email as off without promising a working email subscription form, and the public page explains that email subscriptions are unavailable. The deployment and sign-in guides explain owner entry without email, the choices for other operators and the inputs that must stay unset when email is off.
- **The install and deployment guides explain the checkout's rer pin.** They point to `package.json` and `pnpm-lock.yaml`, distinguish the installed CLI from the checkout's pinned version and clarify deployment, scheduled work and removal retries. This checkout uses rer 0.2.121.

Upgrading from 1.11.19: back up data and your source changes first, update the checkout to `v1.11.21`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations or contract meaning changes. Keep the backup, exercise a restored copy and check your installation's sign-in, first-run, Settings, incident and maintenance workflows and intended mail configuration. Preserve the original deployment checkout, ownership records and account credentials for `rer signin`. Earlier installations also follow the retained upgrade notes below, including the migration introduced in 1.11.17, the mail-off instructions in 1.11.19 and keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.19

**Lamp can run with email deliberately turned off.** Hosted installations can select `MAIL_PROVIDER=none` without a sender, sending key or DKIM inputs. A missing or deferred selection does not turn email off, and conflicting sending credentials are refused. Enabled mail providers retain their checks.

- **The deployment owner can sign in without email.** Run `rer signin` from the checkout that deployed the selected environment, with the same Cloudflare account credentials and recorded deployment ownership. It checks the recorded app Worker, including a custom app name; the public Worker is not a sign-in target. The hosted sign-in page explains that email links and invitations are unavailable and exposes no development sign-in shortcut.
- **Mail-off installations can finish first-run and save Settings.** Opening Lamp after Skip or Read website works without a sender. Incidents, maintenance and public status work remain available. Email-dependent actions report unavailable, and operator email alerts remain pending rather than claiming delivery. Other operators need a configured sign-in provider or an administrator to enable email.
- **The checkout uses rer 0.2.118.** This release includes Lamp’s native setup, deployment, management and runtime adoption of its mail-off support.

Upgrading from 1.11.18: back up data and your source changes first, update the checkout to `v1.11.19`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. To deliberately disable email, set `MAIL_PROVIDER=none` and remove sender, sending credentials, relay settings, DKIM inputs and secondary mail-provider configuration as described in `docs/deploy.md`. Preserve the original deployment checkout, ownership records and account credentials for `rer signin`. Keep the backup, exercise a restored copy and check your installation’s sign-in, first-run, Settings, incident and maintenance workflows. Earlier installations also follow the retained upgrade notes below, including the migration introduced in 1.11.17 and keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.18

**Imported incident messages stay readable in full.** Statuspage and Sorry incident updates display the complete retained source message as one message, without splitting words or putting its continuation under Additional details. Existing imported updates use retained import history when their saved wording has not been edited.

- **Imported maintenance keeps its messages and authored states.** Statuspage maintenance now carries its update history. Operator and public history show each imported message with its own source lifecycle in Lamp’s wording; a message without a recorded state uses the neutral Imported update label.
- **Returning owners go back to the app.** After first-run setup is complete, opening a saved setup address through app navigation returns to the app instead of showing Welcome again.

Upgrading from 1.11.17: back up data and your source changes first, update the checkout to `v1.11.18`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout keeps rer 0.2.108. Keep the backup, exercise a restored copy and check your installation’s imported incident and maintenance history and returning-owner navigation. Earlier installations also follow the retained upgrade notes below, including the migration introduced in 1.11.17 and keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.17

**Older public history remains reachable as your Lamp grows.** The history page shows completed incidents and maintenance in pages of up to 50 records, with Older history and month links. Atom and RSS feeds link to older entries within their twelve-month window; component feeds keep their filter. Permanent record addresses remain available, and internal-only records do not take public history slots.

- **Scheduled work looks for what is due.** Notification preparation, incident update and report reminders, and subscriber capacity checks use indexed work and maintained counts instead of repeatedly reading accumulated history. Restored backups rebuild derived reminder work from the restored records and reminder history before it is used.
- **Subscriber CSV imports accept visible component names.** Names ignore case and surrounding spaces, and existing component identifiers still work. The import form lists both. A refused row identifies an unknown or ambiguous component value, or explains the invalid destination or contact field, while other valid rows can proceed through the existing consent and invitation flow.
- **Sorry imports preserve the affected component scope.** A group listed beside specific members no longer marks their siblings as affected. If an incident's recorded end precedes its start, Lamp uses an authored resolved update after the start when one exists and explains that choice; otherwise it refuses the notice. Source messages and publication times remain intact.
- **Audit rows and their CSV export name surviving subjects.** Subscriber entries use readable destinations and report entries name their incident. Erased subscribers and removed records keep anonymous history without restoring copied identifiers.
- **New native workers.dev installations can choose the public Worker name.** Set `LAMP_PAGE_WORKER` and a matching `LAMP_PAGE_HOST` under your account's workers.dev subdomain. The operator Worker and data resource names keep their existing names. Keep the same choice on redeploy: setup refuses a changed recorded target or an unrecorded occupied Worker before provisioning. The option is refused with custom-domain hosting, which also checks the recorded public Worker identity.
- **The deployment guide keeps attribution out of its rendered instructions.**

Upgrading from 1.11.16: back up data and your source changes first, update the checkout to `v1.11.17`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. The deploy applies one new migration, `0081_scheduled_work_indexes.sql`, after 0080 and before starting the updated Worker. It adds scheduled-work and public-history indexes, derived reminder work tables and triggers, subscriber capacity counts and restore-initialization tracking. Existing subscriber, incident, update and reminder history remains the source record; the first scheduled-work use rebuilds derived reminder work when needed after a restore. Keep the pre-upgrade backup and check your installation's scheduled notifications, reminders, public history and import workflows after updating. The checkout keeps rer 0.2.108. Earlier installations also follow the retained upgrade notes below, including the two migrations introduced in 1.11.16 and keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.16

**First-run setup keeps your saved time zone.** Reading your website and confirming setup preserve a valid saved zone. An invalid saved zone falls back to the browser's zone, or UTC if neither is valid. Page-settings saves also record the operator and the previous and new time zones in the audit log.

- **Incident lists load one page at a time.** Active and resolved incidents have separate Previous and Next controls, 50 incidents per page and totals for each list. Imports and backups still include complete incident update histories.
- **The subscriber directory reads the page you are viewing.** Its oldest-first order remains stable when subscribers share a join time. Component reads also avoid loading unrelated history, and reading components no longer starts pending notification work.
- **Website and status-feed reading handle malformed markup more reliably.** Website icon detection processes leading SVG comments without repeatedly revisiting them, and feed text removes nested markup before displaying it as plain text.
- **The build uses Vite 8.2.4.** The checkout keeps rer 0.2.108.

Upgrading from 1.11.15: back up data and your source changes first, update the checkout to `v1.11.16`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. The deploy applies two migrations in order: `0079_subscriber_directory_order.sql` adds the subscriber directory order index; `0080_incident_list_paging.sql` adds incident-list indexes and backfills lifecycle totals maintained by database triggers. The migrations retain existing subscriber and incident records and incident update history. Keep the backup before deployment and check your installation's workflows after updating. The checkout keeps rer 0.2.108. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.15

**Public subscription choices now match the channels your Lamp can send through.** Email remains available, and SMS, Slack and Teams appear when configured. The Teams form links to instructions for creating a Workflows webhook before asking for its URL, and channel result pages offer a way back to subscriptions.

- **Reopening an incident starts from the component state readers last saw.** Its preview and publication no longer use the incident's old, resolved component attachments as the previous state.
- **Availability report downloads use readable component names.** CSV and PDF filenames use short, file-safe names, with numeric suffixes when names collide.
- **The subscriber directory names selected components.** CSV invitation batches show their import time and remaining count. On a local Lamp, invitation feedback says no email was sent and links to Confirm locally in the Delivery log.
- **Managed mail reports who handles sender authentication.** A configured Run Edit Run relay reports that the platform manages authentication, without claiming inbox delivery. An incomplete managed mail connection gives guidance for restoring it instead of asking for a direct-provider credential.
- **Settings shows the built Lamp version.** The health response also includes `buildVersion` and a version 1 `schemaObservation` with the observed migration count and inventory digest, or a reason the inventory could not be read. This observation is separate from the installation's liveness result.

Upgrading from 1.11.14: back up data and your source changes first, update the checkout to `v1.11.15`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout keeps rer 0.2.108. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.14

**Resolved incidents can be corrected or reopened from their update composer.** Publish a correction while keeping the status Resolved, or choose Investigating to reopen. The operator timeline, public page and incident permalink identify a correction and link to its earlier publication; the original wording stays unchanged. After publication, the next draft starts as an ordinary update.

- **The audit log shows readable people, actions and subjects.** Rows and filters name operators and actions, and subjects use incident titles, component names and rule names where available. Removed items and erased operators have plain labels.
- **Removed subscribers have an anonymous label.** The subscriber directory, notification deliveries and subscription email history no longer display their internal identifiers as destinations.
- **Notification settings explain the provider in use.** A local Lamp reports email as off; a configured hosted sender shows its actual primary provider. Email and SMS settings link to the deployment setup steps and name the private inputs they need.
- **Chat and social connections have setup guides.** Chat links and Social accounts link to on-site instructions for Slack, Teams, X, Bluesky and Mastodon, including provider apps, permissions and credentials.
- **Resolved incidents show report reminders when a report is owed.** The incident panel follows the same seven-day wait and publication or waiver rules as Reports; other resolved incidents offer an optional report.

Upgrading from 1.11.13: back up data and your source changes first, update the checkout to `v1.11.14`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout keeps rer 0.2.108. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.13

**Lamp preview copies now identify themselves more clearly.** Overview, page review and Settings label the preview copy and its last preview publication, so an owner can distinguish it from the live customer address. The preview banner directs the owner back to RunEditRun to publish the version.

- **Settings say when a change was saved to the preview.** A successful save reads "Saved · preview"; a failed update reads "Changes kept · preview not updated". Preview screens also leave out the address-change and custom-domain shortcuts.

Upgrading from 1.11.12: back up data and your source changes first, update the checkout to `v1.11.13`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout keeps rer 0.2.108. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.12

**On a Lamp running on your own computer you can now try subscriber notifications honestly.** A local Lamp sends no email, and it now says so wherever a subscriber is added or subscribes: the public subscribe form and its result page, the incident follow page, the Add subscriber form and the operator invitation message each say that no email was sent on this computer. The local owner can then confirm a pending subscriber from Subscribers → Delivery log (a "Confirm locally" button on the pending confirmation row), which uses the ordinary signed confirmation and keeps the usual three-day expiry, so a confirmed subscriber receives notifications from then on in the local record. The button exists only on a local Lamp and only for the owner: it is absent on a deployed Lamp and on the demo.

- **The Delivery log reads "Not sent locally" for a row whose email was held back.** A subscription-mail row whose outcome is suppressed (an old row held back instead of sent) used to read "Accepted by <provider>", which implied an email went out; it now reads "Not sent locally". On a local Lamp an email notification row held back the same way reads that too, with its time column headed "Recorded". This is an operator screen only.
- **A deployed Lamp sends and shows the same as before to subscribers.** The subscribe form, the confirmation and subscription emails, their wording and their times, and the pre-launch and pause behaviour are unchanged.

Not covered yet: a local Lamp still cannot send a real email. Confirming a subscriber locally only records the confirmation; to see a real confirmation email you still deploy with a mail provider.

Upgrading from 1.11.11: back up data and your source changes first, update the checkout to `v1.11.12`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout keeps rer 0.2.108. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.11

**You can now serve the public status page on a hostname whose DNS zone is in another Cloudflare account.** Set `LAMP_PAGE_HOST_ROUTE_ZONE` and `LAMP_PAGE_HOST_TARGET` together in your private deployment inputs and `rer deploy` attaches the page host as a Worker route on a Cloudflare for SaaS provider zone in your own account, instead of a custom domain, which Cloudflare refuses for a zone you do not own. The steps (fallback origin, custom hostname, the DNS-only CNAME, CAA and the two settings) are in `docs/domains.md` under "A page host whose DNS is in another Cloudflare account or elsewhere". Without the two settings, the default rendering and behaviour of the page host are unchanged.

- **The deploy finishes while the page host still points elsewhere.** In this mode, a page host whose DNS does not yet reach the target is reported (`Page host <host> does not point at <target> yet: skipped.`) and the deploy completes; once the page host's CNAME reaches the target, the usual check that the page answers runs. A DNS lookup that keeps failing still fails the deploy.
- **Every deploy now keeps the stored page hostname equal to `LAMP_PAGE_HOST`.** The public API's page hostname and the theme's origin therefore follow the name in the route, with or without the new settings. No other page setting changes.
- **Overview shows readable dates.** When the page was published and last checked now read in your page's time zone in the same format as other operator records. The Maintenance form shows its end-after-start hint only once both times are filled in, and subscriber reporting says "1 subscriber" for one.
- **Publishing an incident update explains itself.** Beside a disabled publish button, the incident composer now says what is missing. A later update starts with the previous audience as editable text, the Brief and Impact refresh as soon as you publish, and a resolved incident keeps its timeline and actions.
- **Another tool shows a ready-to-send first alert.** After you connect it with a bearer token (or make a new one), Lamp shows a copyable first request with your real address, token and saved payload mappings. The token is shown only once; the guide says how to make a replacement.
- **The launch and deploy guides agree.** They start with the one-line install, add the one-time PATH line for `~/.local/bin`, and tell you to stop the development server before a dry run.
- **The pinned `rer` is 0.2.108.** `pnpm install --frozen-lockfile` installs it.

Not covered yet: a Managed deploy does not yet keep the stored page hostname in step with `LAMP_PAGE_HOST`, and the `rer setup` form does not list the two new settings; put them in your private environment file.

Upgrading from 1.11.10: back up data and your source changes first, update the checkout to `v1.11.11`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout now keeps rer 0.2.108 (the 1.11.10 text said 0.2.107). Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.10

**A Managed Lamp's public pages and previews now rebuild reliably after a change.** The stored public page now records which release built it. When the running release or the page renderer is not the one that built the stored page, or when updates to the page are still waiting, the page is rebuilt on its own, so a change shows up on a preview that already holds a page without anyone bumping a version by hand. A rebuild that fails never takes the installation's health check down; its work simply waits for the next try. A database that was reset still moves the page forward. What the page shows, its privacy and the Pre-launch behaviour are unchanged.

- **The pinned `rer` is 0.2.107.** `pnpm install --frozen-lockfile` installs it.

Upgrading from 1.11.9: back up data and your source changes first, update the checkout to `v1.11.10`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout now keeps rer 0.2.107 (the 1.11.9 text said 0.2.106). Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.9

**`rer deploy --dry-run` now finishes cleanly and tells you what a real deploy still needs.** A dry run no longer fails after your setup step has been checked. It prints its completion line only after it has finished planning, and it lists what a real deploy still needs from you, including the owner name.

- **Deploys cope with a partial answer from Cloudflare.** When Cloudflare returns only part of its deployments list while the deploy retires the setup token, the deploy no longer fails, and a secret change is settled the same way. A pending secret change is also settled before the deploy's own setup step runs.
- **`rer signin` prints your custom domain's link.** On an installation with its own domain, the sign-in link it prints now uses that domain.
- **On your own computer, setup and sign-in say more.** The first-run page notes that a local account needs no email verification, and the front page of a local installation points to choosing a local persona on the sign-in page or running `rer dev --as owner`.
- **The Run and Roadmap pages on Lamp's site changed.** The Run page now sets out three ways to run Lamp: on your own computer, Assisted or Managed. The Contract page is now called Roadmap, shows only product wording (file paths are no longer displayed in the clauses) and marks what is still to build.
- **The pinned `rer` is 0.2.106**, which carries these deploy and sign-in fixes.

Upgrading from 1.11.8: back up data and your source changes first, update the checkout to `v1.11.9`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout now keeps rer 0.2.106 (the 1.11.8 text said 0.2.98); `pnpm install --frozen-lockfile` installs it. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.8

**More reliable builds for a new Managed Lamp.** A Managed Lamp installation created from this version builds its preview and updates more reliably. If the build record is briefly unavailable, the build now retries once instead of failing the first time.

- **Your app host also stays out of search while Pre-launch is on.** With the Pre-launch setting on, your app host's front page and its docs (including Moving in and the accessibility report) now also ask search engines not to index them or follow their links, and the app host's `/robots.txt` reads `Disallow: /`, as your page host already did. Turning Pre-launch off brings back the normal answers on the next request, with no redeploy.
- **Subscription link pages no longer offer a Subscribe link before launch.** While Pre-launch is on, the confirm, manage, unsubscribe, teams-confirm and goodbye pages no longer show a Subscribe link in the page header, and they also ask search engines to stay away. Subscribers who already confirmed keep their confirm, manage and unsubscribe links.
- **`rer deploy` copes with a page host that is not ready yet, and with one that is detached.** The deploy's last check now retries for about a minute when the page host's DNS is not ready yet. When the page host is detached and not in DNS at all, the deploy prints `Page host detached: skipped.` and completes. A page host that answers but does not serve the page still fails the deploy.

Upgrading from 1.11.7: back up data and your source changes first, update the checkout to `v1.11.8`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout keeps rer 0.2.98. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.7

**Setup no longer reports success when database migrations did not apply.** Setting up a new Lamp now reads the applied migrations back from the database. If any did not apply, setup stops with a clear error that names the missing migrations and says how many of the total are applied, instead of reporting that migrations and page settings are initialized. Nothing further is written; run setup again to finish applying them.

- **Move in shows how the old page's rows become Lamp's components and groups.** When you move in from Sorry, the dry run and the receipt now state how the source rows arrive, for example `16 source component rows -> 14 components + 2 groups`: Sorry shows a parent row once, as its children's group, so Lamp does the same. They name the rows that became groups and explain why the effect total is lower than the number of source rows. Move in no longer warns that a row is unmapped when Lamp deliberately shows it as a group; a row that genuinely is not carried over still warns.

Upgrading from 1.11.6: back up data and your source changes first, update the checkout to `v1.11.7`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout keeps rer 0.2.98. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.6

**More reliable builds for a new Managed Lamp.** A Managed Lamp installation created from this version builds its preview and updates more reliably. If the build record is briefly unavailable, the build now retries once instead of failing the first time.

- **Keep an unannounced page private with a pre-launch setting.** Owners can hide every subscribe form, refuse subscriptions and ask search engines to stay away until launch. An owner or admin turns it on in Settings → Notifications → Pre-launch (or with `PATCH /api/app/prelaunch` and `{"enabled": true}`) and turns it off the same way; the forms, subscriptions and indexing return on the next request, with no redeploy. While it is on, the public page, its history and incident pages show no subscribe or follow form, every subscription request (including the Slack return) is refused with a plain 503 before anything is saved or sent, and every answer from the page host asks search engines not to index it, with `/robots.txt` reading `Disallow: /`. Operators keep the whole app, and subscribers who already confirmed keep their confirm, manage and unsubscribe links. The setting is off by default, so a page that is already public does not change, and it needs no migration. It is not part of a page export: after restoring one into a new installation, set it again if the page is not yet live.

Upgrading from 1.11.5: back up data and your source changes first, update the checkout to `v1.11.6`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout keeps rer 0.2.98. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.5

**More reliable builds for a new Managed Lamp.** A Managed Lamp installation created from this version builds its preview and updates more reliably. If the build record is briefly unavailable, the build now retries once instead of failing the first time.

- **Imports finish without waiting for the public page to rebuild.** Applying or undoing an import can return its saved result while Lamp refreshes the public page in the background. If that refresh fails, Lamp keeps it pending for a scheduled retry. Repeating an unchanged Business dry run also reuses its saved review.

Upgrading from 1.11.4: back up data and your source changes first, update the checkout to `v1.11.5`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. This version adds no migrations. The checkout keeps rer 0.2.98. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.4

**Your published status page stays available.** Whether you run your own Lamp or use a Managed one, a published public page now answers successfully (HTTP 200) before you finish claiming the installation and when the primary data source is briefly unavailable. It refreshes itself about every five minutes while the scheduler is running. When Lamp can only serve a retained copy, the page says so and shows how old it is, keeping its actual generation time instead of answering as an error while saying Operational. A page that has never been published still reports that it is unavailable.

Also in this version:

- **Follow your providers in Settings → Dependencies.** Choose a supported vendor or a public Statuspage, RSS, Atom or configured JSON source. Vendor reports appear separately by default. You can include them in overall status or have an outage prepare a private incident from a saved template for an operator to review and publish. Vendor recovery never resolves your incident. Reads are at least two minutes apart; repeated failures keep the last observation and mark it unavailable. Team alerts about vendor changes are not available yet.
- **Find all your imports together.** Your imports shows moves from every supported provider and Business approvals regardless of the provider currently selected. Sorry parent components become groups, with incident and subscriber references mapped to their descendants; imported counts describe the records Lamp actually creates.
- **Clearer audit history.** New component-state entries show the component name and when Lamp made the change, while imported history keeps its source timestamps. Import approvals also appear in the audit log.
- **Publish updates across many components.** Selecting recipients no longer exceeds the database query limit when an update affects many components, while keeping each recipient once in that publication.
- **Link a self-hosted Lamp to Business.** Setup and deployment retain Business's trust settings so Business can verify the active native owner at your configured address. With Business imports enabled, Business can also capture a public Sorry page without a provider key; review and approval still come before import. Owner verification does not establish which source revision is deployed.
- **Readable recovery checks.** Monitor details no longer expose internal deduplication keys.

Upgrading from 1.11.3: back up data and your source changes first, update the checkout to `v1.11.4`, run `pnpm install --frozen-lockfile` and `rer deploy` with the same environment and input file. The deploy applies two migrations for import audit history and vendor followers. The checkout keeps rer 0.2.98. Earlier installations also follow the retained upgrade notes below, including keeping `INSTALLATION_KEY` with their private secrets.

## 1.11.3

Lamp 1.11.3 seals the signing keys your Lamp uses with a linked Run Edit Run Auth installation for single sign-on, and the Calm headline, Uptime-history-led and Regions map layouts now say how their uptime figures are calculated. If you run your own Lamp, read the first part before you update: Lamp now needs one more secret, which `rer` creates for you.

### If you run your own Lamp

- **Sign-in signing keys are sealed at rest.** When your Lamp is linked to a Run Edit Run Auth installation for single sign-on, it keeps the private signing keys of that link in its database. Lamp now keeps them encrypted under a new secret, `INSTALLATION_KEY`, so a copy of the database or a backup alone cannot use them. A key stored by an earlier Lamp is sealed the first time it is used after the update and keeps the same public key, so an Auth installation you already linked keeps trusting your Lamp.
- **The new secret is created for you.** `rer` generates `INSTALLATION_KEY` once and `rer deploy` keeps it with your deployment's other private secrets. A deploy sends the key only to a Worker that has none, never replaces a key the Worker already holds, and stops before uploading anything when the key is missing or malformed. If you deploy Lamp without `rer deploy`, bind a generated 64-character lowercase hex `INSTALLATION_KEY` as a Worker secret before the updated Worker starts, and keep it.
- **Without the key, linking and sign-in stop.** A Lamp running without `INSTALLATION_KEY` cannot be linked to an Auth installation, and once one is linked, sign-in answers with an error too; nothing is rewritten.
- **Keep the key with your private secrets.** Backups carry the sealed keys but never the key, so restoring into a new installation needs the same `INSTALLATION_KEY`. Never replace the key by hand: a different key cannot open keys sealed under the old one. Lamp 1.11.2 and earlier cannot open sealed keys, so once you update, stay on 1.11.3 or later.
- **Changing the key.** `rer deploy --rotate-secret INSTALLATION_KEY` moves to a new key and re-seals every stored key under it. On an installation deployed with a custom `LAMP_RESOURCE_PREFIX`, that command is refused up front (exit code 4) and changes nothing: the key, its private copy and the Worker stay as they are, and later deploys run as before. Changing the key is not available on such an installation in this release.

### On your status page

- **The uptime method beside the figures on every built-in layout.** The Calm headline and Regions map layouts now have a **How these figures are calculated** note beside their component figures, as the default layout already did, and the note on Uptime-history-led now covers every state. Each note names the window the figures cover, 90 days unless you chose fewer, and how many downtime minutes a minute in each of the five component states counts as. By default Degraded performance counts as half a minute, Partially unavailable and Major outage as a whole minute, and Operational and Under maintenance as none.

Upgrading from 1.11.2: back up first, update the checkout to `v1.11.3`, run `pnpm install --frozen-lockfile` (the checkout now pins rer 0.2.98) and `rer deploy` with the same environment and input file. The deploy creates `INSTALLATION_KEY` if your deployment has none and applies one database migration, which adds two columns for the sealed keys and leaves your data as it is. An installation on 1.11.1 or earlier also follows the notes below: their migrations and steps still apply.

## 1.11.2

**Sign-in keeps working after setup on a Lamp installed through your Business.** When Run Edit Run installs Lamp for your Business, you claim the new installation once as its owner, and Run Edit Run then retires the installation's one-time setup token. In 1.11.1 and earlier, from that moment the sign-in page and every sign-in step answered with an error, so you could not sign in to your own Lamp. Lamp 1.11.2 keeps sign-in working after setup finishes, the same as on any other installation:

- While setup is still running, the one-time owner claim is checked exactly as before: its signature, that it is meant for this installation, the address it is sent from, and that it is used only once.
- After setup finishes, the owner claim answers that it is no longer available and changes nothing.

Who was affected: owners of a Lamp that Run Edit Run installed for their Business. Installations you deploy yourself behave as before. Nothing was lost: the refused sign-ins changed nothing.

Upgrading from 1.11.1: back up first, update the checkout to `v1.11.2`, run `pnpm install --frozen-lockfile` (rer 0.2.76, unchanged) and `rer deploy` with the same environment and input file. There is no migration and no configuration change. An installation on 1.10.0 also follows the 1.11.1 notes below: their migrations and steps still apply.

## 1.11.1

Lamp 1.11.1 is the first tagged release since 1.10.0. Version 1.11.0 was recorded but never tagged, so this release also carries everything listed under 1.11.0 below. Moving in from Sorry leads it: a saved public Sorry page now goes into Move in as one folder, a new command checks a saved page in a throwaway test installation and signs a receipt, and Lamp records its Sorry importer as verified. Incidents gain a communication owner and a list of what is owed, maintenance windows choose their own automation, people have more ways to follow your page, and the page itself can take your layout and look.

### Moving in from Sorry

- **Select the whole folder.** The keyless capture of a public Sorry page, `pnpm sorry:capture --public-url https://status.example.com --out /path/to/capture`, now writes its record of the requests it made beside the folder, as `/path/to/capture.metadata.json`, instead of inside it. In Settings → Move in you can select every `.json` file in the folder at once.
- **Check a capture and sign a receipt.** After `pnpm build`, `pnpm sorry:receipt --capture /path/to/capture --key-file /private/test-key.pem --out /path/to/receipt` moves the capture into an empty, throwaway test installation, runs the dry run and the import, reconciles every imported record and its source against the capture, and signs a receipt with your own Ed25519 test key. It sends no mail. A receipt is for testing only: keep its public key in a test trust store, never a production one.
- **Sorry is recorded as verified.** `importers.json` lists Lamp's Sorry importer as verified, backed by a reviewed receipt in `docs/receipts/` for one real public Sorry page: its 2 groups, 16 components, 28 incidents and 2 maintenance windows were imported and reconciled record for record. A public page carries no subscribers, so the receipt covers none. The source lock now includes the receipt files, so the source check notices a changed receipt.
- **Moving the same page again catches up.** A later Move in of a page you already imported is planned against that import: unchanged records stay, changed ones are updated or listed as conflicts, and nothing is imported twice, including records an undo kept because you changed them in Lamp.
- **Only the owner sends invitations to imported subscribers.** Other signed-in operators are refused.

### Publishing incidents and maintenance

- **A new incident on one screen.** **New incident** asks what is happening, who is affected and when the next update is due, beside a preview of the page and the email, and **Publish** creates the incident with its first update. The **+** beside Publish holds the rest: the starting status, what still works, details, an earlier opening time, relationships, which subscriber channels to notify, scheduling and backdating, templates and private drafts. Under the timeline, one list holds the brief, reach, internal notes, impact, the post-incident report, the communication owner and the incident's subscribers.
- **A communication owner for each incident.** An unresolved incident starts with the operator who opened it as its communication owner. Another operator can take it over, or it can be reassigned, and each change is in the audit log. The owner gets the due and overdue emails. An incident whose owner is no longer active shows as Unowned on Overview and reminds every active operator, and ten minutes after a missed update time one escalation reaches every active operator.
- **Follow-ups.** Overview lists what is owed, each with its owner, due time and any failure: next updates, scheduled publications, maintenance work, owed reports, imported invitations near their expiry and notifications awaiting a retry. A failed item can be dismissed with a reason, which is audited, and a later failure shows again; **Retry notification dispatch** queues another attempt for an unfinished send.
- **Owed reports remind.** When a major incident owes a post-incident report, its communication owner is emailed on the due day and once a week after that, until the report is published or waived with a reason. Past incidents brought in by a move stay silent.
- **A prepared next update.** Ten minutes before a promised update, if the incident has no draft, Lamp prepares one private "Still working on it" draft from the incident's brief, without an AI model: it repeats the last published impact and cites newer evidence, or says that nothing has changed. It never publishes, never replaces your draft and never moves the promised time.
- **Maintenance on your terms.** Each window has **Auto-start maintenance** and **Auto-complete maintenance** switches, both on unless you change them, and Settings → Notifications sets the defaults for new windows. With auto-start off, a window stays Scheduled at its start and sends operators one start-due email. With auto-complete off, it stays In progress past its end, shows **Running longer than planned** and sends one overrun email fifteen minutes after the planned end. New windows ask who is affected and what the customer impact is. The page footer links a maintenance calendar, `/maintenance.ics`, whose events keep their identity when rescheduled and are marked when canceled.
- **Alert rules, with a flap guard and undo.** In Settings → Connected tools → Alert rules, choose what each alert source may do to each component: keep its alerts as private drafts, set the component's state without a subscriber update, or set it and publish with a saved incident template you wrote, its recovery wording and its channels. Alert text never becomes public wording. A new rule waits two minutes before acting and holds a recovery for five minutes, so a brief flap changes nothing public, and **Undo** releases an automatic change while keeping the history.
- **More alert tools.** Settings → Connected tools connects one tool at a time and lists what each tool sent and whether it was accepted or refused. Uptime pairs by picking its monitors. Jira Service Management and Opsgenie alerts open private drafts on mapped components and add responder actions to the brief; with their credentials saved, each publication goes back to the linked alert as a note, and Resolved can close the alert if you choose. New Relic workflows can map entity names to components.
- **Incidents from Slack or Teams.** A linked operator can open a private draft, stage component states, preview the update and publish it from Slack commands or the Teams bot. Each operator links their own chat identity with a one-time code that expires after ten minutes. These commands have been tried with recorded requests and locally signed examples only, not yet with a live Slack workspace or Teams tenant.
- **Updates on your social accounts.** Selected incident updates and maintenance notices can post to the page's own X, Bluesky and Mastodon accounts, each later update as a reply. An update posts only when chosen, or by default if you set that; failures are retried and logged without delaying the page or email, and imports post nothing. X needs your own developer application and API tier. Posting has been checked with recorded network responses, not live accounts.

### Subscribers and notification delivery

- **Follow one incident.** Every incident page offers **Get updates on this incident** by email or webhook, confirmed by email and working without JavaScript. A follow ends once the resolution is delivered or, if the follower chose the post-incident report, when it is published or 30 days after resolution, whichever is first; Lamp then removes the address within 24 hours. Settings → Notifications sets whether the report is included by default.
- **Slack and Teams subscriptions.** Visitors can choose **Get updates in Slack**, authorize in Slack and pick a channel and components, or subscribe a Microsoft Teams channel through a Teams Workflows address, confirmed from a card delivered to that channel.
- **Choose what to receive.** A subscription chooses among incidents, maintenance and component status changes, and can take only incidents reaching Partially unavailable or worse. A component status change made by an operator, an incident or maintenance reaches the subscriptions that follow that component and chose such changes; webhooks get them by default.
- **Import and export subscribers.** **Subscribers → Import and export** dry-runs a CSV of up to 8 MiB and 5,000 rows, writing and sending nothing, then creates pending subscriptions; the owner sends their confirmation invitations explicitly, never twice. The export carries each subscription's channel, state, components and confirmation time. **Add subscriber** sends one confirmation and records who added it.
- **Statuspage-format webhooks.** A webhook endpoint receives Lamp's format by default or Statuspage's, with the same signatures and delivery rules. The recipient can switch from their emailed management link, and a CSV row can set it.
- **Stated limits.** Lamp holds up to 25,000 subscriptions, including at most 2,500 webhook endpoints and 1,000 Slack and Teams subscriptions together. A dry run that would pass a limit names the excess, and the import writes nothing until the file fits.
- **More mail providers, and a second one.** Ordinary hosted installations can send through Mailgun, Amazon SES or Postmark as well as Resend and SendGrid. A second provider can be configured and then turned on in Settings → Notifications: it takes over with the same message after five minutes of retryable rejections from the first, and never after an uncertain send.
- **Operator alerts in team channels.** A Slack or Teams operator channel can also receive operator alerts, off until you turn it on for that channel.
- **Fewer repeat emails.** Subscribing again with an address that is already subscribed sends at most one email about it a day.

### The public page, feed and history

- **Three built-in layouts.** Settings → Look can publish Calm headline, Uptime-history-led or Regions map instead of the default page, which stays as it was. Components take an optional region; Regions map needs public components in at least two regions.
- **Your own look.** Settings → Look also sets your colors (a pair below WCAG AA contrast is refused and named), the page font (bundled, a system font or your uploaded WOFF2), a header image, header and footer links, whether groups start collapsed, uptime bars per component and how many days of history show.
- **Public performance charts.** A page can show up to ten public metrics, such as response time, as charts on its components, fed by Uptime's response times, by Datadog, New Relic, Pingdom or a Prometheus-compatible endpoint through a read-only key, or by pushed points. Charts are plain SVG that read without script, and only aggregates are kept.
- **Embeds and badges.** Settings → Embeds and feeds keeps the embed style you choose, and status badges show the page's amber for Partially unavailable.
- **History back to the start.** Monthly history links back to the oldest retained or imported record, and each entry shows when the incident opened and when it resolved.
- **Setup from your current page.** When first-run setup finds a status page you run on Statuspage, Instatus or Better Stack, it takes that page's own components and groups from its public feeds and can bring its past incidents in as resolved history, notifying no one.
- **An accessibility report.** An Accessibility Conformance Report (VPAT) for this release is published with Lamp's documentation and linked from the page footer. It describes the surfaces that were measured and claims nothing for the rest.

### Your team

- **Roles.** Every operator has a role: Owner, Admin, Communicator, Responder or Viewer. Owners and Admins manage settings and the team; Communicators publish, resolve, schedule maintenance and manage subscribers; Responders draft, write internal notes and attach components without publishing; Viewers only read. Owners and Admins invite operators with a role and change roles in Settings. The setup operator is an Owner, the last Owner cannot be demoted or removed, refused actions are audited, and only Owners and Admins can read the audit log.
- **Google and Okta sign-in from Settings.** The owner sets up Google or Okta in Settings → Team → Sign-in, with no file to edit and no redeploy, and tests it there. Invited people can then sign in with it, and email sign-in stays available. The client secret is sealed, never shown again and left out of backups, so paste it again after a restore. Microsoft Entra is still set up through the deploy file.

### Reliability

- **Webhooks to private networks are refused in more forms:** private IPv6 ranges, NAT64, 6to4, IPv4-compatible and SIIT addresses, and hostnames ending in a dot.
- **Backups keep working.** A backup from an earlier Lamp still restores after the update. Keys for metric feeds, responder notes and sign-in providers stay sealed and are left out of backups; a restored installation asks you to connect them again.
- **Settings save as you go.** Changes save and publish automatically, leaving or signing out waits for saves in progress, and leaving unsaved work asks first.
- **Private stays private.** Deleting an internal component keeps its past incident and maintenance attachments private.
- **Traffic spike alerts.** Lamp counts public page, feed and widget reads per minute, keeping no addresses, cookies or other visitor data, and alerts operators when reads jump to a multiple of their usual level (three times by default, set in Settings → Notifications) while no incident is open.

### Updating from 1.10.0

Back up first, as the update guide describes: for a hosted installation run `node scripts/export.mjs --remote` (or `rer export --target remote --output DIR`), and download your page data from Settings → Export and restore. Update the checkout to `v1.11.1`, then run `rer install` and `rer deploy` with the same environment and input file. Lamp still pins rer 0.2.76 with no local patch. Migrations 0043 through 0075 (32 in all; there is no 0051) apply in order on deploy; `release-history/1.11.0.json` and `RELEASE.json` give each one's steps, and neither release is marked breaking. New choices start where Lamp was: maintenance auto-start and auto-complete on, Lamp's webhook format, and secondary mail, operator alerts in team channels, social posting and text messages off. Existing operators keep their Owner or Admin access, and existing incidents take the operator who opened them as their communication owner.

### Not finished yet

Text-message subscriptions through Twilio are built but stay off unless the installation configures Twilio; they have not been checked against a Twilio account and are not yet a supported feature. Statuspage-format webhooks cannot be chosen on the public subscribe form yet. Maintenance wording beyond who is affected and the impact, and updates during a window, are not built. Alert rules act only with an owner's or admin's approval; actions by AI agents are not available. The token-authenticated management API is only partly built. Enforced single sign-on and SCIM are not built. A dark custom palette has not yet been checked against every status card, turning the custom palette off discards the colors you chose, and owner stylesheets and custom header and footer markup are not built. CONTRACT.md was reorganized on 28 October: a guarantee now reads done only when every acceptance point has recorded proof through the product's doors, so many read partial without any change in how Lamp behaves.

## 1.11.0 (recorded, not tagged; shipped in 1.11.1)

**Slack and Teams incident desk.** Signed chat actions can open a private draft, stage component states, use the common preview and explicitly publish as a linked operator. One-time identity linking expires after ten minutes. Settings → Slack and Teams exposes code creation and link removal. Native archives retain durable links and exclude pending codes, previews and request receipts; no transfer expiry wait is needed. Live workspace installation has not been checked.

Maintenance reschedule notices now bind their retained recipient IDs before the channel filter, preserving the original recipient set across a changed window.

**Statuspage-format webhooks (SUB-018, partial).** Webhook subscriptions choose Lamp (the default) or Statuspage through the operator doors and recipient management link. One shared mapper supplies public API and webhook statuses, stable IDs, incident history and maintenance notice fields. Both formats retain the same exact-body signature scheme; update text remains plain and unchanged. Standalone component-change notifications, imported webhook subscriptions and MAINT-009's future in-window updates remain with their carriers. The current public subscribe form is email-only; new webhook endpoints choose their format through the operator and CSV doors, and recipients can change it through their management link. SUB-018 stays partial pending the public-door ruling.

**Subscriber import and export (SUB-017).** Operators can dry-run a bounded CSV without writing or sending mail, create pending email and webhook subscriptions, and export subscription state, component selection and recorded consent. An owner explicitly sends each imported confirmation invitation at most once. Add subscriber sends one confirmation and records the adding operator privately in the directory and audit log. SMS, additional languages and per-channel limit enforcement remain with SUB-013, I18N-001 and SUB-020.

Report follow-up preserves MOVE-002 silence across upgrade: retroactive-only imported incidents do not enqueue automatic report reminders. Their owed report remains visible, and a live published update enables the ordinary reminder carrier.

**Follow-ups (AUTO-003, partial).** Overview brings the existing incident, publication, maintenance, report, invitation and notification obligations into one private list with owners, due times, stop conditions and failures. Reasoned dismissals are audited and apply only to the current occurrence, so later failures return. Operators can explicitly retry an unfinished notification dispatch through the queue; a rejected handoff remains a visible failure. Vendor-feed, secondary-origin and SMS-cap entries remain with their unbuilt carriers.

Status badges now use the public page’s amber for Partially unavailable, retaining their labels, 2KB SVG limit and generation caching. Existing public-door journeys cover all states and database-free reads (PAGE-018).

**Maintenance automation per window (MAINT-009, partial).** A window can turn auto-start or auto-complete off; both default on and existing windows retain their behavior. An opted-out start stays Scheduled and sends one operator start-due email until an operator starts it. An opted-out completion stays In progress, keeps its original end and overrun label, raises one overrun alert after fifteen minutes, and sends no Completed notice until an operator completes it. Date-only rescheduling preserves off switches. This slice adds no changed entry for MAINT-001, MAINT-002, MAINT-004 or MAINT-005: their existing-window behavior is unchanged. The remaining MAINT-009 wording, in-window updates, Verifying, import mapping, public API and automation doors, page-wide defaults and operator push remain unbuilt.

**Accessibility reporting (PAGE-020, partial).** This release includes a VPAT® 2.5 Rev 508 report at `/docs/accessibility/vpat` on the app host. The release validator requires its version and Section 508/WCAG conformance tables. The report distinguishes measured browser journeys from unmeasured criteria and surfaces; private pages remain with AUD-002. The public-footer link awaits the owner UI pass.

**The next-update promise (AGENT-002).** Within the update-due lead, Lamp prepares one private “Still working on it” draft when no saved draft exists. Preparation uses the existing brief without a model: it restates the latest published impact and cites newer accepted evidence, or says that nothing has changed. A private composer panel keeps the complete cited evidence. The owner’s due email links to that draft; unowned incidents retain the all-operator reminder rule. Preparation never publishes, replaces an operator draft, changes the promised time or queues subscriber notices. An unpublished draft leaves the commitment overdue.

**Report follow-up (AUTO-004, partial).** Owed reports remind the communication owner by email on the due day and once each following week; an unowned report reminds every active operator. Publishing a report or waiving it with a reason stops reminders. Waivers are recorded atomically in the audit log, remove the report from the owing list and still allow a report to be written later. Operator-chat reminders remain with NOTIFY-016.

**Named incident communication (INCIDENT-011, partial).** An unresolved incident starts with its opener as communication owner. Operators can take over or reassign it to another active operator, with an atomic audit entry. Due and overdue emails go to that owner; an unowned incident is flagged on Overview and reminds every active operator. Ten minutes after the original commitment, one escalation reaches every active operator (all have publish rights until TEAM-004). Ownership is private and cannot be changed on a resolved incident. Push, operator chat and Oncall responder delivery remain with MOBILE-002, NOTIFY-016 and INTAKE-012.

**Built-in page layouts.** Settings → Page can publish one of three layouts without AI, each laid out after the owner's L9 studies: Calm headline (one sentence, then components and history in hairline columns), Uptime-history-led (the overall uptime over one 90-day heatmap with incident callouts) and Regions map (a dotted world with a labelled pin per region, region filters and a components table). Default keeps the existing page and its stylesheet and script byte for byte; a layout publishes its own. Components take an optional region in the component editor. Regions map needs public components in at least two regions; until then the public page shows Calm headline and Settings says why.

**Maintenance calendar and defaults.** The public footer links to the retained `/maintenance.ics` calendar and the Accessibility (VPAT) report. Calendar events retain their UID through rescheduling, raise SEQUENCE and mark cancellations. Settings → Writing has Maintenance automation defaults, initially both on; new windows inherit them and existing windows keep their choices. Maintenance wording and in-window updates remain partial under MAINT-009.

Migrations: `0043_page_templates.sql` adds the saved page layout (`page_settings.template`, `default` for every existing page) and an optional `components.region`; `0044_widget_appearance.sql` adds the saved embed tag choices (`page_settings.widget_appearance`, the original embed defaults for every existing page). `0045_incident_communication_owner.sql` adds private communication-owner assignments and extends the reminder kinds with escalation while preserving every existing reminder. Existing incidents default to their opener. `0046_report_followups.sql` adds private report waiver and weekly reminder records. `0047_agent_promise_drafts.sql` adds sidecar-only private draft attribution and retained per-commitment preparation receipts; every existing draft stays unchanged. `0048_maintenance_automation.sql` adds the window-owned automation sidecar; absent rows preserve both original on defaults. `0049_follow_up_dismissals.sql` adds private reasoned Follow-ups dismissals by exact obligation occurrence. `0050_detached_component_visibility.sql` keeps the retained incident and maintenance attachments of a deleted internal component private. `0052_chat_desk_links.sql` adds private chat links, expiring link and preview authority, and replay receipts without changing existing data. `0053_subscriber_intake.sql` adds native subscriber attribution and invitation receipts. `0054_subscriber_webhook_formats.sql` adds the checked webhook format with Lamp as the existing default. `0055_maintenance_automation_defaults.sql` adds page-level automation defaults, initially both on, without changing existing windows.

## 1.10.0

**Your status page, from your website.** First run asks for your website, reads it once and fills in the page name, tagline, mark, accent colour and first components from it, with the time zone from your browser; you check it on one card and open Lamp. A site Lamp cannot read leaves plain defaults. Settings → Page can read the site again, and logo upload now takes SVG (stored as a PNG). The website reader (`src/core/platform/site-reader/`) is self-contained for other seeds to adopt.

**Setup that runs itself.** The eight-step checklist is gone. Lamp checks its own public page and subscribe form after every publish and every minute, and a hosted sender when it changes; Overview shows one line, amber only when a check fails. Review page opens Your page (`/app/page`); Settings opens on your page's address, mark and look, with the rest behind tabs. The page after subscribing, and the confirm, manage and unsubscribe pages, are one branded card. Old setup-checklist rows stay in `setup_readiness` and are no longer read.

**PagerDuty incident communication (INTAKE-009, done).** Alerts → Connect PagerDuty accepts signed v3 trigger, acknowledgment, escalation and resolution events with exact service-to-component mapping. Triggers create private drafts; acknowledgment and escalation timestamps enter the brief and the cited report timeline. An optional REST API key sends each publication's text and permalink back as one note request per linked PagerDuty incident. Failures stay visible in source receipts without blocking publication. The key and note author are sealed, never shown and never in a backup: Lamp's hosted archive and a local backup (`rer export`) both leave them out, and a restored source asks you to reconnect. Migration 0042 adds the responder columns and note records. Signed-event and fake REST-edge journeys pass; no live PagerDuty account acceptance is claimed.

**Links in update text (UPDATE-013, done).** A bare `https://` URL in any update field becomes a link; nothing else is interpreted, and `http:`, `javascript:`, `data:` and markup stay literal text. The page, history, permalinks and feeds show a link whose text is the URL itself. Notification email links it directly in the HTML part and carries the bare URL in the text part, with click, open and analytics tracking off. Operator Slack posts carry `<url>`, never `<url|text>`, and Teams cards link the URL. Webhook subscribers have two doors (SUB-009): an endpoint that is a Slack incoming-webhook URL receives Slack's message form, signed the same way, with each URL as `<url>` and every field reassembled unchanged; every other endpoint receives Lamp's format with every update field byte for byte. UPDATE-001, UPDATE-002 and SUB-009 are recorded as changed. The evidence is native Workers, a controlled webhook receiver and recorded provider edges; no live Slack, Teams or mail-provider acceptance is claimed. SMS (SUB-013, NOTIFY-014), Statuspage-format webhooks (SUB-018) and Slack-app and Teams subscriptions (SUB-014, SUB-015) carry the same rule in their own text for when they are built.

**Older backups restore, also into Run Edit Run Managed.** A local backup from any earlier Lamp restores with `rer import`, including one made before Lamp 1.8.0: the restore adds the audit entry migration 0033 writes for each earlier component state change, exactly as updating that installation in place would. `rer import` also restores a local backup into a database Run Edit Run Managed installed: rer places it by Platform's migration ledger, which it never writes (each `core-` file by its hash, and the page initializer `setup-initial-page.sql`, which Lamp declares as data only), and the archive's page settings replace the row the initializer wrote. Every other table must be empty.

**Hosted backups with `rer export`.** `rer export --target remote --output DIR` backs up the hosted installation this checkout deployed as `production`: it runs Lamp's hosted backup, `node scripts/export.mjs --remote --environment production --out DIR`, with the Cloudflare credentials in your shell (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`), and names the folder and exit status when it finishes. rer 0.2.72 and earlier refused it and printed `wrangler d1 export` commands instead. The folder is the same hosted archive as before, restored with `node scripts/import.mjs` ([backups and recovery](docs/backups-and-recovery.md)).

**Business moves you can check.** Lamp's import door is now Base's door exactly as rer 0.2.71 ships it; the local change that undid Business imports while keeping your later edits is gone, because Base's door now does that itself. Business can archive an uploaded source and check that a restore of it would read, with no write to Lamp; a source uploaded again after an undo plans afresh. Deleting a subscriber, or its expiry, also withdraws the Business archives that name them. `POST /api/rer/cutover-status` answers Business's signed read of a move (counts and ids only: old addresses, components, incidents and maintenance, held and pending subscribers and invitations sent since a time, records created in Lamp since then, and each alert source's receipts). It is refused without Run Edit Run trust or with a revoked key.

**The status page host answers `/health`.** It returns the same health response as the app host, so Run Edit Run's cutover check can confirm a repointed status hostname serves Lamp. No other page-host path changed.

**rer 0.2.76.** Lamp pins rer 0.2.76 with no local patch to rer. Lamp's archive policy moves, unchanged apart from leaving out the sealed PagerDuty key, into `scripts/installer/archive-policy.mjs`.

**Contract.** CONTRACT.md and ACCEPTANCE.md use US spelling: PAGE-004, PAGE-006, PAGE-007, PAGE-010, PAGE-012, UPTIME-006, UPDATE-005, MAINT-006 and MOVE-006 are recorded as changed for spelling only, meaning unchanged. SETUP-001 and SETUP-002 change for the website-first setup that runs itself (owner decision, 20 October 2026). SUB-009, UPDATE-001 and UPDATE-002 change with UPDATE-013. Clause IDs, Status values, identifiers, paths, URLs and protocol tokens keep their values. Status: 125 clauses done, 31 partial, 42 missing.

Upgrading from 1.9.0: back up first (`node scripts/export.mjs --remote`, or `rer export --target remote --output DIR`, for a hosted installation, and Settings → Export page data), update the checkout to `v1.10.0`, run `pnpm install --frozen-lockfile` (rer 0.2.76) and `rer deploy` with the same environment and input file. Two additive migrations apply on deploy and no input changes; the deploy keeps your signing secrets, subscriber links and operator sessions. If your fork adapted the import door, take Base's door at rer-v0.2.71 and re-apply only your own changes; if it changed Lamp's archive policy, carry that change into `scripts/installer/archive-policy.mjs`.

Migrations: `0041_import_door_archives.sql` adds the Business import door's archive tables (`ik_door_archives`, `ik_door_archive_chunks`). `0042_responder_sources.sql` adds PagerDuty's responder columns to `alert_sources` (`responder_preset`, `responder_sealed_credentials`, `responder_connected`) and the `alert_responder_posts` note records. Both are additive; no existing row changes.

Not in this release: `pnpm run export -- --remote` (shown on the homepage's Ownership panel) is still refused by rer; use `rer export --target remote --output DIR` or `node scripts/export.mjs --remote`. Status badges (PAGE-018) stay partial: the badge endpoints and shields.io rendering passed on a hosted page, but its public root returned HTTP 503 on check and retry. Roles, audience pages, subscriber languages, SMS and measured uptime are not built.

Known issues: with `LAMP_RESOURCE_PREFIX` set, `rer deploy` uploads and passes its smoke check but stops with `owner-state-target-mismatch` before claiming the owner; the default `lamp-<environment>` names are unaffected. A `rer deploy` of an existing installation run without a terminal may stop with "Deploy needs your owner name"; pass `--owner-name "Your name"`. A drafted post-incident report keeps machine timestamps and `[U1]`-style citations until you edit them. Wrangler may print "Network connection lost" during a hosted export or restore that still completes; check the final "Exported" or "Imported" line. On a new hosted installation the public page shows a published update once its snapshot rebuilds, usually within seconds.

Product screenshot: `.github/assets/release/lamp-1.10.0-status-page-1440.png`.

## 1.9.0

**Managed installations build again.** Lamp 1.8.0 and 1.8.1 patched their pinned rer (0.2.63) so the sign-in page offered your identity providers beside the owner entry. Run Edit Run's trusted build checks that `pnpm-lock.yaml` locks the plain rer release (`rer check --profile first-party`, SC-13) and refused the patched lock, so a new Managed installation of 1.8.1 could not be built. Lamp 1.9.0 pins rer 0.2.69, which offers those sign-in choices itself, and carries no rer patch: the `patches/` directory and the `patchedDependencies` entry are gone and the trusted build's checks pass. The sign-in page looks and works as before.

**Deletions in the audit log.** Deleting a component or a component group, one at a time or in a bulk catalogue edit, writes one audit entry naming the operator, in the same write as the deletion; deleting something already gone writes nothing. Settings → Audit log lists each deletion with its actor and time, in its filters and in CSV (TEAM-007). Every operator is an owner until roles ship (TEAM-004), so every operator sees the log.

**Cutover after Statuspage.** After a Statuspage dry run or import, Cutover lists how operating Lamp differs: a published update is never edited in place (publish a correction that names it, with no channels selected when nobody should be notified again); component states change with each update you publish; components set to show only while degraded keep that setting. It also says what Lamp does not take over yet: Statuspage-format webhook bodies and per-component automation email addresses, so keep those pointed at Statuspage or move them to Lamp's signed webhooks and alert intake ([moving in](docs/moving-in.md)). The old `/embed/script.js` tag keeps rendering the floating notice after import.

The contract records MOVE-009, MOVE-011, HIST-007 and TEAM-007 as done; their audience, language, role, rule and token parts now belong to AUD-004, I18N-001, TEAM-004, AUTO-001, API-001, SUB-018, MOVE-010 and INTAKE-013, which are not built. No released guarantee changed.

Upgrading from 1.8.1: back up first (`node scripts/export.mjs --remote` for a hosted installation, and Settings → Export page data), update the checkout to `v1.9.0`, run `pnpm install --frozen-lockfile` (rer 0.2.69) and `rer deploy` with the same environment and input file. No migration applies and no input changes; the deploy keeps your signing secrets, subscriber links and operator sessions. If your fork kept its own copy of the 1.8.x rer patch, drop it.

Migrations: none.

Not in this release: the import door's newer upload reader from Base (per-record credential removal, named source refusals, retained-source replans); Lamp's door and Move in keep the reader 1.8.1 shipped. `pnpm run export -- --remote` (shown on the homepage's Ownership panel) is still refused by rer; the hosted backup command is `node scripts/export.mjs --remote`. Roles, audience pages, subscriber languages, SMS and measured uptime are not built.

Known issues: a `rer deploy` of an existing installation run without a terminal may stop with "Deploy needs your owner name"; pass `--owner-name "Your name"`. A drafted post-incident report keeps machine timestamps and `[U1]`-style citations until you edit them. Wrangler may print "Network connection lost" during a hosted export or restore that still completes; check the final "Exported" or "Imported" line. On a new hosted installation the public page shows a published update once its snapshot rebuilds, usually within seconds.

Product screenshot: `.github/assets/release/lamp-1.7.0-status-page-1440.png` (the public page is unchanged in 1.9.0).

## 1.8.1

**Backup and restore on Run Edit Run Managed hosting.** Lamp 1.8.0 and earlier could not back up, move or restore a Lamp that Run Edit Run Managed installed. Run Edit Run keeps its own record of the migrations it applied in that database (the `rer_migrations` table), and Lamp's technical backup (`node scripts/export.mjs`) copied it as if it were page data, while restore (`node scripts/import.mjs`) refused every new Managed installation as not empty, and could have overwritten the destination's own record. Lamp 1.8.1 treats `rer_migrations` as installation history, by that exact name:

- A backup checks that it lists exactly this release's migration files with their hashes (plus the installation's page setup), refuses if it does not, and never puts it in the archive.
- A restore into a new Managed installation, before its owner signs in, checks the destination's record the same way and writes your data without running migrations or touching that record. A restore into a self-hosted empty database works as before.
- A backup made by 1.8.0 from a Managed installation, which carried that record, restores: the record is checked and left out.
- Any other unknown table, including another `rer_` name, still stops a restore, and a populated destination is still refused.

**Uptime alerts.** Alerts → Connect Uptime takes the signing secret from Uptime's JSON webhook destination and a mapping from each Uptime monitor ID to a Lamp component. A confirmed failure opens one private draft on the mapped component, with the failing vantages, error category and confirmed start time in the incident brief; a request older than five minutes or with a wrong signature is refused, unmapped monitors are listed in Receipts, and recovery is recorded and closes a draft nothing was published from. Nothing reaches the public page until you publish.

**Availability reports.** Each component's page offers its availability for a UTC calendar month or quarter as CSV or PDF, for operators only, computed with the same state history, corrections and maintenance weighting as the public page's uptime. A period still running counts the time elapsed; a future period or one without history says No data.

**Business import door on Managed installations.** When Run Edit Run provisioned the installation, the Business import door opens at the owner's first sign-in instead of waiting to be switched on in Settings. Self-hosted installations keep it off; the owner's choice in Settings stands.

Who was affected: owners on Managed hosting who tried to back up or restore Lamp with the technical archive. Nothing was lost; the refused restore wrote nothing. Self-hosted installations behave as before.

Upgrading from 1.8.0: back up first, update the checkout to `v1.8.1`, run `pnpm install --frozen-lockfile` (rer 0.2.63, unchanged) and `rer deploy` with the same environment and input file. One migration applies:

- `0040_uptime_preset.sql` Uptime preset identification and monitor-to-component mappings on alert sources; existing sources and credentials are unchanged.

There is no configuration change.

Product screenshot: `.github/assets/release/lamp-1.7.0-status-page-1440.png` (the public page is unchanged in 1.8.1).

## 1.8.0

**Privacy fix: take this release if you moved in from Statuspage.** Lamp 1.3.0 to 1.7.1 did not read a Statuspage page's visibility. A page that was private (viewers must be team members), IP-restricted or audience-specific was imported like a public one, so its components, incident and maintenance history and subscribers appeared on Lamp's public page, feeds, widget and public APIs. Lamp 1.8.0 reads the page record and its page-access groups first (the API-key path fetches them; saved responses must include `page.json` and `page-access-groups.json`) and refuses any private, restricted, audience-specific or unreadable page before writing anything. Who was affected: owners who imported a Statuspage page whose access was restricted. What to check: in Statuspage, open the imported page's access settings; if it required sign-in, had IP restrictions or audience-specific access, review Lamp's public page and history, and undo the import (Settings → Move in) or delete what should not be public. Better Stack, Instatus and Sorry already refused restricted sources. Lamp cannot yet import a private page as a private page.

What you get:

- **Grouped alerts from Prometheus Alertmanager and Grafana Alerting.** Alerts → Connect Alertmanager or Grafana takes each tool's documented webhook (Alertmanager version 4, Grafana version 1) with a bearer token shown once, maps alerts to components by exact label rules, and opens one private draft per alert group. Repeats are deduplicated per alert fingerprint, alerts no rule maps are listed in Receipts, and the draft closes only when every alert in the group has recovered and nothing was published.
- **Recovery check before you resolve.** Resolving shows which linked alerts have recovered and lists, by name, what Lamp does not track (vendor dependencies, traffic, support tickets, continuous monitor samples). A reported recovery is held for five minutes; an override is recorded privately in the audit log.
- **Post-incident report drafted from the record.** On a resolved incident, **Draft report** writes the summary and timeline from published updates and held alerts, each line citing its source, and leaves cause and remediation empty for a person to write; publishing is refused until they are. Drafting never replaces edits you made.
- **Component states change with the update.** The composer stages state changes, new components and releases in the draft; the published update changes them in one step and shows each change on the public page and in mail. Resolving releases every claim.
- **Incident impact set by the operator**, independent of component claims, with its history; public pages, APIs and notifications use it.
- **Wording checks** flag unclear or long update text against six rules and your saved terms; they never block publishing.
- **Communication and reach** on each incident: committed, accepted, delivered, bounced and failed sends per channel, promises kept and time to first update, with CSV. Counts describe delivery, never reading.
- **Subscriber reporting** in Subscribers: current counts by channel, state and component, deactivation reasons and anonymous daily growth from the day tracking starts, with matching CSV.
- **Audit log** in Settings with actor, action and date filters, pagination and CSV; erased operators keep only an anonymised reference.
- **Notification email branding** in Settings with saved previews; messages already queued keep their content.
- **Component catalogues**: edit several components at once with public descriptions, and show a component only while it is affected. Public history is complete and browsable.
- **The operator desk works on a phone**, from sign-in through alert draft, publishing and resolution.
- **Identity providers** you configured are offered beside Lamp's owner entry on the sign-in page.
- **One import path.** Move in now runs every import through the import door that Business uses: the owner's dry run uploads the saved responses to `/api/operator/import/*` and shows the door's plan, **Import** applies exactly the reviewed fingerprint, and Undo and Continue go through the door. The screen looks and reads as before. The old `/api/app/statuspage-import/preview` and `/apply` routes are gone; a key or public page is read into saved responses by `POST /api/app/statuspage-import/fetch`. Imports made before keep their read, Continue and Undo. **Your imports** lists the owner's imports ("approved by") with Business imports ("approved via Business by"). The Sorry preview-only `previewNoticeLimit` sample is gone with the preview route.
- **A dry run imports for 30 minutes, as before.** Through the door, an older dry run answers "This dry run has expired. Run the dry run again." and a new dry run plans the page at the current time, so a maintenance window that ended in between imports as completed. Business plans are bounded the same way.
- **Business imports take every Move in source**: Better Stack and Instatus join Statuspage and Sorry on the door's one allow-list.
- **Deleting a subscriber erases them from import custody**, and so does the expiry of an unconfirmed or held subscriber: their imported records become erased entries and the door's retained uploads and plan snapshots are withdrawn, in the same transaction as the deletion. An export that still holds an erased subscriber is refused instead of failing at apply.
- **The public page answers 503 until the owner sets up the installation**, as its page readiness declaration (`pendingSetupStatuses`) says, so a hosted first publish verifies while `/setup/status` is 409. A page the deployment already published from its stored settings keeps its body, with `Cache-Control: no-store`; after setup it answers 200.
- **`/health` answers from its last good dependency check** in milliseconds, refreshing it in the background once it is 30 seconds old and checking every dependency itself once it is 10 minutes old. A failure is never remembered, so a broken database, R2 or Queue shows within one refresh period and recovery shows at once. The external heartbeat still runs a live check before every ping.
- **A page data restore keeps double opt-in.** An export now carries an integrity value keyed by the installation's `SUBSCRIBER_TOKEN_SECRET`, which never leaves it. Email subscribers keep their state only when the restoring installation can check that value: an unchanged file from the same installation, or from a recovery given its signing secrets. Otherwise (a hand-edited file, one from another installation, or one from 1.7.0 or earlier) subscribed and pending email subscribers are held. **Check file** says how many before anything is written; held subscribers receive nothing until **Send confirmation emails** sends each one confirmation, and are deleted 30 days after the restore if never sent one. The same rule applies hosted and on Managed hosting.
- A restore checks that the page is empty inside its own transaction, so a record added while it runs stops it with nothing written, and a refused restore no longer leaves its logo in storage.
- **Check file** counts scheduled updates and upcoming or running maintenance, which carry on as scheduled after a restore; the card and docs no longer say a restore never leads to mail.
- Moving between incidents while the operator app's loader is still reloading shows that incident's current record, never what an earlier visit loaded.
- `rer deploy --rotate-secret` errors name `--rotate-secret`, not `LAMP_REPLACE_SECRETS`. A deploy whose input file sets `OIDC_TRANSACTION_SECRET` while the Worker keeps its own says so, and the sign-in guide gives the one-time `--rotate-secret OIDC_TRANSACTION_SECRET` step for a page first deployed by 1.6.0 or earlier.
- Undoing a Sorry import after its held subscribers expired reports them as expired and deleted, not as kept. A scheduled run that fails in several steps reports every failure.

Upgrading from 1.7.x: back up first, with `node scripts/export.mjs --remote` for a hosted installation and Settings → Export page data. Then update the checkout to `v1.8.0`, run `pnpm install --frozen-lockfile` (rer 0.2.63) and `rer deploy` with the same environment and input file. These migrations apply in order and keep existing data:

- `0027_update_component_changes.sql` staged component changes in drafts and their published snapshots.
- `0028_wording_checks.sql` wording-check settings with defaults.
- `0029_component_catalogue.sql` conditional component visibility and optional uptime start dates.
- `0030_imported_templates.sql` imported template titles, folders and notification defaults.
- `0031_incident_impact.sql` operator-set incident impact and its history.
- `0032_email_branding.sql` notification email branding.
- `0033_audit_log.sql` audit filtering indexes; copies retained component state history into the audit log.
- `0034_subscriber_reporting.sql` anonymous daily subscriber counts from an explicit baseline.
- `0035_grouped_alerts.sql` label mappings and per-alert fingerprints for grouped alerts.
- `0036_business_import_door.sql` the import door's upload, plan and approval custody, off until enabled in Settings.
- `0037_import_custody_replace.sql` triggers that keep import custody from being dropped or reused.
- `0038_import_door_apply_failures.sql` rebuilds the door's plan tables keeping every plan and approval, and records a failed apply. Apply it as one batch.
- `0039_import_door_scopes.sql` binds each door namespace to Lamp's import destination for erasure. Until 0038 and 0039 are applied, Move in answers 503 `import_door_schema_outdated`.

Not in this release: private and audience pages (AUD-001 to AUD-005), so a private Statuspage page is refused rather than imported privately; SMS; measured uptime and monitor-driven component states (Lamp still reports what operators, alerts and maintenance say). The homepage's Ownership panel shows `pnpm run setup`, `pnpm run deploy` and `pnpm run export -- --remote`; the hosted backup command is `node scripts/export.mjs --remote` (docs/backups-and-recovery.md), because `rer export` saves only a local copy. Signed webhooks, Slack and Teams posts, custom domains and serving a stale page through a database outage are proven by the verifier's tests, not by this release's hosted check.

Known issues: with rer 0.2.63, a `rer deploy` run without a terminal stops with "Deploy needs your owner name" the first time an existing installation redeploys; pass `--owner-name "Your name"` (a terminal asks for it). A drafted post-incident report keeps machine timestamps and `[U1]`-style citations in its summary and timeline until you edit them, and they are published as written. Wrangler may print "Network connection lost" during a hosted export or restore that still completes; check the final "Exported" or "Imported" line.

## 1.7.1

Description only; no product change. The catalogue description became "Keep customers informed with a status page and clear incident updates." The application, contract, migrations and configuration are identical to 1.7.0.

## 1.7.0

- **Feeds, public APIs, badges and embeds.** The public page serves `/feed.rss` beside `/feed.atom`, `/history.atom` and `/history.rss` on every installation, and per-component Atom and RSS feeds and status and uptime badges under `/components/<id>/`, addressed by immutable ID so they survive renaming. `/badge.svg` and `/badge.json` (Shields endpoint) give the page's state. Statuspage's public API answers at `/api/v2/` (summary, status, components, incidents and scheduled maintenances, keeping imported Statuspage IDs where the import journal retained them), and a native paginated API at `/api/public/v1/`. Every one reads only the published snapshot: internal components, operator names, notes and subscriber data are excluded. Settings → Public resources and embeds builds a banner, floating incident notice or status-dot embed (`/embed/script.js`) for your listed widget origins. docs/public-resources.md describes them.
- **Export page data from the app.** Settings → Export page data downloads everything the status page holds as one JSON file (`lamp-page-data`, version 1): page settings and logo, component groups and components with their status history, incidents with updates, drafts, internal notes and post-incident reports, maintenance with notices, subscribers with channel, components and consent state, and reference numbers. The card says what is in it and what is left out. Restore page data takes that file on a new installation (local or hosted) with a check first and an all-or-nothing restore; downloading again gives back the same file. docs/backups-and-recovery.md documents the format.
- **Hosted backups and restores need only Node, git and rer.** `node scripts/export.mjs --remote`, `node scripts/setup.mjs --restore-from` and `node scripts/import.mjs` read the deployment's private input file with `--env-file` and run the checkout's own Wrangler, so no global pnpm is needed. Backups and recovery, Update Lamp (its pre-update backup) and OPERATIONS.md give these commands instead of `pnpm run export:cloudflare`.
- **Deploy to Cloudflare is one guided page.** It asks for each input in plain words in the order the dry run lists missing ones, including the Cloudflare token's permissions, the workers.dev addresses, and how to authenticate a sending domain at SendGrid or Resend (or use Managed hosting, where Run Edit Run provides mail). `rer deploy --dry-run` lists exactly the missing inputs by name with the step that explains each, and names the Cloudflare inputs the real deploy also needs.
- `deploy.json` declares `publicSettings` `LAMP_APP_HOST` and `LAMP_PAGE_HOST`, so `rer deploy` prints the sign-in address, and `deployGuide` names the deploy page. Removal says which Worker it is removing while it works.
- Local development no longer answers `/__dev/outbox`: there is no local outbox or notice address.
- The docs name the pinned `@runeditrun/rer` 0.2.42.
- A redeploy keeps `OIDC_TRANSACTION_SECRET` as it keeps the other link and session secrets, so an identity-provider sign-in in progress survives it, and a deploy without it no longer blanks it. `rer deploy --rotate-secret NAME` now replaces a secret on purpose, as `LAMP_REPLACE_SECRETS` does. OPERATIONS.md describes both.
- Sorry subscribers held for cutover are deleted with their addresses 30 days after the import's review time if the owner neither releases them nor undoes the import. Cutover shows the **Release by** date.
- The AI provider and identity provider guides name `rer dev --stop` and `rer dev`. A local operator invitation says no email was sent because local mail is suppressed. **Confirm my identity** says it keeps you signed in and how confirmation works.
- README names the latest release tag, how to start it, and which `rer` version a checkout runs.
- Pins `@runeditrun/rer` 0.2.38: generated deployment secrets are kept in `.rer/deploy/<environment>.secrets.env` and reused, and deploy hooks build without local settings files.
- A page data file names a draft's reviewer by email (`reviewed_by_email`), as it names authors, so a page holding a reviewed, unpublished draft restores instead of being refused.
- This checkout pins rer **0.2.42**.
- Product screenshot: `.github/assets/release/lamp-1.7.0-status-page-1440.png` (a business's public status page at 1440 pixels: grouped components with 90-day uptime, an incident in progress with its latest update, and the subscribe form).

Upgrading: back up data and owner source. This release adds no migration. Run `pnpm install --frozen-lockfile` for the rer 0.2.42 pin. Sorry subscribers still held for cutover more than 30 days after their reviewed dry run are deleted with their addresses by the first scheduled run after the update: release or undo them first if you mean to keep them. Hosted backups and restores now use `node scripts/export.mjs --remote` and `node scripts/setup.mjs --restore-from` with `--env-file` (docs/backups-and-recovery.md). Installations on 1.5.1 or earlier follow the earlier notes below first.

## 1.6.0

- A redeploy never replaces the secrets behind existing links and sessions: each Worker keeps the `SESSION_SECRET`, `SUBSCRIBER_TOKEN_SECRET` and `WEBHOOK_SIGNING_SECRET` it holds, so emailed Manage, Unsubscribe and one-click links keep working and operators stay signed in. `LAMP_REPLACE_SECRETS=NAME` replaces one on purpose. The deploy guide's secret step needs only `od` and `tr`, not Node.
- Subscribers can choose components on the subscribe form, and the subscribe form and management page keep exactly the boxes ticked (only the last one was kept before).
- Unsubscribing restores the address's confirmation allowance, so re-subscribing sends a fresh confirmation. Deliveries lists confirmation and other subscription emails, and labels incident rows with their reference, title and status.
- A resolution email's subject starts with "Resolved:". AI suggestions fill "Who is affected" and "What is the impact" in customer words, without brief refs, IDs or machine timestamps.
- Identity provider settings walk through Okta and a Run Edit Run Auth link on the page, and say plainly why Microsoft Entra cannot be finished there. Sorry move-in finds your pages from a token. The UptimeRobot preset shows the JSON body to configure, and a new preset is listed at once.
- A build never writes `.dev.vars` or another local settings file into `dist`, and the build refuses output that holds one.
- The Run page shows Base's standard two lines (rer 0.2.35 and later): install `rer`, then `rer dev just-every/run-lamp`.
- Move-in keeps its source selector disabled until hydration so early selections cannot leave the displayed provider and import state out of sync. Verification hands local sign-in database state between Wrangler and its assertion proxy, and aggregates attempt-specific shard results without stale artifact overwrites.
- Storage verification keeps its kernel-assigned HTTP sockets bound through Vite/workerd startup, preventing port collisions without retrying or changing application assertions.
- Post-incident reports can be saved, edited after reload, and published from the incident editor. Saving sends only the four editable report fields; publication metadata remains managed by the server.
- Managed hosting includes RER mail without an owner provider account or mail key. RER supplies `MAIL_PROVIDER=rer`, `MAIL_FROM`, `MAIL_RELAY_URL` and private `MAIL_API_KEY`; ordinary hosting retains Resend and SendGrid.
- Adopt Base's relay adapter with one-click unsubscribe, list identity and incident threads rooted in the relay's returned Message-ID.
- Native deploy and hosted proof select the provider’s own mail declaration after deployment environment inputs are loaded, preserving direct provider credentials alongside Managed mail.
- Operations declares mail dispatch as a Worker loop and validates conditional provider credentials in Lamp’s configuration module, retaining compatibility with the pinned CLI.
- Managed relay acceptance is shown as **Accepted by RER** in Deliveries. Migration `0026_managed_mail_threads.sql` adds the durable message-key index; apply it before restarting. The publication preview uses a clean frame without an email-pattern finding.
- Lamp moves in from Sorry: authenticated saved/API reads or keyless public JSON, with held subscribers released only by the owner after hostname cutover (migration `0025_sorry_import_release.sql`).
- This checkout pins rer **0.2.36**.
- Product screenshot: `.github/assets/release/lamp-1.6.0-status-page-1440.png` (a business's public status page at 1440 pixels: grouped components with 90-day uptime, a resolved incident and the subscribe form's component choice).

Upgrading: back up data and owner source, then apply `0025_sorry_import_release.sql` and `0026_managed_mail_threads.sql` before starting this revision; both are additive. Run `pnpm install --frozen-lockfile` for the rer 0.2.36 pin. Redeploys keep the secrets behind existing links and sessions; use `LAMP_REPLACE_SECRETS` only to rotate one on purpose. Installations on 1.5.0 or earlier follow the earlier notes below first.

## 1.5.1

- Mark synthetic credentials and documentation placeholders so hosted source admission accepts the fixtures. Application behaviour, the contract, migrations and stored data are unchanged from 1.5.0.
- This checkout pins rer **0.2.24**, with every Base copy refreshed from that release and the demo imported from the package. Lamp's SendGrid and Resend mail paths are unchanged.
- Product screenshot: `.github/assets/release/lamp-1.5.1-status-page-1440.png` (a business's public status page at 1440 pixels: components with 90-day uptime, scheduled maintenance and a resolved incident).

Upgrading: no migration. Back up as usual, update the source, run `pnpm install --frozen-lockfile` and restart. Installations on 1.4.0 follow the 1.5.0 notes below first.

## 1.5.0

- Attaching or detaching a component on a live incident asks for confirmation before changing the public page. Attaching queues the latest published update for eligible subscribers who follow that component and have not already been notified about the incident; the confirmation shows the current count. Detaching sends no email. Internal components are excluded from the attach picker.
- Maintenance already in progress can be extended without starting a new window.
- Deliveries shows **Accepted by SendGrid** or **Accepted by Resend** when the provider accepted a message and signed delivery receipts are not configured. CSV includes `providerAcceptedAt`; acceptance does not establish inbox delivery. Local pages explain that mail is suppressed.
- Sender authentication checks read every provider page. NOTIFY-010 accepts aligned DKIM with DMARC without requiring SPF on the visible From domain. Local checks explain suppression and leave sender verification incomplete.
- The initial operator is labelled **Owner**, and an owner claimed at deployment can enter from the Lobby before completing page setup.
- Subscriber mail subjects and confirmation, management and unsubscribe pages use the configured page name. Subscribers asks for confirmation before removing a destination. Owners must monitor the From mailbox and process emailed unsubscribe requests in Subscribers; HTTPS one-click unsubscribe remains automatic.
- `rer signin` supports one-use hosted owner entry. Migration `0023_owner_signin.sql` adds its installation-local grants table; grants are excluded from exports.
- The development mail viewer and `rer outbox` have been removed. Local mail is neither sent nor retained; use a hosted installation to check actual mail delivery. Custom `mail.sender.v1` adapters must handle `suppressed` in place of the development-only `captured` disposition.
- This checkout pins rer **0.2.22**, with all Base copies refreshed from that release; the former local production-auth diagnostic patch is no longer carried. The public installer may install a newer CLI; the checkout's pin selects its runtime. Local setup repairs obsolete `AUTH_ORIGIN` values when moving ports.
- The standalone browser installer starts the managed development runtime so its one-click owner entry works.
- The previous-tag upgrade gate now starts from v1.4.0 and explicitly sends imported invitations. Release tags and nightly CI run the upgrade, installer and README clone journeys.

Upgrading: back up data and owner source, then apply `0023_owner_signin.sql` after `0022_import_maintenance_updates.sql`, followed by `0024_import_kit_custody_upgrade.sql`, before starting this revision. Migration 0024 adds Base import-kit custody tables and triggers; local archives keep that installation-specific custody out of portable product data. Run `rer verify` and `pnpm run verify:release` before adoption. Hosted APIs and stored application data remain compatible. After stopping local dev, old installations may still hold captured mail under the obsolete `lamp-local-development-outbox` R2 bucket and its separate development-outbox D1 store in `.wrangler/state`. Delete only those obsolete outbox stores after backing up; keep the `lamp-local` application database and `lamp-local-snapshots` bucket. The new runtime never reads the old mail.

## 1.4.0

- Move-in now supports Statuspage, Better Stack and Instatus through their fixed-origin APIs or saved responses. Cutover preview shows the old and native addresses, feed behavior, unavailable paths, unsupported consumers and invitation deadlines; each Opens check follows a credentialless redirect and checks the resulting page, without claiming DNS or inbox delivery.
- Imported email subscribers receive no invitation during preview, apply, resume or Cutover checks. Only the owner's explicit Send invitations action can claim an eligible subscriber; expiry stays fixed at the import review time, expired subscribers cannot be invited, and uncertain claimed sends are not retried automatically.
- Better Stack maintenance messages remain historical updates in the imported maintenance timeline. They do not create native lifecycle notices or replay notifications; migration 0022 adds the history table and refreshes public snapshots when those records change.
- Public snapshots validate the current generation on reuse and cache immutable artifact bytes under that generation. A warmed cache cannot return an earlier generation on a healthy request; published changes stay within the ten-second public freshness bound, while retained responses cover origin errors for one hour.
- The seed's public-read figure (publicPageRequestsPerSecond, the PAGE-008 per-address rate) is now 10/s, a local measurement rather than a hosted capacity: one Miniflare workerd process on a shared runner, driven in-process at an offered 10/s for 30 seconds, uncompressed and with no CDN, returned 300/300 HTTP 200 in each of four fresh runs (two full-page, two mixed-route). It is a local floor, not a ceiling. The previous 5,000/s figure was never measured; a 5,000/s attempt failed with loopback connection resets in the load client, which says nothing about the Worker. On Cloudflare every public read still runs the Worker against the R2 current pointer and edge-cached generation bytes, and that capacity has not been measured. How public reads are served did not change, and no rate limiter was added.
- The populated local fixture rendered 200 components across 25 groups, all 25 open-incident titles, and a 200-update public incident timeline. These are representative record counts; arbitrary text and worst-case history or artifact sizes remain unqualified. A local authenticated publish/native scheduled-trigger run persisted 1,000 unique fake-provider acceptances (p95 185.474 seconds, last acceptance 191.362 seconds including 64.488 seconds waiting for the trigger). This does not qualify a live provider account, quota, latency or recipient delivery. Paced intake evidence covers 120 signed requests with durable draft records and HTTP 202 receipts while public status stayed unchanged.
- Scheduled publication (UPDATE-006) and automatic maintenance transitions (MAINT-002) now promise 240 seconds instead of 60. The bound comes from one local stress run, not a hosted guarantee: on a single native workerd process on a shared runner (1-minute load 44.85 at admission), 20 scheduled updates and 20 maintenance starts fell due in the same cron minute, with 200 components, 25 groups, 25 open incidents of 200 updates each and 1,000 subscribers. The Worker processed them one at a time and answered no request for about three minutes. The latest due-update publication became visible 238.5 seconds after its publish time, the latest maintenance start after 236.6 seconds and the latest completion after 178.6 seconds. Each family's 20 samples come from one cron tick and one response, so together they are one observation, not a p95 over independent runs. In a separate direct-invocation run, a single due update published within 13.1 seconds of its tick and a single maintenance start or end within 48.0 seconds. More items due in one minute take longer, Cloudflare Cron timing is unmeasured, and no scheduler fix was made.
- Optional AI suggestions now use an 18-second provider transport budget, reserving two seconds inside the existing 20-second visible error contract. This is an implementation budget; provider timing remains unmeasured.
- The public status-page header now links Sign in to the operator host. Owner documentation has been expanded and reorganized into task guides at the existing app-host /docs route and its /docs/<slug> pages.
- Cloudflare deploy guidance now distinguishes deployment health from full source and browser verification. `rer deploy --dry-run` validates and builds without contacting Cloudflare; a real deploy validates inputs, provisions resources, applies migrations, builds and uploads the Worker with secrets, then checks application health. Run `rer verify` separately, and record hosted readiness and provider delivery for each installation.
- Local backup and restore guidance now uses the canonical RUN-LOCALLY.md sequence: stop the server, export before reset, import only into an empty destination, and restore with the original owner. Deployed archives remain documented in OPERATIONS.md.
- Dependency updates address the reviewed security advisories: Playwright and its test package move to [1.55.1](https://github.com/microsoft/playwright/releases/tag/v1.55.1); the lock and overrides update transitive Sharp to [0.35.5](https://github.com/lovell/sharp/releases/tag/v0.35.5), including its native libraries, Undici to [7.29.1](https://github.com/nodejs/undici/releases/tag/v7.29.1) and source-map-js to [1.2.2](https://github.com/7rulnik/source-map-js/releases/tag/v1.2.2). The RER CLI is also pinned to 0.2.1.

Upgrading: back up data and owner source, then apply `0022_import_maintenance_updates.sql` after `0021_update_reminders.sql` before starting this revision. Run `rer verify` and `pnpm run verify:release` before adoption. The release check upgrades a populated installation from the previous published tag and verifies its data, owner access, publication and archive restore.


## 1.3.0

- The operator app wears the landing's style: its paper, green-black ink, the
  self-hosted Inter face and mark 18; ink pills, white plates and dot chips.
  Amber marks only live work (an overdue incident, the open composer and new
  incident panel). The lit lamp hangs over sign-in, first-run setup, the empty
  overview and a page that could not load. At 390 pixels the sections are one
  scrolling row of tabs, the current one kept in view. Labels, routes and
  behaviour are unchanged.
- Settings → Move in from Statuspage: a dry run first, then components, groups, incident history at its original times, maintenance and email subscribers; nobody is notified about history, each subscriber gets one invitation to confirm, a second run changes nothing, and undo keeps what changed since. Guide: docs/moving-in.md.
- Settings → Slack and Teams: channels follow chosen components and receive each published update once when "Slack and Teams" is selected for it; webhook URLs are stored encrypted and never shown again.
- Alerts → Connect a monitoring tool: Datadog, UptimeRobot, Better Stack and Pingdom presets read each tool's own alert, draft an incident on the mapped component, and close a never-published draft on recovery.
- The browser installer wears Lamp's own look (paper, ink, the lamp mark and Inter) through Base's theme hook: public/rer-theme.css, also linked by sign-in and first-run setup.
- Every Base copy is on Base 3d643dd; Lamp no longer carries Base's own tests.
- RER-managed and independent delivery builds use trusted-build bf7a25a.
- The landing page says what Lamp replaces, as the hero's closing line, under the two actions (the hero's proof row of three short facts is gone), with the three names in bold, and in its description: "100% free, open source alternative to Atlassian Statuspage, Instatus and Better Stack"; seed.json `replaces` names the same three.
- Local development: rer dev's scheduled triggers reach the runtime, rer preview starts, and a development server without mail capture says how to start the outbox.
- Docs at `/docs` on the app host, in the landing page's look, cut at build time from the repository's own Markdown (README, RUN-LOCALLY, OPERATIONS, the move-in guide and this changelog) as `docs/site.json` lists; the landing page's Docs links lead there.

Upgrading: apply migrations 0017 and 0018 after 0016.

## 1.2.0

For a new operator:
- A first-run page at `/setup` names the page, its tagline, time zone and colour; the Overview then shows an eight-step setup checklist built from saved server state, each open step linking to the screen that completes it.
- The composer opens a fresh empty draft for each next update, with lifecycle prompts; the published wording never reappears, and drafts autosave per incident and next update.
- Plain words in the operator app: Set status, Status history, move up and down.
- Every time shows in the page's configured time zone, with its label; a next-update time more than 24 hours ahead warns.
- At 390 pixels Preview comes before Publish, and the operator navigation wraps.
- `pnpm signin-link --email <operator>` issues one ordinary single-use sign-in link from the terminal, printed once and audited.
- Local work runs through `rer` (setup, dev, verify, reset, export, import, deploy) on Node 22.20.0 and pnpm 10.12.4, with mail captured in the development outbox.

For visitors and subscribers:
- Each component appears once; there is no invented "Other services" heading on a page without groups.
- New components show "Tracking since" instead of a percentage over less than a day; the 90-day method sits behind a disclosure.
- A resolved incident shows its resolved time and duration once; subscriber pages share the page's styling, with and without script.
- The footer credit reads "Powered by Lamp", still hidden by the owner's toggle.

Upgrading: apply migrations 0015 and 0016 after 0014. Local state moves to `.wrangler/state` and `.dev.vars` at the repository root; earlier local data under `deploy/` is left for you to move. RER-managed delivery builds with trusted-build 6d77ec1.

## 1.1.0

- Resolved incident updates omit the next-update promise. Active updates retain
  all publication requirements; migration 0012 preserves prior records.
- New incidents and maintenance use independent durable INC and SCH reference
  sequences. Migration 0013 retains permanent reservations, including unused
  ones, while preserving all legacy references and URLs.
- Local development provides an explicit loopback-only mail inbox for native
  sign-in, confirmation and notification journeys. Migration 0014 records local
  capture separately from provider acceptance; production builds and portable
  product archives exclude raw development envelopes.
- SendGrid submission uses a durable at-most-once ledger and a nullable actual
  acceptance receipt (migrations 0010 and 0011). Uncertain submissions remain
  visible and are not automatically repeated. Resend remains the default.
- Owner migrations run after core with a permanent ledger. Export and restore
  preserve database records and original R2 bytes and metadata; import requires
  an empty target and a failed restore remains unpublished.
- Public snapshots retain a complete generation in a SQLite Durable Object before
  advancing the R2 selector. Retained last-known data and dependency health remain
  distinct; simultaneous Worker and replica unavailability cannot be covered.
- The Alerts screen shows each source's intake URL on the public page host,
  which is the only host that routes `/api/intake/*`. The operator API derives
  it from the configured page hostname; single-host and local development
  installations keep their one origin.
- Source authoring supports changed-input diagnostics, retained source extraction,
  mapped comparisons and portable adjacent release receipts.
- Public documentation and current source descriptors use the canonical
  `just-every/lamp` identity. Immutable comparison origins remain recorded.

Before adoption, back up data and source, apply migrations in order, preserve
owner customisations, verify a restored copy, and run exact-candidate checks.
See `RELEASE.json`, `HANDOVER.md` and `ACCEPTANCE.md` for requirements and limits.

## Contract editorial rewrite — 28 October 2026

The contract adopts one source, capability parts, Base citations and company-policy agent classes. Statuses carry or are demoted for unasserted outcomes; this entry claims no new acceptance proof.


## Public contract rewrite source notes (28 October 2026)

### DOCS-001

The app host serves `/docs` and each published `/docs/<slug>` page as public documentation built from repository Markdown selected by `docs/site.json`. Documentation is available without an operator session; the public page host does not serve it.

Original Evidence cell: `tests/e2e/start-runtime.test.mjs`


### PAGE-001

`GET /` on the status page host returns, in one response: the overall status; every visible component with its current state and note; every unresolved incident with its 5 most recent published updates, newest first, and a link to that incident's page carrying all of them; every maintenance that is in progress and every scheduled maintenance starting within 14 days; and each visible component's uptime figure and daily record for the reporting window.

Original Evidence cell: `tests/e2e/app-api.test.mjs`


### PAGE-002

The complete content of PAGE-001, and the subscribe form of SUB-001, are present and usable in the initial HTML response. With JavaScript disabled, every status, update, and timestamp is rendered and readable and the subscribe form submits. Script preserves the page’s configured time zone and its visible label; operator entry, timelines, previews and public timestamps use that same zone.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### PAGE-003

At the component limit in `seed.json → limits`, the public page's initial HTML response is at most 50KB gzipped, and the page issues at most 4 further requests — stylesheet, font, logo, script — all to its own origin.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### PAGE-004

*Policy: `page.status-rollup.v1`; default: the overall status is the most severe current state among visible components, under the order in COMP-001.* It is shown as one labeled state at the top of the page. With every visible component Operational and no unresolved incident, that label reads as operational.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### PAGE-005

Every change to the content in PAGE-001 writes a complete rendered snapshot of the public page, the Atom feed, and the widget payload to object storage. Serving those three surfaces reads the snapshot and issues no database query. A snapshot write that fails is retried until it succeeds and is reported as a failed job under BASE-OPS-004; the previous snapshot keeps serving until it does.

Original Evidence cell: `tests/e2e/publishing-contract.test.mjs`, `tests/e2e/snapshot-retained.test.mjs`


### PAGE-006

When the database, the queue, or object storage is unreachable, the three surfaces in PAGE-005 return 200 — from the current snapshot, or from the cached response under the `stale-if-error` directive of PAGE-007 when the origin itself cannot answer. They return 503 only when no snapshot has ever been written. A response that could not be built from current data states the instant its content was generated and is labeled as the last known state; no failed read ever produces the all-clear of PAGE-004. `/health` still reports 503 per BASE-OPS-001; the public page's availability does not depend on it.

Original Evidence cell: `tests/e2e/app-api.test.mjs`, `tests/e2e/public-contract.test.mjs`, `tests/e2e/publishing-contract.test.mjs`


### PAGE-007

Stable public URLs validate the current snapshot generation on reuse with a generation ETag and `Cache-Control: public, max-age=0, stale-if-error=3600`. Immutable artifact bytes are cached by generation and artifact key; advancing the published generation makes previous cache entries ineligible for a healthy current response. An update, component state change, or maintenance transition is readable on the status page, history, incident and maintenance permalinks, Atom feed, widget and public JSON within 10 seconds of the request that caused it returning 200. An unreachable origin may use its retained response for the one-hour error window; the application also retains labeled last-known snapshots under PAGE-006.

Original Evidence cell: `tests/e2e/app-api.test.mjs`, `tests/e2e/public-contract.test.mjs`, `tests/e2e/snapshot-retained.test.mjs`


### PAGE-008

The public read paths marked `read` in `seed.json → deploy.publicPaths` never return 429. Requests from one address up to the `publicPageRequestsPerSecond` limit in `seed.json → limits` all return 200. **Supersedes BASE-ACCESS-003** for those paths only. A status page is read hardest at the moment it matters most, and a per-address limit would reject real readers behind one egress address during an incident — but the decisive reason is mechanical: RFC 6585 requires that a 429 is never stored by a cache, so rate limiting the read path converts a cacheable traffic spike into an uncacheable one and sends it all to the origin. Those paths share immutable generation bytes in the edge cache. Healthy requests validate the current generation without querying the database; artifact caching reduces object-byte reads, while validation requests still reach the Worker. The public write paths (`/subscribe`, `/unsubscribe`, `/manage`, `/api/intake/*`) stay rate limited under BASE-ACCESS-003.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### PAGE-009

Every timestamp on a public surface or in a notification is rendered in the page's configured timezone with its UTC offset, and every timestamp on the page carries the same instant as an ISO 8601 value in a machine-readable attribute. Owner exception (S4, DIVERGENCE.md "Public page clarity — owner L10, 20 October 2026"): while script runs, the page's generation time shows a relative label, refreshed while the page is open. Its tooltip gives the absolute time in the configured timezone with its UTC offset, and its `datetime` keeps the ISO 8601 instant. The initial HTML and script-disabled readers see the absolute time. Incident, maintenance, feed and notification timestamps keep the absolute display.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`. The PAGE-014/PAGE-009 journey finds the relative generation label with the absolute zone-and-offset tooltip and ISO datetime (`tests/e2e/public-contract.test.mjs`, lines 622-627). Changed in 1.11.0 by the owner's S4 exception (DIVERGENCE.md "Public page clarity"): the generation time shows a relative label while script runs; RELEASE.json records the change.


### PAGE-010

`/feed.atom` validates as Atom 1.0 and contains one entry for every published incident update and for every maintenance notice — scheduled, rescheduled, started, completed, canceled — from the last 12 months, ordered newest first. An entry's identifier is stable from first publication and is never reused.

Original Evidence cell: `tests/e2e/app-api.test.mjs`, `tests/e2e/public-contract.test.mjs`


### PAGE-011

One script tag renders a banner showing the overall status and any unresolved incident, read from the PAGE-005 snapshot. The script is at most 10KB gzipped, loads only from the deployment's origin, and renders only on the host origins listed in settings per BASE-PUBLIC-002.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### PAGE-012

Page name, logo, accent color, timezone, hostname, and a footer-credit toggle are set in settings without a code change. The footer credit is the plain static text `Powered by Lamp`, defaults on, and disabling it makes no network action. The logo is served from the deployment's own origin. The favicon composites a mark for the current overall status over the configured logo rather than replacing it, and the page carries Open Graph metadata whose title and image state the current overall status.

Original Evidence cell: `tests/e2e/app-api.test.mjs`, `tests/e2e/public-contract.test.mjs`


### PAGE-013

Every public page response carries a `Content-Security-Policy` whose `default-src`, `script-src`, `style-src`, `img-src`, `connect-src`, `form-action`, and `base-uri` name only the deployment's own origin, and `frame-ancestors 'none'`, together with `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`. The page contains no CAPTCHA and no consent banner, because it stores nothing on the visitor's device and loads nothing that would need either.

Original Evidence cell: `tests/e2e/delivery-contract.test.mjs`, `tests/e2e/public-contract.test.mjs`


### PAGE-014

When script is available the page re-reads `/api/public/status` at most every 30 seconds and updates the overall status and the newest update in place. That response is a fixed set of fields whose size does not grow with the number of components. The region it updates is an ARIA live region, so a change is announced without a reload. With script disabled the page does not refresh itself and states the instant its content was generated.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### PAGE-015

The public page, feeds, widget, badges and public API are served on the buyer's custom domain. The owner adds a hostname, and Lamp provisions it as a Cloudflare custom hostname with an automatically issued TLS certificate and shows the exact DNS record to create. *Secondary origin.* Every snapshot generation (PAGE-005) is also copied, as static objects at the same paths, to a secondary origin the owner chooses on a separate provider. The supported secondaries are an AWS S3 bucket behind a CloudFront distribution that carries an ACM certificate for the buyer's hostname (independent of Cloudflare, and the recommended choice); a Backblaze B2 bucket behind a CDN that serves the buyer's hostname with its own certificate (Bunny.net or Fastly); and a second Cloudflare account. Setup states that a second Cloudflare account covers a failure of Lamp's Worker or account but not an outage of Cloudflare itself. Each copy carries the PAGE-006 "last known state" label and its generation instant. A secondary that falls more than two generations or 5 minutes behind is reported to operators under BASE-OPS-004 and listed in AUTO-003. *Failover topology.* Lamp does not operate DNS. The supported topology is health-checked failover at a DNS provider independent of Cloudflare: Amazon Route 53 failover routing (a primary record to the Cloudflare custom hostname with a health check, a secondary record to the secondary origin) or IBM NS1 Connect with an up/down monitor and a priority filter chain. Lamp's part is threefold. First, the primary serves `/__lamp/serving` on the buyer's hostname: it returns 200 only when the Worker can serve the current snapshot generation from object storage, and 503 otherwise. It needs no database, so a database outage, which PAGE-006 already survives, never triggers failover. Second, Settings → Independence shows the exact records and health-check settings for the chosen provider: an HTTPS check of `/__lamp/serving` every 10 seconds (Route 53 fast interval), failure threshold 3, record TTL 60 seconds. Third, a setup check verifies the arrangement end to end: the hostname resolves to the primary, the provider's secondary record names the secondary origin, the secondary answers TLS for the buyer's hostname (by SNI) with the newest generation, and the health check targets `/__lamp/serving`. Each failing step is named. With those settings the buyer's hostname serves the secondary within 180 seconds of the primary failing (30 seconds of detection, 60 seconds of TTL, and resolver margin). A primary too overloaded to answer the health check within the provider's response window counts as failing too (PAGE-021). Failback is automatic when the health check passes again. Lamp keeps writing each new generation to the secondary while the primary serves, so failback never shows older content than failover did. *What the secondary serves.* Read-only, at the same paths as the primary: the status page, history, incident and maintenance permalinks, the Atom and RSS feeds (PAGE-010, PAGE-017), the widget and embed variants (PAGE-011, PAGE-019), badges (PAGE-018), the Statuspage-compatible and native public APIs with their CORS headers (PAGE-016), and `/maintenance.ics` (MAINT-007), each labeled with its generation instant. Not served: subscribe, manage, unsubscribe, alert intake and the operator app. The secondary answers their paths with 503 and `Retry-After` and a page that says subscriptions are paused while the standby copy is serving, never a false success. Publishing and notification delivery need the primary. During failover the page shows the last published generation, and work committed before the outage is delivered under NOTIFY-009 when the primary returns. Acceptance: a custom-hostname journey shows the DNS record and certificate state, and serves `/` on that hostname. `/__lamp/serving` returns 200 with the database stopped and 503 with object storage stopped. Against a Route 53 test zone configured from Settings → Independence (hosted acceptance; locally, a DNS harness polling `/__lamp/serving` with the same interval, threshold and TTL), the primary Worker is stopped after a publish: resolving and fetching the buyer's hostname returns the secondary's newest generation, labeled, within 180 seconds. On the secondary, `/api/v2/summary.json`, `/feed.rss` and a badge return 200 with the same generation, and `POST /subscribe` returns 503 with `Retry-After`. Restarting the primary returns the hostname to it. The setup check names a missing secondary record. A failing mirror write shows as a failed job on Overview. Status: **partial** — `src/core/app/host-dispatch.ts`, `src/core/features/page-settings/service.ts`, `tests/e2e/public-contract.test.mjs`. The configured hostname, isolated public-host routing and retained snapshots (PAGE-006) ship. Custom-hostname provisioning, the secondary origin, `/__lamp/serving`, the failover setup check and read-only standby serving do not.

Original Evidence cell: `src/core/app/host-dispatch.ts`, `src/core/features/page-settings/service.ts`, `tests/e2e/public-contract.test.mjs`

Original Gap cell: The configured hostname, isolated public-host routing and retained snapshots (PAGE-006) ship. Custom-hostname provisioning, the secondary origin, `/__lamp/serving`, the failover setup check and read-only standby serving do not.

### PAGE-016

The public host serves `/api/v2/summary.json`, `/api/v2/status.json`, `/api/v2/components.json`, `/api/v2/incidents.json`, `/api/v2/incidents/unresolved.json`, `/api/v2/scheduled-maintenances.json`, `/api/v2/scheduled-maintenances/upcoming.json` and `/api/v2/scheduled-maintenances/active.json` with Statuspage v2 field names, ID formats, impact values and status indicators (`none`, `minor`, `major`, `critical`, `maintenance`). Lamp's Component states and lifecycle map onto those values in a documented table. The `scheduled-maintenances` responses carry each maintenance's MAINT-009 updates as `incident_updates` with their `body` and Statuspage's maintenance statuses (`scheduled`, `in_progress`, `verifying`, `completed`), together with `scheduled_for`, `scheduled_until`, `scheduled_auto_in_progress` and `scheduled_auto_completed`. Existing Statuspage clients, scripts and dashboards therefore switch by changing only the hostname. A Lamp-native `/api/public/v1/` serves the same records with complete incident timelines, post-incident reports and cursor pagination. Every response is read from the PAGE-005 snapshot with no database query, allows any origin under CORS, is cached under PAGE-007 and is never rate limited under PAGE-008. Internal components, internal notes and private-page records never appear. Acceptance: a snapshot test validates every v2 response against Statuspage's published v2 schema fixtures, and an unmodified Statuspage client library reads a Lamp page. With the database unavailable, every path still returns 200 from the snapshot. Status: **partial** — `src/core/features/public-snapshot/public-api.ts`, `tests/e2e/helpers/public-resources-flow.mjs`, `tests/e2e/snapshot-retained.test.mjs`. Statuspage v2 responses, stable imported IDs, an unmodified Statuspage embed client, and paginated native timelines and reports ship from retained snapshots. MAINT-009 wording, Verifying and per-window automation switches remain unbuilt; maintenance responses expose existing native lifecycle notices.

Original Evidence cell: `src/core/features/public-snapshot/public-api.ts`, `tests/e2e/helpers/public-resources-flow.mjs`, `tests/e2e/snapshot-retained.test.mjs`

Original Gap cell: Statuspage v2 responses, stable imported IDs, an unmodified Statuspage embed client, and paginated native timelines and reports ship from retained snapshots. MAINT-009 wording, Verifying and per-window automation switches remain unbuilt; maintenance responses expose existing native lifecycle notices.

### PAGE-017

`/feed.rss` is a valid RSS 2.0 feed with exactly the entries, order and stable identifiers of the Atom feed in PAGE-010. `/history.rss` and `/history.atom` (the Statuspage paths) serve the same feeds on every installation, not only after an import. Each visible component also has `/components/<slug>/feed.atom` and `/components/<slug>/feed.rss`, carrying only the incidents and maintenance that claimed a state on that component. All feeds are snapshot artifacts. Acceptance: the W3C feed validator accepts every feed. A component feed omits an incident that never touched that component. A feed reader polling `/history.rss` before and after a publish sees the new entry within PAGE-007's 10 seconds. Status: **done** — `src/core/features/public-snapshot/feeds.ts`, `tests/e2e/helpers/public-resources-flow.mjs`. Ten actual dev Atom/RSS feeds validate with zero W3C errors or warnings; global aliases and component feeds retain event identity and share their snapshot.

Original Evidence cell: `src/core/features/public-snapshot/feeds.ts`, `tests/e2e/helpers/public-resources-flow.mjs`

Original Gap cell: Ten actual dev Atom/RSS feeds validate with zero W3C errors or warnings; global aliases and component feeds retain event identity and share their snapshot.

### PAGE-018

`/badge.svg` renders a shields-style SVG with the overall status. `/components/<slug>/badge.svg` renders one component's state, and `/components/<slug>/uptime.svg` its uptime figure for the reporting window. `/badge.json` returns the shields.io endpoint schema, so README badges and dashboards can embed status without script. Badges are snapshot artifacts of at most 2KB, use the page's state colors with a text label so color is never the only signal, and are cached by generation under PAGE-007. Acceptance: a test fetches each badge after a component change and finds the new label within 10 seconds. shields.io's endpoint badge renders `/badge.json`. With the database unavailable, badges are served from the snapshot. Status: **done** — `src/core/features/public-snapshot/badges.ts`:7, `src/core/features/public-snapshot/state-colors.json`:1, `tests/e2e/helpers/public-resources-flow.mjs`:75 (existing stable-feed/public-resource journey in `tests/e2e/public-contract.test.mjs`:755), `tests/e2e/snapshot-retained.test.mjs`:32. The public-door journey changes an isolated component through every state, fetches the overall/component/uptime SVGs and endpoint JSON within ten seconds, checks their labels, page-resolved colours, 2KB bound and generation caching. Its page-state-colour assertion fails against the published palette and passes with Partially unavailable amber. The retained-snapshot journey serves badges with the database unavailable. Hosted GETs on 23 October 2026 at 08:07:08 UTC returned HTTP 200 for status.run-lamp.com/badge.json, /badge.svg and the shields.io endpoint; shields rendered “status: Operational”. No hosted state changed; full bodies remain outside the distributed tree under ACCEPTANCE.md’s release evidence boundary. Judged against every PAGE-018 acceptance sentence; no gap remains for this clause.

Original Evidence cell: `src/core/features/public-snapshot/badges.ts`:7, `src/core/features/public-snapshot/state-colors.json`:1, `tests/e2e/helpers/public-resources-flow.mjs`:75 (existing stable-feed/public-resource journey in `tests/e2e/public-contract.test.mjs`:755), `tests/e2e/snapshot-retained.test.mjs`:32. The public-door journey changes an isolated component through every state, fetches the overall/component/uptime SVGs and endpoint JSON within ten seconds, checks their labels, page-resolved colours, 2KB bound and generation caching. Its page-state-colour assertion fails against the published palette and passes with Partially unavailable amber. The retained-snapshot journey serves badges with the database unavailable. Hosted GETs on 23 October 2026 at 08:07:08 UTC returned HTTP 200 for status.run-lamp.com/badge.json, /badge.svg and the shields.io endpoint; shields rendered “status: Operational”. No hosted state changed; full bodies remain outside the distributed tree under ACCEPTANCE.md’s release evidence boundary.

Original Gap cell: Judged against every PAGE-018 acceptance sentence; no gap remains for this clause.

### PAGE-019

Besides the PAGE-011 banner, the owner can choose a floating notice that appears in a corner of the host page only while an incident is unresolved or a maintenance is in progress (Statuspage's status embed), and a compact status dot with a label for site headers and footers. The owner sets position and colors. Every variant reads the same snapshot payload, stays within PAGE-011's 10KB and origin allow-list, and shows nothing at all when everything is operational, if the owner chooses. Acceptance: a browser journey embeds each variant on an allow-listed origin and an origin that is not listed. Only the allow-listed origin renders, and the floating notice appears and disappears with the incident. Status: **done** — `src/core/features/page-settings/ui/public-resources.tsx`, `tests/e2e/helpers/widget-variants-flow.mjs`, `tests/e2e/helpers/widget-privacy-flow.mjs`. Banner, floating notice and dot are configurable and refresh without cookies, referrers or visitor data; unlisted origins render nothing.

Original Evidence cell: `src/core/features/page-settings/ui/public-resources.tsx`, `tests/e2e/helpers/widget-variants-flow.mjs`, `tests/e2e/helpers/widget-privacy-flow.mjs`

Original Gap cell: Banner, floating notice and dot are configurable and refresh without cookies, referrers or visitor data; unlisted origins render nothing.

### PAGE-020

Every public page, private page, subscription page and email meets WCAG 2.2 AA. Each release publishes a VPAT in the ITI VPAT 2.5 Rev 508 edition, `docs/accessibility/vpat.md`, which names the release version it describes, its evaluation date and the methods used. It is served at `/docs/accessibility/vpat` (DOCS-001) and linked from the public page footer, so enterprise and public-sector buyers can procure Lamp. Component and incident states are never conveyed by color alone, and the live region of PAGE-014 is announced by screen readers. Acceptance: the accessibility suite runs axe at 1440 and 390 widths on the public page, history, incident permalink, maintenance permalink and subscription management with no serious or critical finding. Private-page axe coverage belongs to AUD-002. A keyboard-only journey subscribes and manages a subscription. `pnpm validate:release` refuses a release whose `docs/accessibility/vpat.md` is absent, lacks the Section 508 chapters (Chapter 3 Functional Performance Criteria, Chapter 5 Software, Chapter 6 Support Documentation, and the WCAG 2.x A and AA tables), or names a version other than the one `RELEASE.json` releases. `GET /docs/accessibility/vpat` on the app host returns that document. Status: **partial** — `tests/e2e/maintenance-timezone.test.mjs` (maintenance creation and correction use the page zone; public maintenance and keyboard subscription journeys are accessible), `tests/e2e/helpers/accessibility-subscription-flow.mjs` (accessibilitySubscriptionFlow), `tests/release-history.test.mjs` (release validation). At 1440/390 the public page, history, incident and maintenance permalinks and subscription management pass axe; keyboard-only subscribe/manage retains visible focus. The public footer's Accessibility (VPAT) link opens the app-host document. Release validation rejects absent reports, missing required Section 508/WCAG tables and the wrong release version. Private-page axe belongs to AUD-002 after the approved carve. The VPAT records its evaluation methods and criterion limits; no whole-product conformance is claimed. Additional push-Verify evidence: `tests/e2e/delivery-contract.test.mjs` (Attributed operator additions, confirmed component scope, private management and opt-out), loading `tests/e2e/helpers/subscriber-add-flow.mjs` in the delivery shard, captures real confirmation, incident-update and maintenance-notice HTML at the Resend edge and audits every document with axe and no horizontal overflow at 1440/390. Each is a complete English HTML document with wrapping body text and no pre element. `tests/e2e/start-runtime.test.mjs` in the runtime shard proves the app-host VPAT document. The VPAT includes the measured email scope and the existing footer link. Additional push-Verify screen evidence: `tests/e2e/publishing-browser.test.mjs` (HIST-002 — AGENT-005 TEAM-007 HIST-007 — an operator publishes a report, browses audit history and reports subscribers), loading `tests/e2e/helpers/post-incident-report-flow.mjs` in the composer shard, audits the complete report screen in generated, draft, published-operator and public-published states at 1440/390. Brief disclosures have 44-pixel targets. The existing capacity-refusal journey in `tests/e2e/statuspage-import.test.mjs` (MOVE-002 — SUB-017 and SUB-020 imports keep history silent, CSV dry runs write nothing, pending subscribers need explicit invitations, and capacity refuses excess without writes) in the imports-statuspage shard passes its unchanged strict axe, overflow and hydration checks at both widths; the same Atom/RSS links use existing public utility navigation for stable targets without stylesheet changes. `tests/e2e/public-contract.test.mjs` (PAGE-013 PAGE-014 PAGE-008 PAGE-009 PAGE-003, public shard) proves the persistent role=status, aria-live=polite, aria-atomic=true region exists on first load; real operator publication, update and resolution change its customer-facing text at 1440/390 after the public snapshot is ready; unchanged polls and relative-time renders do not mutate the announcement; internal incident ids are absent. The default page keeps its generation clock outside the announcement and changes announcement text only when the public facts change. The two widths retain axe and overflow checks. This is browser live-region delivery evidence; incomplete VPAT criterion evaluations still prevent whole-product conformance. Proposal pending ct judgment. The existing `tests/e2e/public-contract.test.mjs` (PAGE-013 PAGE-014 PAGE-008 PAGE-009 PAGE-003, public shard) additionally asserts the same persistent polite/atomic live region, published incident text and resolution, unchanged-refresh silence, and exclusion of internal incident ids on Calm headline, Uptime-history-led and Regions map at 1440/390, with axe and overflow checks. Generation clocks stay outside every announcement; unchanged public facts retain their existing nodes. Regions reserves space for all state labels and refreshes map content in place, so incident state changes preserve the live region. This narrows the browser gap only; manual criterion evaluation and actual assistive-technology conformance remain unproved. Proposal pending ct judgment. Gap: The VPAT records incomplete criterion evaluations, so whole-product WCAG 2.2 AA is unproved. Additional phone-carve evidence: `tests/e2e/helpers/sms-subscriber-flow.mjs` (smsSubscriberFlow) and `tests/e2e/helpers/sms-browser-flow.mjs` (smsBrowserFlow), within the existing delivery registration, prove phone CSV dry-run counts with no writes and Add subscriber phone/component selection with one opt-in at 1440/390. Valid phones no longer receive the former SUB-013-unavailable refusal; SUB-017 status is unchanged.

Original Evidence cell: `tests/e2e/maintenance-timezone.test.mjs` (maintenance creation and correction use the page zone; public maintenance and keyboard subscription journeys are accessible), `tests/e2e/helpers/accessibility-subscription-flow.mjs` (accessibilitySubscriptionFlow), `tests/release-history.test.mjs` (release validation). At 1440/390 the public page, history, incident and maintenance permalinks and subscription management pass axe; keyboard-only subscribe/manage retains visible focus. The public footer's Accessibility (VPAT) link opens the app-host document. Release validation rejects absent reports, missing required Section 508/WCAG tables and the wrong release version. Private-page axe belongs to AUD-002 after the approved carve. The VPAT records its evaluation methods and criterion limits; no whole-product conformance is claimed.  Additional push-Verify evidence: `tests/e2e/delivery-contract.test.mjs` (Attributed operator additions, confirmed component scope, private management and opt-out), loading `tests/e2e/helpers/subscriber-add-flow.mjs` in the delivery shard, captures real confirmation, incident-update and maintenance-notice HTML at the Resend edge and audits every document with axe and no horizontal overflow at 1440/390. Each is a complete English HTML document with wrapping body text and no pre element. `tests/e2e/start-runtime.test.mjs` in the runtime shard proves the app-host VPAT document. The VPAT includes the measured email scope and the existing footer link. Additional push-Verify screen evidence: `tests/e2e/publishing-browser.test.mjs` (HIST-002 — AGENT-005 TEAM-007 HIST-007 — an operator publishes a report, browses audit history and reports subscribers), loading `tests/e2e/helpers/post-incident-report-flow.mjs` in the composer shard, audits the complete report screen in generated, draft, published-operator and public-published states at 1440/390. Brief disclosures have 44-pixel targets. The existing capacity-refusal journey in `tests/e2e/statuspage-import.test.mjs` (MOVE-002 — SUB-017 and SUB-020 imports keep history silent, CSV dry runs write nothing, pending subscribers need explicit invitations, and capacity refuses excess without writes) in the imports-statuspage shard passes its unchanged strict axe, overflow and hydration checks at both widths; the same Atom/RSS links use existing public utility navigation for stable targets without stylesheet changes. `tests/e2e/public-contract.test.mjs` (PAGE-013 PAGE-014 PAGE-008 PAGE-009 PAGE-003, public shard) proves the persistent role=status, aria-live=polite, aria-atomic=true region exists on first load; real operator publication, update and resolution change its customer-facing text at 1440/390 after the public snapshot is ready; unchanged polls and relative-time renders do not mutate the announcement; internal incident ids are absent. The default page keeps its generation clock outside the announcement and changes announcement text only when the public facts change. The two widths retain axe and overflow checks. This is browser live-region delivery evidence; incomplete VPAT criterion evaluations still prevent whole-product conformance. Proposal pending ct judgment. The existing `tests/e2e/public-contract.test.mjs` (PAGE-013 PAGE-014 PAGE-008 PAGE-009 PAGE-003, public shard) additionally asserts the same persistent polite/atomic live region, published incident text and resolution, unchanged-refresh silence, and exclusion of internal incident ids on Calm headline, Uptime-history-led and Regions map at 1440/390, with axe and overflow checks. Generation clocks stay outside every announcement; unchanged public facts retain their existing nodes. Regions reserves space for all state labels and refreshes map content in place, so incident state changes preserve the live region. This narrows the browser gap only; manual criterion evaluation and actual assistive-technology conformance remain unproved. Proposal pending ct judgment.

Original Gap cell: The VPAT records incomplete criterion evaluations, so whole-product WCAG 2.2 AA is unproved.

### PAGE-021

A status page takes its heaviest traffic during the outage it reports. The hosted deployment on the owner's Cloudflare account serves the public read paths (PAGE-008) at the rate a mid-size SaaS sees in that hour. It sustains 2,000 requests per second for 10 minutes, spread across `/`, `/api/v2/summary.json` (PAGE-016), `/api/public/status` (PAGE-014), `/feed.atom` (PAGE-010) and `/badge.svg` (PAGE-018). It also absorbs a burst of 5,000 requests per second for 60 seconds, and serves 200 requests per second from one address, which is one company's egress during an incident. At those rates every response is 200, with no 429 and no 5xx. The p95 time to first byte, measured from US-East and US-West clients outside Cloudflare, is at most 300 ms for `/api/public/status`, `/api/v2/summary.json` and `/badge.svg`, and at most 500 ms for `/` and `/feed.atom`. A publish during the run still reaches every surface within PAGE-007's 10 seconds. These reads stay generation-cached at the edge (PAGE-007), query no database (PAGE-005) and are never rate limited (PAGE-008), so the work at the origin per request does not grow with traffic. Load and failover are linked. A primary too slow to answer `/__lamp/serving` within the DNS provider's health-check response window (2 seconds for Route 53) counts as failed, so PAGE-015 fails the hostname over when the primary is overloaded as well as when it is down. The release that ships this clause replaces the local `seed.json → limits.publicPageRequestsPerSecond` value of 10 with the sustained hosted rate measured by its acceptance run, marks it `estimate: false` and records that run as the evidence. PAGE-008's promise then holds at that rate. Acceptance: a hosted load run against a test installation on Cloudflare (not Miniflare), driven by k6 from US-East and US-West runners outside Cloudflare, holds the sustained, burst and single-address rates above on the five paths. Every response is 200, and the run's p95 for each path is within its bound. A publish 5 minutes into the run is readable on all five paths within 10 seconds. During the run the database's query count for public reads stays at zero. The run's k6 summary, the deployment identity and the commit are recorded as release evidence (ACCEPTANCE.md, release evidence boundary). Status: **partial** — `src/core/features/public-snapshot/routes.ts`, `tests/e2e/public-contract.test.mjs:572`. Generation-cached, database-free and unthrottled public reads ship (PAGE-005, PAGE-007, PAGE-008). They are measured only as a local Miniflare floor of 10 requests per second (`seed.json → limits`). There is no hosted load run and no stated hosted rate.

Original Evidence cell: `src/core/features/public-snapshot/routes.ts`, `tests/e2e/public-contract.test.mjs`

Original Gap cell: Generation-cached, database-free and unthrottled public reads ship (PAGE-005, PAGE-007, PAGE-008). They are measured only as a local Miniflare floor of 10 requests per second (`seed.json → limits`). There is no hosted load run and no stated hosted rate.

### THEME-001

In Settings, without a code change, the owner sets background, surface, text, link and per-state colors (Lamp checks each pair against WCAG AA contrast before saving), a font from the bundled set or an uploaded WOFF2 served from the page's own origin, a header image, custom header and footer links, custom header and footer HTML, and layout choices: groups collapsed or expanded, uptime bars shown or hidden per component, and how many days of history appear on the page. Owner CSS is accepted when it contains no `@import`, no `url()` to another origin, no `expression()` and no `behavior`. It is scoped to the page and shipped inside the snapshot stylesheet, so PAGE-003 and PAGE-013 still hold. Custom header and footer HTML (at most 8KB each) is sanitized on save to an allow-list of elements (`a`, `p`, `span`, `strong`, `em`, `br`, `ul`, `ol`, `li`, `nav`, `img`) and attributes (`href` to https or the page's own paths, `class`, `alt`, `src` to an image uploaded to the page's own origin). No script, event-handler attribute, `style` attribute, form, iframe or external resource survives, so the CSP of PAGE-013 needs no exception. The sanitized markup is rendered into the snapshot, so it is present without script. Acceptance: a settings journey changes every theme field, and the next snapshot shows them. CSS with `@import` or an external `url()` is refused with 400 and the offending rule named. Header HTML containing `<script>`, an `onclick` attribute and an external `<img>` saves with all three removed, and the save response lists each removal. A color pair below 4.5:1 is refused. The page weight check of PAGE-003 passes with custom CSS present. Status: **partial** — `src/core/features/page-settings/service.ts`, `src/core/features/public-snapshot/branding.ts`, `tests/e2e/public-contract.test.mjs`. Name, logo, accent color, timezone, hostname, favicon and footer credit (PAGE-012) ship. Full palette, fonts, layout options and custom CSS do not.

Original Evidence cell: `src/core/features/page-settings/service.ts`, `src/core/features/public-snapshot/branding.ts`, `tests/e2e/public-contract.test.mjs`

Original Gap cell: Name, logo, accent color, timezone, hostname, favicon and footer credit (PAGE-012) ship. Full palette, fonts, layout options and custom CSS do not.

### I18N-001

The owner picks a default language and any additional languages from a shipped set. American English and US Spanish come first, then French, German, Brazilian Portuguese and Japanese. Every fixed string on public and private pages, in feeds, in emails and SMS, and on subscription pages is translated. Times follow PAGE-009 in each locale's format. Each language has its own snapshot under `/<lang>/` with `hreflang` alternates and a visible language switcher. Accept-Language suggests a language through a link and never silently changes what a URL serves. Each subscriber has a language, chosen when subscribing and changeable from SUB-007's page. Subscriber reporting (HIST-007) counts subscribers by language, in its current counts, daily trend and CSV. Acceptance: with English and Spanish enabled, `/es/` renders every fixed string in Spanish, in the initial HTML and without script. A Spanish-language subscriber's email uses the Spanish template. Turning a language off removes its pages from the next snapshot. HIST-007's report and CSV count the English and Spanish subscribers separately. An operator imports subscribers from CSV (email, phone, webhook URL, components, language) through a dry run that counts what would be created, skipped or refused, and writes nothing. Status: **missing**. Released `seed.json → nonGoals` excludes multi-language pages; this clause replaces that exclusion.


Original Gap cell: Released `seed.json → nonGoals` excludes multi-language pages; this clause replaces that exclusion.

### I18N-002

Each update can carry its text in every enabled language. The composer shows each language beside the default, and preview (UPDATE-004) renders each one. When a language has no text, the operator either supplies it or explicitly chooses "publish in the default language for this language", which is recorded on the update. Notifications go out in each subscriber's language. Translation never delays the default-language publication: the operator can publish the default language first and add translations as a correction-free addition, marked "translation added at" on that language's timeline. Acceptance: a publish with English and Spanish text sends Spanish email to Spanish subscribers and English email to the rest. A publish with no Spanish text and no explicit choice is refused with 400, naming the language. Adding the Spanish text later notifies nobody a second time, and NOTIFY-005 still holds. Status: **missing**.


Original Gap cell: Not built.

### COMP-001

A component's public state is exactly one of Operational, Degraded performance, Partially unavailable, Major outage, or Under maintenance. Those states are ordered by severity, most severe first: Major outage, Partially unavailable, Degraded performance, Under maintenance, Operational. Every clause that says "most severe" means this order.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### COMP-002

A component belongs to at most one group. Operators set the order of groups and of components within a group, and the public page renders them in that order.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### COMP-003

Every change to a component's public state appends an entry recording the previous state, the new state, the instant of the change, and the operator or incident that caused it. An entry is never modified or removed; a correction under UPTIME-004 appends a superseding entry rather than altering the one it corrects.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### COMP-004

A component has a note of at most 250 characters, empty by default. When it is not empty it is shown beside that component's state on the public page exactly as entered.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### COMP-005

A component marked internal is absent from the public page, the Atom feed, the widget, and every uptime figure, and never contributes to the overall status.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### COMP-006

Three things claim a state for a component: an unresolved incident, an in-progress maintenance, and an operator's standing claim set outside either. An incident or maintenance claims a state per attached component, chosen when the component is attached. A component's public state is the most severe of the states claimed for it, and Operational when nothing claims it. Resolving an incident, completing a maintenance, attaching or detaching a component, and setting or clearing an operator claim each recompute that component's state by this rule within 10 seconds.

Original Evidence cell: `tests/e2e/app-api.test.mjs`


### COMP-007

Deleting a component removes it and its state history from the public page and from every uptime figure within 10 seconds. Incidents and maintenance that referenced it keep the component's name in their published updates.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### COMP-008

A component can be linked to one or more Uptime monitors, or to a monitor or alert in another tool through its intake source: the presets of INTAKE-006 and INTAKE-008 to INTAKE-012 and INTAKE-014, and the component's automation email address (INTAKE-013). A linked monitor becomes a fourth kind of claimant in COMP-006, beside incidents, maintenance and operators. When an AUTO-001 rule allows it, a confirmed failure claims the state the rule names, and the confirmed recovery releases that claim. Each claim records the monitor or source, the evidence instant and the rule in COMP-003's history. Unknown or stale monitor evidence never claims Operational, and it never releases a claim another claimant holds. Acceptance: an Uptime signed failure for a monitor linked under an "automatic" rule moves the component to the named state on the page within 30 seconds and appends a history entry naming the monitor. The signed recovery releases the claim, while an operator's standing claim on the same component survives. A component whose rule only drafts changes no public state. Status: **missing**. Released COMP-006 names three claimants; the release that ships this clause records COMP-006 as changed.


Original Gap cell: Released COMP-006 names three claimants; the release that ships this clause records COMP-006 as changed.

### COMP-009

Operators create, edit, reorder and delete components and groups in bulk, through a table view and CSV import. Each component has an optional public description (at most 500 characters, plain text), shown on the page behind a disclosure, and a start date from which its uptime is shown (UPTIME-003). Acceptance: a CSV of 50 components with groups and descriptions imports through a dry run that writes nothing, then applies. The page renders the new order, and the descriptions open without script through `<details>`. Status: **done** — `src/core/features/components/catalogue-routes.ts`, `src/core/features/components/ui/catalogue-drawer.tsx`, `tests/e2e/helpers/catalogue-history-flow.mjs`.

Original Evidence cell: `src/core/features/components/catalogue-routes.ts`, `src/core/features/components/ui/catalogue-drawer.tsx`, `tests/e2e/helpers/catalogue-history-flow.mjs`


### COMP-010

A visible component can be marked "show only when not Operational", which is Statuspage's `only_show_if_degraded`. While its public state is Operational it is left out of the page's component list, the widget and the component lists in the feeds, and its uptime figure and daily record are not shown. When any claim gives it another state, it appears in its group within PAGE-007's 10 seconds. It disappears again when its state returns to Operational. Its state history (COMP-003) and uptime (UPTIME-001) are kept throughout, and its state always counts toward the overall status (PAGE-004). Unlike an internal component (COMP-005), it is public whenever it is affected. PAGE-016 serves it with `only_show_if_degraded: true` and lists it only while it is not Operational, as Statuspage does. Imports from Statuspage keep the flag (MOVE-001). Acceptance: a component marked "show only when not Operational" is absent from `/`, `/feed.atom` and `/api/v2/components.json` while Operational. An incident claiming Degraded performance on it makes it appear on all three within 10 seconds, with `only_show_if_degraded: true` in the API. Resolving the incident removes it again. A Statuspage fixture component with `only_show_if_degraded: true` imports with the flag set. Status: **done** — `src/core/features/public-snapshot/component-visibility.ts`, `tests/e2e/helpers/catalogue-history-flow.mjs`, `tests/e2e/statuspage-import.test.mjs`.

Original Evidence cell: `src/core/features/public-snapshot/component-visibility.ts`, `tests/e2e/helpers/catalogue-history-flow.mjs`, `tests/e2e/statuspage-import.test.mjs`


### DEP-001

An operator adds a third-party component from a catalog: AWS, Google Cloud, Microsoft Azure, Cloudflare, Fastly, Vercel, Stripe, GitHub, Twilio, SendGrid, Okta, Auth0, Atlassian, Slack, Zoom, Shopify, Datadog, PagerDuty, OpenAI and Anthropic. They can also add any page that publishes the Statuspage v2 API, an RSS or Atom status feed, or a JSON status endpoint with configured paths. Lamp's scheduled trigger reads each followed vendor at most every 2 minutes, with GET requests to that vendor's public status origin only. It maps the vendor's state for the chosen vendor components onto COMP-001's states through a shown table, and records every vendor change in COMP-003's history, attributed to the vendor feed. Vendor origins are declared in `seed.json → externals`. Every catalog entry ships with a recorded fixture of that vendor's public status format and its mapping table, and `pnpm validate:release` refuses a catalog entry that lacks either. Acceptance: against a recorded Statuspage-format fixture and a recorded AWS Health RSS fixture, a vendor change appears on the vendor component within 4 minutes, and the history entry names the feed. A vendor feed that returns 500 three times shows "vendor status unavailable since" with the time, and never shows Operational. A generated check iterates the whole catalog and, for each of the 20 vendors, maps that vendor's recorded samples for every state its format defines (operational, degraded, outage and maintenance where offered) onto the expected COMP-001 states; removing one vendor's fixture fails `pnpm validate:release`. Status: **missing**.


Original Gap cell: Not built.

### DEP-002

A vendor component is labeled "reported by <vendor>" and links to the vendor's own page. By default it claims nothing on the buyer's own components and does not move the overall status. The owner can mark own components as depending on a vendor component and choose, per dependency, one of three behaviors: show only; draft an incident on the dependent components from a saved "upstream provider" template; or include the vendor component in the overall status rollup (PAGE-004). A vendor recovery never resolves a buyer incident; it is shown in that incident's brief as evidence. Acceptance: with a default dependency, a vendor outage leaves the buyer's components and overall status unchanged. With "draft", it creates one private draft attached to the dependent components and changes no public surface. A vendor recovery adds a brief entry and leaves the draft unresolved. Status: **missing**.


Original Gap cell: Not built.

### DEP-003

Operators can follow a vendor component without showing it publicly; DEP-001 internal vendor components honor COMP-005. A followed vendor's state change sends one operator alert to email, the operator Slack or Teams channel and push (NOTIFY-016), deduplicated by vendor incident, so the team hears about upstream trouble before customers report it. Acceptance: an internal vendor component's outage sends exactly one operator alert per vendor incident, and nothing appears on the public page, feed or API. Status: **missing**.


Original Gap cell: Not built.

### UPTIME-001

For each visible component the page shows the percentage of the reporting window during which the component was not in a downtime state, computed from COMP-003 state history at one-minute resolution and rounded down to two decimal places, so a window containing any downtime never shows 100.00%. The reporting window is 90 days.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### UPTIME-002

*Policy: `uptime.downtime-states.v1`; default: a minute in Major outage or Partially unavailable counts as one downtime minute, a minute in Degraded performance counts as half a downtime minute, and a minute in Under maintenance counts as none.* Degraded performance is not weighted at zero: most published incidents never get worse than it, and discarding them is what makes an uptime figure disagree with the incident history printed beneath it.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### UPTIME-003

A component whose earliest state history entry is later than the start of the reporting window shows uptime computed from that entry, and the page labels the figure with the coverage: elapsed hours and minutes while it covers less than one whole day ("less than 1 minute" below a minute), and whole days from one day onward. A component with no data says No data (owner S4, DIVERGENCE.md "Public page clarity").

Original Evidence cell: `tests/e2e/public-contract.test.mjs`. First-day coverage reads in hours and minutes (`tests/e2e/public-contract.test.mjs`, line 405); whole-day labels apply from one day (`tests/e2e/public-contract.test.mjs`, line 452). Changed in 1.11.0 by the owner's S4 exception (DIVERGENCE.md "Public page clarity"): first-day coverage reads in hours and minutes, and a component with no data says No data; RELEASE.json records the change.


### UPTIME-004

An operator can correct a closed interval of a component's state history, stating the correct state for that interval and a reason. The correction appends to the history per COMP-003, recomputes every uptime figure it affects within 60 seconds, and records the operator, the interval, and the reason in the audit log. A request without a reason is rejected with 400.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### UPTIME-005

Beside the uptime figures the page names each state's weight under UPTIME-002 and the length of the window under UPTIME-001, in text present in the initial HTML. Because UPDATE-001 refuses to publish an update that claims no component, every published incident moves these figures; none of the incident history printed on the same page is invisible to them.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### UPTIME-006

The page shows one mark per day of the reporting window for each visible component. A day containing any downtime minute is labeled with the number of downtime minutes in that day. A day before the component's earliest state history entry is rendered as having no data and is visually distinct from a day with no downtime.

Original Evidence cell: `tests/e2e/public-contract.test.mjs`


### UPTIME-007

For a component linked to an Uptime monitor (COMP-008), the owner chooses what the page shows: the claimed uptime of UPTIME-001, measured availability from the monitor's scheduled evidence, or both side by side. Measured figures are labeled with their source and method. Minutes with no fresh evidence (Uptime's Unknown) are shown as no data and are never counted as up. The daily record of UPTIME-006 marks each day's measured downtime minutes. Corrections under UPTIME-004 apply only to claimed figures; measured evidence is never rewritten. Acceptance: an imported 90-day Uptime evidence fixture with one 30-minute outage and one 2-hour Unknown gap renders a measured figure that excludes the gap from the denominator. The gap is labeled as no data, and the claimed figure beside it is unchanged. Status: **missing**.


Original Gap cell: Not built.

### UPTIME-008

Up to 10 public metrics, such as response time per region, error rate or queue depth, can be shown on the page as charts per component, as Statuspage system metrics do. They are fed by Uptime timings, by pulls from Datadog, New Relic, Pingdom or a Prometheus-compatible query endpoint using a read-only key the owner supplies, or by pushes through the management API (API-001). Lamp stores only aggregated points (1-minute for the last day, hourly for 30 days, daily for 90 days) and renders each chart as inline SVG in the snapshot with a text summary, so it works without script. A source that stops reporting shows a gap labeled with when data stopped, never an interpolated line. Acceptance: a pushed metric series renders in the next snapshot. A Datadog query fixture fills a chart. A 20-minute gap renders as a labeled gap. Page weight stays within PAGE-003 with 10 charts. Status: **done** — `src/core/features/metrics/`, migration `migrations/core/0062_public_metrics.sql` (inventoried in RELEASE.json 1.11.0). `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow, called by the existing INTAKE-014 INTAKE-011 INTAKE-009 case in `tests/e2e/channels-and-presets.test.mjs`, notifications shard) asserts a pushed 160 ms series in the next public snapshot; sealed read-only Datadog, New Relic, Pingdom and Prometheus query fixtures fill inline charts with 42, 87, 60 and 12.5 ms; authenticated paired Uptime timing fills 123 ms, while a wrong signature or absent timing adds no point. A 20-minute gap has two disconnected SVG paths and a stopped/resumed timestamp label; a source that stays silent has its last-report timestamp label. `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow) asserts weighted hourly and daily sums and sample counts, retention just inside and outside the 1-day minute, 30-day hourly and 90-day daily boundaries, and expiry beyond 90 days. Hourly and daily history is stored; the public inline chart displays only the last 24 hours. Seven populated charts render with script disabled at 1440/390; enabled-script axe, overflow and hydration checks pass. `tests/e2e/helpers/metric-weight-flow.mjs` (tenMetricWeightFixture, called by PAGE-013 PAGE-014 PAGE-008 PAGE-009 PAGE-003 in `tests/e2e/public-contract.test.mjs`, public shard) pushes ten 1,440-point series beside 200 populated components, refuses an eleventh without insertion, and retains PAGE-003's 50 KiB gzip bound across default, calm, uptime and regions templates. The original browser check retains the four-request initial asset bound. `tests/e2e/helpers/metrics-browser-flow.mjs` (metricsBrowserFlow in the same notifications registration) proves all six feed setups and native versioned-push routing with an anonymous 401, ordinary-edit autosave, sealed-key redaction after reload including Prometheus and the Datadog application-key field, and no clipping, overflow, serious axe finding or hydration mismatch at 1440/390 in component settings. `tests/auth-adoption/portability.test.mjs` (native rer archive, ownership-authority shard) preserves minute, hourly and daily aggregate sums and sample counts and requires query-key reconnect after restore without carrying plaintext or ciphertext. `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow, same notifications case) issues a metrics:write management token and pushes the 160 ms series through the versioned metrics-points management endpoint without an operator cookie; it asserts the next public snapshot, token/issuer audit attribution, hash-only storage, last-used time, a no-scope 403 with no sample/audit/usage change, and immediate revoked-token 401 with no such changes. Additive migration `migrations/core/0063_management_metric_tokens.sql` is inventoried in RELEASE.json. The native archive journey preserves token metadata but excludes bearer/hash authority and refuses the restored old bearer. Both ct retention and token-push repairs are proposals pending judgment; API-001 remains partial. Proposal pending ct's judge.

Original Evidence cell: `src/core/features/metrics/`, migration `migrations/core/0062_public_metrics.sql` (inventoried in RELEASE.json 1.11.0). `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow, called by the existing INTAKE-014 INTAKE-011 INTAKE-009 case in `tests/e2e/channels-and-presets.test.mjs`, notifications shard) asserts a pushed 160 ms series in the next public snapshot; sealed read-only Datadog, New Relic, Pingdom and Prometheus query fixtures fill inline charts with 42, 87, 60 and 12.5 ms; authenticated paired Uptime timing fills 123 ms, while a wrong signature or absent timing adds no point. A 20-minute gap has two disconnected SVG paths and a stopped/resumed timestamp label; a source that stays silent has its last-report timestamp label. `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow) asserts weighted hourly and daily sums and sample counts, retention just inside and outside the 1-day minute, 30-day hourly and 90-day daily boundaries, and expiry beyond 90 days. Hourly and daily history is stored; the public inline chart displays only the last 24 hours. Seven populated charts render with script disabled at 1440/390; enabled-script axe, overflow and hydration checks pass. `tests/e2e/helpers/metric-weight-flow.mjs` (tenMetricWeightFixture, called by PAGE-013 PAGE-014 PAGE-008 PAGE-009 PAGE-003 in `tests/e2e/public-contract.test.mjs`, public shard) pushes ten 1,440-point series beside 200 populated components, refuses an eleventh without insertion, and retains PAGE-003's 50 KiB gzip bound across default, calm, uptime and regions templates. The original browser check retains the four-request initial asset bound. `tests/e2e/helpers/metrics-browser-flow.mjs` (metricsBrowserFlow in the same notifications registration) proves all six feed setups and native versioned-push routing with an anonymous 401, ordinary-edit autosave, sealed-key redaction after reload including Prometheus and the Datadog application-key field, and no clipping, overflow, serious axe finding or hydration mismatch at 1440/390 in component settings. `tests/auth-adoption/portability.test.mjs` (native rer archive, ownership-authority shard) preserves minute, hourly and daily aggregate sums and sample counts and requires query-key reconnect after restore without carrying plaintext or ciphertext. `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow, same notifications case) issues a metrics:write management token and pushes the 160 ms series through the versioned metrics-points management endpoint without an operator cookie; it asserts the next public snapshot, token/issuer audit attribution, hash-only storage, last-used time, a no-scope 403 with no sample/audit/usage change, and immediate revoked-token 401 with no such changes. Additive migration `migrations/core/0063_management_metric_tokens.sql` is inventoried in RELEASE.json. The native archive journey preserves token metadata but excludes bearer/hash authority and refuses the restored old bearer. Both ct retention and token-push repairs are proposals pending judgment; API-001 remains partial. Proposal pending ct's judge.


### UPTIME-009

Operators download, per component and for any month or quarter, an availability report with claimed and (where linked) measured uptime, every incident and maintenance that affected it, and total downtime minutes, as CSV and PDF. The report can be shared with one audience (AUD-003) on its private page. Customers with contractual SLAs then get the same numbers the page shows. Acceptance: the report for a fixture month equals the page's figures for the same window to two decimal places, and lists every incident whose claims fall in that window. **Current evidence and future obligations (20 October 2026, owner L10):** every current component has operator-only CSV/PDF exports for calendar months and quarters in the configured page timezone, with the same aggregate state-history, correction and weighting policy as the public page. Bounds are start-inclusive/end-exclusive; current periods count elapsed tracked time, future periods and absent history say No data. Configured tracking dates retain the page's timezone. Total minutes are labeled weighted downtime; maintenance's zero weight follows the page, while all overlapping scheduled/canceled/completed windows retain their state labels. Incident membership follows retained component claim intervals, including claims masked by a higher-severity incident; older imported incidents use their retained public attachments/history. There is no linked measured uptime yet: UPTIME-007/COMP-008 must add measured figures to these exports before that evidence ships. AUD-003 must add sharing on the selected audience's private page before audience sharing ships; the operator download does not claim private-page sharing today. Status: **done** — `src/core/features/availability-reports/`, `src/core/features/public-snapshot/uptime.ts`, UPTIME-009 in `tests/e2e/publishing-contract.test.mjs`, `tests/e2e/helpers/availability-report-flow.mjs` and `tests/e2e/helpers/availability-report-browser-flow.mjs`. Month/quarter bounds, weighted overlap/correction/maintenance parity, complete incident membership, no-data coverage, authenticated CSV/PDF downloads and 1440/390 operator journeys are exercised.

Original Evidence cell: `src/core/features/availability-reports/`, `src/core/features/public-snapshot/uptime.ts`, `tests/e2e/publishing-contract.test.mjs`, `tests/e2e/helpers/availability-report-flow.mjs`, `tests/e2e/helpers/availability-report-browser-flow.mjs`



### INCIDENT-001 prior Status evidence

`tests/e2e/publishing-browser.test.mjs`, `tests/e2e/publishing-contract.test.mjs`

### INCIDENT-002 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### INCIDENT-003 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`, `tests/reference-storage/references.test.mjs`

### INCIDENT-004 prior Status evidence

`tests/e2e/publishing-browser.test.mjs`, `tests/e2e/publishing-contract.test.mjs`

### INCIDENT-005 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### INCIDENT-006 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### INCIDENT-007 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### INCIDENT-009 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### INCIDENT-008 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### INCIDENT-010 prior Status evidence

`tests/e2e/update-reminders.test.mjs`

### INCIDENT-011 prior evidence

Status: **partial** — `src/core/features/incidents/communication-owner.repository.ts`:7, `src/core/features/incidents/reminders.ts`:24, `tests/e2e/update-reminders.test.mjs`:79, `tests/e2e/helpers/communication-owner-flow.mjs`:7. An unresolved incident defaults to its opener as communication owner; private take-over and active-operator reassignment doors write an attributed audit entry atomically and refuse resolved incidents. Owner-only due/overdue email, one escalation per commitment at ten minutes overdue, and unowned fallback to every active operator ship; every operator has publish rights until TEAM-004. Overview and the composer show ownership privately, with takeover/reassignment and unowned journeys at 1440/390. The registered reminder journey covers owner movement, escalation, unowned fallback, audit JSON/CSV and public/email-renderer privacy. `tests/e2e/helpers/operator-alerts-flow.mjs`, loaded by the same registered owner-reminders journey in push Verify’s notifications shard, now proves the overdue reminder reaches an explicitly opted-in operator Slack or Teams channel once with its incident reference and operator-app link. Gap: push (MOBILE-002) and Oncall's current on-call responder (INTAKE-012) remain unbuilt. The seed policy inventory registration is held by uip; the policy is replaceable through the typed extension mount without editing that held file.

### INCIDENT-011 prior Status evidence

`src/core/features/incidents/communication-owner.repository.ts`:7, `src/core/features/incidents/reminders.ts`:24, `tests/e2e/update-reminders.test.mjs`:79, `tests/e2e/helpers/communication-owner-flow.mjs`:7 `tests/e2e/helpers/operator-alerts-flow.mjs`, loaded by the same registered owner-reminders journey in push Verify’s notifications shard, now proves the overdue reminder reaches an explicitly opted-in operator Slack or Teams channel once with its incident reference and operator-app link.

### INCIDENT-011 prior Gap

An unresolved incident defaults to its opener as communication owner; private take-over and active-operator reassignment doors write an attributed audit entry atomically and refuse resolved incidents. Owner-only due/overdue email, one escalation per commitment at ten minutes overdue, and unowned fallback to every active operator ship; every operator has publish rights until TEAM-004. Overview and the composer show ownership privately, with takeover/reassignment and unowned journeys at 1440/390. The registered reminder journey covers owner movement, escalation, unowned fallback, audit JSON/CSV and public/email-renderer privacy. Gap: push (MOBILE-002) and Oncall's current on-call responder (INTAKE-012) remain unbuilt. The seed policy inventory registration is held by uip; the policy is replaceable through the typed extension mount without editing that held file.

### INCIDENT-012 prior evidence

Status: **done** — `tests/e2e/app-api.test.mjs` (COMP-006 UPDATE-004 PAGE-012 INCIDENT-012 — Component claims, saved drafts, settings and operator records), loading `tests/chat-desk/flow.mjs` (chatDeskFlow, chatDeskNativeFlow) in push Verify’s api shard, proves signed Slack and Teams private drafts, shared preview, explicit attributed publication and component-history changes, invalid signatures/audiences, and refusal of formerly linked actors after owner authority is revoked without any incident, draft, update or audit creation. `tests/e2e/channels-and-presets.test.mjs` (SUB-014 NOTIFY-011 NOTIFY-012 UPDATE-013 — Private channels deliver the selected publication once with literal text and punctuated links) loads `tests/e2e/helpers/chat-links-browser-flow.mjs` in notifications: the signed-in Settings control mints, links once through signed Slack and removes links at 1440/390, with axe, overflow and hydration assertions. `tests/auth-adoption/portability.test.mjs` (ACCESS-001 INTAKE-009 native rer archive restores owner continuity and subscriber authority without restoring sessions, provider approval or a sealed PagerDuty key), loaded by ownership-authority, asserts archive-policy exclusions of chat_link_codes, chat_previews and chat_requests, retains durable chat_links, and advances only its Date clock past the original ten-minute lifetime before an actual signed Slack request with the old code returns 409 and creates no temporary authority. Until TEAM-004, linked active operators act as owners under TEAM-001. No live workspace or tenant acceptance is claimed. Additional push-Verify evidence for the four ct findings: `tests/e2e/app-api.test.mjs` (COMP-006 UPDATE-004 PAGE-012 INCIDENT-012 — Component claims, saved drafts, settings and operator records), loading `tests/chat-desk/flow.mjs` (chatDeskNativeFlow) in the api shard, (1) obtains the generated Slack composer and Teams message-extension card and drives their exposed action ids, values and component choices through open, save, preview and publish; asserts each visible card contains UPDATE-004's public heading, lifecycle and every field plus the shared renderer's email subject and complete plain-text preview, (2) asserts both Teams-attached component identities and Major outage claims in the staged draft and published incident, (3) asserts unlinked Slack and Entra actors leave incidents, incident_drafts, incident_updates and audit_entries unchanged, and (4) asserts the initial Major outage claim and exactly one new Major outage → Degraded performance history entry, matching the incident, publication time and immutable component transition of the returned published update.

### INCIDENT-012 prior Status evidence

`tests/e2e/app-api.test.mjs` (COMP-006 UPDATE-004 PAGE-012 INCIDENT-012 — Component claims, saved drafts, settings and operator records), loading `tests/chat-desk/flow.mjs` (chatDeskFlow, chatDeskNativeFlow) in push Verify’s api shard, proves signed Slack and Teams private drafts, shared preview, explicit attributed publication and component-history changes, invalid signatures/audiences, and refusal of formerly linked actors after owner authority is revoked without any incident, draft, update or audit creation. `tests/e2e/channels-and-presets.test.mjs` (SUB-014 NOTIFY-011 NOTIFY-012 UPDATE-013 — Private channels deliver the selected publication once with literal text and punctuated links) loads `tests/e2e/helpers/chat-links-browser-flow.mjs` in notifications: the signed-in Settings control mints, links once through signed Slack and removes links at 1440/390, with axe, overflow and hydration assertions. `tests/auth-adoption/portability.test.mjs` (ACCESS-001 INTAKE-009 native rer archive restores owner continuity and subscriber authority without restoring sessions, provider approval or a sealed PagerDuty key), loaded by ownership-authority, asserts archive-policy exclusions of chat_link_codes, chat_previews and chat_requests, retains durable chat_links, and advances only its Date clock past the original ten-minute lifetime before an actual signed Slack request with the old code returns 409 and creates no temporary authority. Until TEAM-004, linked active operators act as owners under TEAM-001. No live workspace or tenant acceptance is claimed. Additional push-Verify evidence for the four ct findings: `tests/e2e/app-api.test.mjs` (COMP-006 UPDATE-004 PAGE-012 INCIDENT-012 — Component claims, saved drafts, settings and operator records), loading `tests/chat-desk/flow.mjs` (chatDeskNativeFlow) in the api shard, (1) obtains the generated Slack composer and Teams message-extension card and drives their exposed action ids, values and component choices through open, save, preview and publish; asserts each visible card contains UPDATE-004's public heading, lifecycle and every field plus the shared renderer's email subject and complete plain-text preview, (2) asserts both Teams-attached component identities and Major outage claims in the staged draft and published incident, (3) asserts unlinked Slack and Entra actors leave incidents, incident_drafts, incident_updates and audit_entries unchanged, and (4) asserts the initial Major outage claim and exactly one new Major outage → Degraded performance history entry, matching the incident, publication time and immutable component transition of the returned published update.

### INCIDENT-013 prior evidence

Status: **done** — `src/core/features/incident-impact/`, `migrations/core/0031_incident_impact.sql`, `tests/e2e/helpers/incident-impact-flow.mjs`. Operators set or clear an attributed impact independently of claims; public snapshots, APIs and committed notifications carry it while component states and uptime remain claim-derived.

### INCIDENT-013 prior Status evidence

`src/core/features/incident-impact/`, `migrations/core/0031_incident_impact.sql`, `tests/e2e/helpers/incident-impact-flow.mjs`

### INCIDENT-013 prior Gap

Operators set or clear an attributed impact independently of claims; public snapshots, APIs and committed notifications carry it while component states and uptime remain claim-derived.

### UPDATE-001 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`, `tests/reference-storage/incident-publishing.test.mjs`, `tests/reference-storage/migration.test.mjs`. Changed in 1.10.0 with UPDATE-013: a bare https:// URL in any field becomes a link, nothing else is interpreted; RELEASE.json records the change.

### UPDATE-002 prior Status evidence

`tests/e2e/publishing-browser.test.mjs`, `tests/e2e/publishing-contract.test.mjs`. Changed in 1.10.0 with UPDATE-013: every surface renders the same links from the shared renderer; RELEASE.json records the change.

### UPDATE-003 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### UPDATE-004 prior Status evidence

`tests/e2e/app-api.test.mjs`

### UPDATE-005 prior Status evidence

`tests/e2e/publishing-browser.test.mjs`, `tests/e2e/publishing-contract.test.mjs`

### UPDATE-006 prior Status evidence

`tests/e2e/publishing-browser.test.mjs`, `tests/e2e/publishing-contract.test.mjs`

### UPDATE-007 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### UPDATE-008 prior Status evidence

`tests/e2e/delivery-contract.test.mjs`, `tests/e2e/publishing-contract.test.mjs`

### UPDATE-009 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### UPDATE-010 prior evidence

Status: **missing**.

### UPDATE-010 prior Gap

Not built.

### UPDATE-011 prior evidence

Status: **done** — `src/core/features/incidents/wording-checks.ts`, `tests/e2e/publishing-contract.test.mjs`. Deterministic per-field findings name six rules, respect saved owner terms and length, can be dismissed, and never block publish.

### UPDATE-011 prior Status evidence

`src/core/features/incidents/wording-checks.ts`, `tests/e2e/publishing-contract.test.mjs`

### UPDATE-011 prior Gap

Deterministic per-field findings name six rules, respect saved owner terms and length, can be dismissed, and never block publish.

### UPDATE-012 prior evidence

Status: **partial** — `migrations/core/0027_update_component_changes.sql`, `src/core/features/incidents/publication-repository.ts`, `tests/e2e/helpers/review-update-flow.mjs`. Native drafts stage state changes, attachments and releases; review, scheduling and templates keep the choices. One transaction publishes claims, aggregate history, immutable timeline changes and recipients; mail and signed webhooks retain the published changes after later recovery. Gap: management-token and Statuspage write APIs, automation, chat desks, SMS and component-only/Statuspage webhook subscriptions are not built. The acceptance's two overlap cases (one Major outage → Partially unavailable entry beside a Partially unavailable claimant; none while another claimant holds Major outage) have no named journey yet; history is written from the aggregate state.

### UPDATE-012 prior Status evidence

`migrations/core/0027_update_component_changes.sql`, `src/core/features/incidents/publication-repository.ts`, `tests/e2e/helpers/review-update-flow.mjs`

### UPDATE-012 prior Gap

Native drafts stage state changes, attachments and releases; review, scheduling and templates keep the choices. One transaction publishes claims, aggregate history, immutable timeline changes and recipients; mail and signed webhooks retain the published changes after later recovery. Gap: management-token and Statuspage write APIs, automation, chat desks, SMS and component-only/Statuspage webhook subscriptions are not built. The acceptance's two overlap cases (one Major outage → Partially unavailable entry beside a Partially unavailable claimant; none while another claimant holds Major outage) have no named journey yet; history is written from the aggregate state.

### UPDATE-013 prior evidence

Status: **done** — `src/core/shared/update-links.ts`, `src/core/features/channels/slack-message.ts`, `src/core/features/channels/messages.ts`, `src/core/features/incidents/wording-checks.ts`, `tests/e2e/helpers/update-link-evidence.mjs`, `tests/e2e/publishing-contract.test.mjs`, `tests/e2e/helpers/review-update-flow.mjs`, `tests/e2e/channels-and-presets.test.mjs`, `tests/resolve-composer/linked-update-flow.mjs`.

### UPDATE-013 prior Status evidence

`src/core/shared/update-links.ts`, `src/core/features/channels/slack-message.ts`, `src/core/features/channels/messages.ts`, `src/core/features/incidents/wording-checks.ts`, `tests/e2e/helpers/update-link-evidence.mjs`, `tests/e2e/publishing-contract.test.mjs`, `tests/e2e/helpers/review-update-flow.mjs`, `tests/e2e/channels-and-presets.test.mjs`, `tests/resolve-composer/linked-update-flow.mjs`

### UPDATE-013 prior Gap

Current evidence and future obligations (21 October 2026): every presently built channel carries bare https:// URLs as UPDATE-013 states. Each is proven on the candidate through its public door with See https://help.example.com/kb/123., the same URL before , and inside (…), http://example.com/x, data:text/html,x, javascript:alert(1), <a href="https://x.test">x</a>, https://db-prod-3.internal/x and https://10.0.0.5/x. Page GET /, incident permalinks and history, with script on and off at 1440 and 390 pixels (native Worker and real browser): each link is <a href="<url>" rel="nofollow noopener ugc"> showing its own URL, ., , and ) stay outside it, the other schemes and the markup are escaped literal text, and PAGE-013's CSP is unchanged. Atom and RSS, including /history.atom, /history.rss and component feeds (native): well-formed, entries carry the same escaped anchors and non-HTTPS input stays literal. Notification email (the real SendGrid adapter at a recorded network edge): the HTML part links each URL directly with the URL as its text, the text part carries the bare URL, no redirect or tracking host appears, and the provider request disables click, open and analytics tracking. Operator Slack channel posts (NOTIFY-012, the real adapter at a recorded network edge): <https://help.example.com/kb/123> then ., never Slack's labelled-link form, with javascript: and markup Slack-escaped and literal. Operator Teams channel posts (NOTIFY-012, the real adapter at a recorded Workflows edge): Adaptive Card links whose visible text is the URL, punctuation outside them, and no link for the other schemes or the markup. Webhook subscribers (SUB-009, native controlled receiver: tests/e2e/helpers/review-update-flow.mjs:92 and :94-100, called at tests/e2e/publishing-contract.test.mjs:432 within the test at :394): a Lamp-format endpoint receives every update field byte-for-byte unchanged and its signature verifies over the exact body; a subscriber that registered a Slack incoming-webhook URL receives Slack's message form, whose signature verifies over the exact body the same way, whose text carries each bare https:// URL as <url>, never Slack's labelled-link form, with markup and the other schemes Slack-escaped and literal, and whose rich-text link elements show their own URL while every field reassembles unchanged. This is native controlled-receiver evidence, not Slack acceptance. UPDATE-011's composer (native browser): https://db-prod-3.internal/x raises the Internal hostname finding and https://10.0.0.5/x the IP address finding, each dismissible, and publish succeeds. The Slack and Teams evidence is real adapters against recorded network-edge fixtures; no live Slack or Teams provider acceptance is claimed, and a single 20 October 2026 live Slack readback kept outside the source tree is not counted as provider acceptance. Unbuilt channels carry this clause in their own text: SUB-013 and NOTIFY-014 for SMS, SUB-018 for Statuspage-format webhooks, SUB-014 for Slack-app subscriptions, SUB-015 for subscriber Teams subscriptions, and MAINT-009 for maintenance wording. Their provider-sandbox acceptance stays with those clauses. Release obligations: 1.10.0, the release that ships this clause, records UPDATE-001 and UPDATE-002 as changed in RELEASE.json. Mail-provider received-message proof belongs to ACCEPTANCE.md's release gate, "Authorized mail-provider acceptance, signed delivery events and received-message evidence for DKIM unsubscribe-header coverage and no tracking." 1.10.0's received-message evidence is recorded outside the source tree with its release evidence; this clause claims no mail-provider acceptance. A built channel that later renders a link wrongly returns this clause to partial.

### MAINT-001 prior Status evidence

`tests/e2e/intake-references.test.mjs`, `tests/e2e/publishing-contract.test.mjs`, `tests/reference-storage/references.test.mjs`

### MAINT-002 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### MAINT-003 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### MAINT-004 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### MAINT-005 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### MAINT-006 prior Status evidence

`tests/e2e/publishing-contract.test.mjs`

### MAINT-007 prior evidence

Status: **done** — `tests/e2e/publishing-contract.test.mjs` (Per-window automation, scheduled transitions, notices, extension and cancellation), `tests/e2e/helpers/maintenance-calendar-flow.mjs` (maintenanceCalendarFlow), `tests/e2e/helpers/accessibility-subscription-flow.mjs`. The public retained /maintenance.ics response parses with Mozilla ical.js 2.2.1 as RFC 5545, uses CRLF and UTF-8 folding, and excludes internal-only maintenance and internal component names. Rescheduling keeps UID, raises SEQUENCE and changes the event window; cancellation yields STATUS:CANCELLED. Scheduled and in-progress events remain available; completed windows leave the feed. The public footer's Maintenance calendar link is proven at 1440/390. Wording is carried by MAINT-009 and calendar-client/email attachments by MISSING MAINT-010. Additional push-Verify evidence: `tests/e2e/helpers/maintenance-calendar-flow.mjs` (emptyMaintenanceCalendarFlow, called by publishing-contract setup before any maintenance exists) strictly checks the empty public /maintenance.ics response for CRLF, VERSION, PRODID and a UTC VTIMEZONE component. The same strict validator requires UID and DTSTAMP on every VEVENT in maintenanceCalendarFlow. Repair proposal: `tests/e2e/helpers/maintenance-calendar-flow.mjs` (emptyMaintenanceCalendarFlow, loaded by the existing MAINT-007 Per-window automation case in `tests/e2e/publishing-contract.test.mjs`, publishing shard) asserts the actual empty /maintenance.ics response has TZID Etc/UTC, STANDARD/DAYLIGHT observance, DTSTART, +0000 TZOFFSETFROM and TZOFFSETTO, with balanced BEGIN/END boundaries. Each VTIMEZONE in both empty and populated feeds must have those required properties. Negative assertions reject component-free calendars, missing TZID, missing observance, missing DTSTART, either missing offset and mismatched observance boundaries with the specific reason. maintenanceCalendarFlow retains the UID/SEQUENCE reschedule and STATUS:CANCELLED assertions.

### MAINT-007 prior Status evidence

`tests/e2e/publishing-contract.test.mjs` (Per-window automation, scheduled transitions, notices, extension and cancellation), `tests/e2e/helpers/maintenance-calendar-flow.mjs` (maintenanceCalendarFlow), `tests/e2e/helpers/accessibility-subscription-flow.mjs`. The public retained /maintenance.ics response parses with Mozilla ical.js 2.2.1 as RFC 5545, uses CRLF and UTF-8 folding, and excludes internal-only maintenance and internal component names. Rescheduling keeps UID, raises SEQUENCE and changes the event window; cancellation yields STATUS:CANCELLED. Scheduled and in-progress events remain available; completed windows leave the feed. The public footer's Maintenance calendar link is proven at 1440/390. Wording is carried by MAINT-009 and calendar-client/email attachments by MISSING MAINT-010.  Additional push-Verify evidence: `tests/e2e/helpers/maintenance-calendar-flow.mjs` (emptyMaintenanceCalendarFlow, called by publishing-contract setup before any maintenance exists) strictly checks the empty public /maintenance.ics response for CRLF, VERSION, PRODID and a UTC VTIMEZONE component. The same strict validator requires UID and DTSTAMP on every VEVENT in maintenanceCalendarFlow. Repair proposal: `tests/e2e/helpers/maintenance-calendar-flow.mjs` (emptyMaintenanceCalendarFlow, loaded by the existing MAINT-007 Per-window automation case in `tests/e2e/publishing-contract.test.mjs`, publishing shard) asserts the actual empty /maintenance.ics response has TZID Etc/UTC, STANDARD/DAYLIGHT observance, DTSTART, +0000 TZOFFSETFROM and TZOFFSETTO, with balanced BEGIN/END boundaries. Each VTIMEZONE in both empty and populated feeds must have those required properties. Negative assertions reject component-free calendars, missing TZID, missing observance, missing DTSTART, either missing offset and mismatched observance boundaries with the specific reason. maintenanceCalendarFlow retains the UID/SEQUENCE reschedule and STATUS:CANCELLED assertions.

### MAINT-008 prior evidence

Status: **missing**.

### MAINT-008 prior Gap

Not built.

### MAINT-009 prior evidence

Status: **partial** — `tests/e2e/maintenance-request-mail.test.mjs` (required maintenance wording reaches scheduled, reminder and start mail without duplicate dispatch), `tests/e2e/maintenance-timezone.test.mjs` (Native maintenance editing preserves zones and daylight saving and persists window automation choices), `tests/e2e/publishing-contract.test.mjs` (Per-window automation, scheduled transitions, notices, extension and cancellation) and `scripts/test-owner-migrations.mjs`. New native windows require affected-audience and customer-impact statements of at most 250 characters each; existing window-update doors edit the pair atomically and preserve omitted wording. Scheduled, 24-hour reminder and start emails carry both statements beside the window through shared UPDATE-002 wording and existing link rendering. Each notice freezes its wording; legacy windows remain title-only without backfill. Existing automation switches, Settings defaults, transition guards, start-due and overrun behavior remain proven. Create, scheduled-window and in-progress window editors pass axe, overflow and hydration checks at 1440/390. RELEASE.json records MAINT-001, MAINT-002, MAINT-004 and MAINT-005 as changed with the precise new-window wording scope; legacy timing and overrun semantics are unchanged. Gap: Optional what-still-works and details wording; wording drafts and previews; calendar wording and proof of non-email wording surfaces; Updates during the window; Every door; Verifying; imported Statuspage automation and message mapping; NOTIFY-016 push remain unbuilt or unproven.

### MAINT-009 prior Status evidence

`tests/e2e/maintenance-request-mail.test.mjs` (required maintenance wording reaches scheduled, reminder and start mail without duplicate dispatch), `tests/e2e/maintenance-timezone.test.mjs` (Native maintenance editing preserves zones and daylight saving and persists window automation choices), `tests/e2e/publishing-contract.test.mjs` (Per-window automation, scheduled transitions, notices, extension and cancellation) and `scripts/test-owner-migrations.mjs`. New native windows require affected-audience and customer-impact statements of at most 250 characters each; existing window-update doors edit the pair atomically and preserve omitted wording. Scheduled, 24-hour reminder and start emails carry both statements beside the window through shared UPDATE-002 wording and existing link rendering. Each notice freezes its wording; legacy windows remain title-only without backfill. Existing automation switches, Settings defaults, transition guards, start-due and overrun behavior remain proven. Create, scheduled-window and in-progress window editors pass axe, overflow and hydration checks at 1440/390. RELEASE.json records MAINT-001, MAINT-002, MAINT-004 and MAINT-005 as changed with the precise new-window wording scope; legacy timing and overrun semantics are unchanged.

### MAINT-009 prior Gap

Optional what-still-works and details wording; wording drafts and previews; calendar wording and proof of non-email wording surfaces; Updates during the window; Every door; Verifying; imported Statuspage automation and message mapping; NOTIFY-016 push remain unbuilt or unproven.

### MAINT-010 prior evidence

Status: **missing**.

### MAINT-010 prior Gap

Calendar-client use and maintenance-email .ics attachments carved from MAINT-007; not built.

### SUB-013 previous evidence and status

Status: **partial** — `tests/e2e/delivery-contract.test.mjs` (Attributed operator additions, confirmed component scope, private management and opt-out, delivery shard), loading `tests/e2e/helpers/sms-subscriber-flow.mjs` (smsSubscriberFlow) and `tests/e2e/helpers/sms-browser-runtime.mjs` / `tests/e2e/helpers/sms-browser-flow.mjs` (smsBrowserFlow). At the synthetic Twilio HTTP edge, the native public form admits US/Canada E.164 numbers, rejects malformed and disabled-country numbers including non-US/Canada NANP numbers, and admits an owner-enabled country. Repeated opt-ins send one text per number per 24 hours naming the page, frequency, rates and HELP/STOP. Unsigned and wrong-signature replies return 401 without mutations or sends; signed YES records number, actual consent time, page and exact wording once. STOP, UNSUBSCRIBE, CANCEL, END and QUIT each deactivate immediately with one confirmation, including replay deduplication; HELP carries the page and support contact. A selected active number receives one publish, unconfirmed numbers receive only their opt-in, unrelated components send nothing and the next publication after STOP records suppression. Incident, maintenance and report SMS carry intact HTTPS URLs with punctuation outside, literal non-HTTPS schemes, no provider shortening/tracking fields and a complete permanent public link; an overlength update stays within two segments without a partial URL. Mixed email/phone/webhook CSV preview returns created/skipped/refused counts with no writes or sends; operator Add preserves phone components and sends one opt-in. Native browser assertions cover subscribe, Add, country Settings and the SMS composer control with axe, overflow, hydration and full-label checks at 1440/390. `tests/auth-adoption/upgrade.test.mjs` preserves populated 0064 subscriber/token/delivery history through additive `migrations/core/0065_sms_subscriptions.sql`; `tests/e2e/export-import.test.mjs` retains the six durable SMS tables; `tests/e2e/subscriber-erasure.test.mjs` erases SMS consent, replay authority and provider identifiers while preserving another subscriber. `tests/e2e/helpers/subscriber-add-flow.mjs` additionally proves that without provider configuration a valid public phone request returns 503 with no subscriber creation or fallback mail. Optional Twilio environment fields are labelled in setup and declared in seed.json; its nonGoals stay unchanged. Partial proposal, uncounted pending ct judgment. Gap: Twilio test-account receipt pending (held-key Mac run); released seed.json nonGoals SMS exclusion is removed by the release that ships the full clause; page names or support contacts whose complete carrier wording exceeds two segments are refused rather than truncated.

### SUB-014 previous evidence and status

Status: **done** — `tests/e2e/channels-and-presets.test.mjs` (SUB-014 NOTIFY-011 NOTIFY-012 UPDATE-013 — Private channels deliver the selected publication once with literal text and punctuated links, notifications shard), loading `tests/e2e/helpers/self-serve-chat-flow.mjs` (selfServeChatFlow) and `tests/e2e/slack-subscriptions-helper.mjs` (prepareSlackSubscription, removeSlackSubscription, verifySlackPublication). The recorded synthetic provider-edge request and response in `tests/fixtures/slack-subscriptions/oauth-exchange.json` are matched at the real Slack OAuth adapter: POST, client, code and callback path; the public Get updates in Slack control requests only incoming-webhook, selects components and completes cookie-free hashed-state installation at 1440/390. The active subscription receives the next eligible publish, and its webhook is stored encrypted in the existing subscriber-owned Slack kind from additive migration `migrations/core/0056_subscriber_channels_preferences.sql`. The signed app_uninstalled payload in `tests/fixtures/slack-subscriptions/events.json`, using its test signing secret, deactivates the subscription with that reason; selfServeChatFlow asserts the next publication skips it. verifySlackPublication asserts See <https://help.example.com/kb/123>. with punctuation outside the URL. The recorded tokens_revoked payload also deactivates and suppresses the next publish; a channel_is_archived edge reply deactivates with that reason and later publication skips it. Continuation and callback axe, overflow and script-error checks pass at both widths. `tests/e2e/update-reminders.test.mjs` (INCIDENT-010 — INCIDENT-011 NOTIFY-016 AGENT-002 AUTO-003 owner reminders, durable follow-ups, reasoned failure dismissal and Queue recovery follow the original commitment) consumes the same OAuth reply and preserves the separation of public subscriptions from private operator alerts. These are recorded synthetic edge fixtures; no live Slack install or provider acceptance is claimed. Completion is a proposal pending ct judgment.

### SUB-015 previous evidence and status

Status: **done** — Synthetic Workflows network-edge proof: `tests/e2e/channels-and-presets.test.mjs` (SUB-014 NOTIFY-011 NOTIFY-012 UPDATE-013 — Private channels deliver the selected publication once with literal text and punctuated links), `tests/e2e/helpers/self-serve-chat-flow.mjs` (selfServeChatFlow) and `tests/e2e/teams-subscriptions-helper.mjs`. A native public form sends a verification Adaptive Card; only channel confirmation activates the encrypted selected-component subscription, which receives the next publish. Non-Microsoft hosts return 400. Bare HTTPS links show the URL itself with punctuation outside. Other schemes and markup are asserted for the operator card in `tests/e2e/channels-and-presets.test.mjs`:135-146; the subscriber card proof asserts the Acceptance sentence’s HTTPS link. Ten failed deliveries deactivate the endpoint and the next publish skips it. Submission, channel confirmation and success screens pass axe, overflow and hydration checks at 1440/390. No live Teams call was made from this run.

### SUB-016 previous evidence and status

Status: **partial** — `tests/e2e/delivery-contract.test.mjs` (Attributed operator additions, confirmed component scope, private management and opt-out), `tests/e2e/helpers/subscriber-preferences-flow.mjs` (subscriberPreferencesFlow), `tests/e2e/helpers/subscriber-intake-browser-flow.mjs` and `tests/e2e/helpers/webhook-format-browser-flow.mjs`. Public subscription, operator Add and session-free token management retain component, event-kind and impact-threshold preferences for email, webhook, Slack and Teams. The recorded email edge receives nothing for a Degraded incident and receives its escalation; maintenance-only email and webhook recipients receive maintenance notices and no incident. Webhooks default to component changes; other channels do not. Existing public, management and operator screens pass axe, overflow and hydration checks at 1440/390. `tests/e2e/helpers/chat-preferences-flow.mjs` (chatPreferencesFlow), within the existing private-channel journey in `tests/e2e/channels-and-presets.test.mjs`, proves maintenance-only Slack and Teams, incident suppression, retained-recipient rescheduling and cancellation, and configured-zone delivery. `tests/e2e/helpers/sms-subscriber-flow.mjs` (smsSubscriberFlow, loaded by the same existing delivery registration) proves a signed-YES SMS subscriber edits preferences on the session-free SUB-007 management page, receives the maintenance start and no incident on the same component. Partial Gap narrowing is a proposal pending ct judgment. Gap: single-incident following waits for SUB-019; audience subscriptions wait for AUD-004. SMS component-only status notifications remain unbuilt.

### SUB-017 previous evidence and status

Status: **done** — `tests/e2e/statuspage-import.test.mjs` (imports keep history silent, CSV dry runs write nothing, and pending subscribers receive only explicit owner invitations), `tests/e2e/helpers/subscriber-csv-flow.mjs`, `tests/e2e/delivery-contract.test.mjs` (Attributed operator additions, confirmed component scope, private management and opt-out), `tests/e2e/helpers/subscriber-add-flow.mjs`, `tests/e2e/helpers/subscriber-intake-browser-flow.mjs`. Public operator CSV preview writes nothing and reports 97 created plus three reasoned refusals from 100 rows; apply creates 97 pending subscriptions without mail. Explicit invitations send 50, then 47, then zero, and CSV export retains 97 rows with channel, state, selections and consent time. The Add subscriber public door sends one confirmation; after confirmation its two selected components receive updates and a third does not. The private list and audit record the adding operator. At 1440/390 native browser journeys prove Add, attribution, dry run, apply, explicit idempotent invitations and CSV export. Phone, multi-language and over-limit obligations are carried by SUB-013, I18N-001 and SUB-020 after the approved carves; API-001 inherits its future door. Additional push-Verify evidence: `tests/e2e/statuspage-import.test.mjs` (MOVE-002 — SUB-017 and SUB-020 imports keep history silent, CSV dry runs write nothing, pending subscribers need explicit invitations, and capacity refuses excess without writes), loading `tests/e2e/helpers/subscriber-csv-flow.mjs` and `tests/e2e/helpers/subscriber-intake-browser-flow.mjs` in the imports-statuspage shard. The authenticated owner-only batch-summary door returns each durable CSV batch and its remaining eligible invitations without destinations or tokens. Native reads prove 97 to 47 to zero remaining across existing bounded send actions, signed-out 401 and public-host 404; the existing public role policy refuses member invitations with 403 while the owner read returns 200. At 1440/390 two import batches remain selectable after reload, each sends only on the existing explicit action, and both retain zero remaining after another reload. The screen passes axe, overflow and hydration checks; the completed batch action is disabled. Additional phone-carve evidence: `tests/e2e/helpers/sms-subscriber-flow.mjs` (smsSubscriberFlow) and `tests/e2e/helpers/sms-browser-flow.mjs` (smsBrowserFlow), within the existing delivery registration, prove phone CSV dry-run counts with no writes and Add subscriber phone/component selection with one opt-in at 1440/390. Valid phones no longer receive the former SUB-013-unavailable refusal; SUB-017 status is unchanged.

### SUB-018 previous evidence and status

Status: **partial** — `src/core/shared/statuspage-mapping.ts`, `src/core/shared/statuspage-records.ts`, `src/core/features/deliveries/statuspage-webhook.ts`, `src/core/features/deliveries/statuspage-webhook.repository.ts`, `src/core/features/subscribers/webhook-format.repository.ts`, `src/core/features/subscribers/ui/webhook-format.tsx`, `tests/e2e/helpers/statuspage-webhook-receiver.mjs`, `tests/e2e/helpers/statuspage-webhook-flow.mjs`, `tests/e2e/helpers/statuspage-webhook-maintenance.mjs`, `tests/e2e/delivery-contract.test.mjs` (the existing signed-webhook journey, extended and retitled; receiver authored from this clause and frozen before delivery implementation). New webhook subscriptions choose Lamp or Statuspage through the operator add, legacy creation and optional CSV webhook_format doors; omission defaults new subscriptions to Lamp and preserves an existing recipient choice on legacy retry. The recipient management form changes the format inside its existing token-authorized transaction. A canonical subscriber column preserves it through technical archives and page-data JSON. The public API and webhook renderer use one status, stable native/imported ID and record projection. A strict controlled receiver accepts the three incident bodies with complete one/two/three-update arrays and existing maintenance notices/windows; exact-body HMAC signatures verify, unsubscribe links work, no subscriber address is present, and the impact text See https://help.example.com/kb/123. remains plain and unchanged. Browser proof in `tests/e2e/helpers/subscriber-intake-browser-flow.mjs` and `tests/e2e/helpers/webhook-format-browser-flow.mjs` covers the private chooser and public management form at 1440 and 390. Component-change bodies and acceptance belong to NOTIFY-017; imported webhook format belongs to MOVE-010, and maintenance in-window wording/updates to MAINT-009, after the approved carves. Gap: The existing public subscribe form accepts email only, so there is no public webhook form in which to mount a format chooser. Operator creation, CSV and token-authorized management expose the choice. Default ADOPTED: PARTIAL pending ct ruling on whether these existing doors meet anyone subscribing a new endpoint; existing subscriptions retain Lamp unless explicitly changed.

### SUB-019 previous evidence and status

Status: **missing**.

### SUB-020 previous evidence and status

Status: **done** — `tests/e2e/statuspage-import.test.mjs` (MOVE-002 — SUB-017 and SUB-020 imports keep history silent, CSV dry runs write nothing, pending subscribers need explicit invitations, and capacity refuses excess without writes), `tests/e2e/helpers/subscriber-limits-flow.mjs` (subscriberLimitsFlow, subscriberChannelLimitsFlow) and `tests/e2e/helpers/subscriber-limits-browser-flow.mjs` (subscriberLimitsBrowserFlow). A direct fixture-database setup inserts 24,998 subscriptions and two public opt-ins reach 25,000; script-free public POSTs for a new and an existing address return identical 409 pages with Atom/RSS links, create nothing and send nothing. Recorded operator mail receives each 80% and 100% alert once; full Follow-ups remain until below capacity. The 300-into-100-free import and CSV each name an excess of 200, refuse exactly those rows, and refuse apply without changing any application table or mail; narrowed fresh dry runs apply. A full installation also refuses a single-row import unchanged. Saved and recorded fixed-origin API responses with 5,000 and 25,000 subscribers fit without narrowing. Pending/active counts and webhook/chat sublimits are enforced atomically. Subscribers (/app/subscribers), Move in, Follow-ups and full-capacity public pages pass axe, overflow and hydration checks at 1440/390. This is fixture admission proof, not a 25,000-recipient delivery qualification. Gap: SUB-019 carries incident-subscription limits and NOTIFY-016 carries the 80% and 100% capacity alerts by name (ct 24 October 2026 07:10Z). MOVE-007, MOVE-008 and MOVE-010 remain unbuilt and inherit Imports at the limit by name. Additional phone-carve evidence: `tests/e2e/helpers/sms-subscriber-flow.mjs` (smsSubscriberFlow) and `tests/e2e/helpers/sms-browser-flow.mjs` (smsBrowserFlow), within the existing delivery registration, prove phone CSV dry-run counts with no writes and Add subscriber phone/component selection with one opt-in at 1440/390. Valid phones no longer receive the former SUB-013-unavailable refusal; SUB-017 status is unchanged.

### NOTIFY-013 previous evidence and status

Status: **partial** — `tests/e2e/delivery-contract.test.mjs` (NOTIFY-013 NOTIFY-002 NOTIFY-004 NOTIFY-005 NOTIFY-007 NOTIFY-008 NOTIFY-010 — Durable email capture, delivery records and frozen headers), loading `tests/e2e/helpers/mail-failover-flow.mjs`, `tests/e2e/helpers/mail-provider-fixtures.mjs` and `tests/e2e/helpers/mail-settings-browser-flow.mjs` in push Verify’s delivery shard. Real public sign-in, subscription, confirmation, owner Settings, publish, scheduled and Queue doors use only provider network-edge fixtures. Resend 503 failures reach Mailgun, SES or Postmark once at six controlled minutes with a frozen submitted Message-ID, accepting-provider log and no replay after primary recovery; rapid Queue replays do not exhaust the failover deadline. Secondary sending defaults off and requires an explicit owner selection from deployment-connected providers. The production Settings selector and real delivery acceptance row run at 1440/390 with reload persistence, axe, overflow and hydration assertions. Accepted receipts survive disabled or removed secondary configuration, while unconfirmed routing and changed credentials deny a new provider submission. Mailgun HMAC and SES SNS signatures reject invalid fixtures and deactivate hard-bounced addresses; Postmark’s documented Basic authentication is proved without calling it a payload signature. Existing `tests/e2e/sendgrid-provider.test.mjs` and Resend event assertions retain their signed callback coverage. Provider domain reads and disabled tracking are asserted, including explicit disabled SES VDM engagement metrics, no OPEN/CLICK destinations and the configured SNS feedback route. `tests/e2e/maintenance-request-mail.test.mjs` pins the stable non-incident Message-ID; populated technical archive journeys retain routing and owner selection. Gap: Reported-outage switching is unbuilt. Postmark offers authenticated rather than native signed payloads, so the signed-events sentence remains unmet for it. SES rewrites the received Message-ID, so the same-Message-ID sentence remains unmet for SES failover. Ambiguous primary submissions, including SendGrid HTTP 5xx responses, deliberately stop rather than crossing providers; only explicit safe retryable rejections enable failover. These existing obligations remain partial pending ct judgment.

### NOTIFY-014 previous evidence and status

Status: **partial** — `tests/e2e/helpers/sms-delivery-receipts-flow.mjs` (smsDeliveryReceiptsFlow), loaded by the existing attributed-subscriber journey in `tests/e2e/delivery-contract.test.mjs`, push Verify delivery shard: a public publish sends exactly three requests through the Twilio network-edge fake with SUB-013 rendering unchanged, the full URL and outside period, and no shortening/tracking option or redirect; three signed callbacks record delivered receipts; fresh publications record undelivered and failed, while unsigned and wrong-signature callbacks return 401 and leave SMS storage and the delivery log unchanged; the operator log exposes subscriber, SMS channel, update, queue/outcome instants, channel/outcome/update filters and matching CSV rows, the delivered and SMS + Failed exports carrying each text's providerOutcome (delivered, undelivered, failed). `tests/e2e/helpers/sms-browser-flow.mjs` (smsBrowserFlow via smsBrowserRuntime in the same registration) matches SMS delivery-log rows to each filter's response by phone, pill state and provider outcome, and audits rows and filters at 1440/390 for axe, overflow, unclipped controls and hydration. PARTIAL PROPOSAL, uncounted pending ct judgment. Gap: Twilio test-account receipt pending (held-key Mac run); Settings cost estimate, monthly spend cap, cap confirmation queue and stated acceptance time are not built; Plivo (V3 signatures) and retryable failover are not built; the throughput bound is stated, not measured (NOTIFY-018); released seed.json nonGoals SMS exclusion stays until the release that ships the full clause.

### NOTIFY-015 previous evidence and status

Status: **done** — `src/core/features/communication-performance/repository.ts`, `src/core/features/communication-performance/ui/incident-reach.tsx`, `tests/e2e/helpers/communication-performance-flow.mjs`. The incident panel shows each update and distinct incident reach from committed email/webhook delivery rows, with separate provider acceptance, signed email delivery outcomes and CSV. Its own visible polling leaves the composer untouched; imported source delivery is labeled unknown.

### NOTIFY-016 previous evidence and status

Status: **partial** — `tests/e2e/update-reminders.test.mjs` (INCIDENT-010 — INCIDENT-011 NOTIFY-016 AGENT-002 AUTO-003 owner reminders, durable follow-ups, reasoned failure dismissal and Queue recovery follow the original commitment), loading `tests/e2e/helpers/operator-alerts-flow.mjs` in push Verify’s notifications shard. Repeated controlled overdue ticks produce exactly one email, one opted-in operator Slack post and one Teams post, carrying the incident reference and operator-app link. Subscriber destinations and publication-only operator channels receive no private alerts. A terminal subscriber failure is rendered without an address, subscriber identifier or provider error. A real public opt-in crosses the 80% capacity boundary and produces deduplicated capacity alerts with /app/subscribers; the same path carries SUB-020 capacity events. Migration 0060 leaves existing channels opted out. Owner/admin API controls and `tests/e2e/helpers/channel-deletion-flow.mjs` (operatorAlertSettingsBrowserFlow), loaded by the existing private-channels registration in `tests/e2e/channels-and-presets.test.mjs`, prove default-off creation, explicit opt-in and opt-out retained across reload at 1440/390, with axe, overflow and hydration assertions. Consent is checked again before queued sends; opting out prevents the queued Slack alert while still-consenting Teams receives its event. Gap: Push to installed operator devices (MOBILE-002), DEP-003 vendor alerts and HIST-006 traffic alerts remain unbuilt.

### NOTIFY-017 previous evidence and status

Status: **partial** — Public-door proof: `tests/e2e/delivery-contract.test.mjs` (Statuspage receiver compatibility, signed webhook delivery, provider receipts and bounce suppression), `tests/e2e/helpers/statuspage-webhook-flow.mjs` and `tests/e2e/helpers/component-notification-flow.mjs` (componentNotificationFlow). The unchanged strict receiver accepts every component_update field for committed operator, incident publication/resolution/attachment/detachment and maintenance start/completion transitions. Lamp component.changed carries old/new state, instant and claimant kind without operator identity. Webhooks default to component changes; email without that selection, internal components, repeated unchanged claims and corrections stay silent. Incident carriers deduplicate normal Lamp subscriptions while component-only and explicitly opted-in Statuspage subscriptions receive exactly one old-to-new change. Browser preferences proof runs at 1440/390. Gap: Monitor or alert-source claims under AUTO-001, automation email under INTAKE-013, vendor feeds under DEP-001 and AUTO-002’s flap guard are not built. Current claimants are operator standing claims, incidents and maintenance.

### NOTIFY-018 previous evidence and status

Status: **partial** — `src/core/features/deliveries/service.ts`, `tests/e2e/delivery-contract.test.mjs`. NOTIFY-002's 5-minute bound ships and is tested for email at the subscriber limit. No bound is stated or tested for webhooks, Slack, Teams or SMS.

### NOTIFY-019 previous evidence and status

Status: **partial** — `src/core/shared/email-branding.ts`, `src/core/features/page-settings/ui/email-branding-settings.tsx`, `tests/e2e/helpers/email-branding-worker-flow.mjs`, `tests/e2e/helpers/email-branding-browser-flow.mjs`, `tests/e2e/page-data.test.mjs`. Display name and Reply-To work with SendGrid and Resend. Subject prefixes, uploaded same-host logos, plain-text headers/footers, shared preview, immutable retry envelopes and page-data export/restore ship. Managed mail supports subject/logo/wording but owns From and does not accept Reply-To; Settings and restore refuse unsupported identity settings. Audience-specific settings await AUD-001. Provider transport is proven against network-edge fixtures, not live inbox receipt.

### NOTIFY-020 previous evidence and status

Status: **partial** — `src/core/features/deliveries/service.ts`, `tests/e2e/delivery-contract.test.mjs:942`. Durable queued email delivery ships, with the 5-minute bound qualified only locally at 1,000 subscribers under a 10-per-second fake quota (`seed.json → limits`). There is no hosted run, no qualification above 1,000, no provider batch sending, and no check of the provider account's rate.

Original proof sentences, old acceptance table cells and daily-use status notes for these clauses are retained verbatim in docs/contract/intake-details.md. No new tests or product setup code changed.

### AUD-001 source record

Status: **missing**. Replaces the released `seed.json → nonGoals` exclusions of more than one page per deployment and of private or audience-scoped pages.

### AUD-002 source record

Status: **missing**.

### AUD-003 source record

Status: **missing**.

### AUD-004 source record

Status: **missing**.

### AUD-005 source record

Status: **missing**.

### API-001 source record

Status: **partial** — `src/core/features/management-api/`, `src/core/features/metrics/`, `migrations/core/0063_management_metric_tokens.sql`, `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow, existing notifications case in `tests/e2e/channels-and-presets.test.mjs`) and `tests/e2e/helpers/metrics-portability-flow.mjs` (native rer archive in `tests/auth-adoption/portability.test.mjs`, ownership-authority shard). The bounded metrics:write slice proves bearer next-snapshot ingestion, no-scope refusal, token/issuer audit attribution, hash-only storage, last-used time, immediate revoke and inert metadata after restore. Replaces the released `seed.json → nonGoals` exclusion of a token API when the full clause ships. The read slice uses the same issuance, hash-only bearer authority, immediate revoke and last-used metadata: GET /api/v1/components returns components and groups to an explicit read token; a no-scope or metrics:write-only token receives 403, and a revoked read token receives 401 without usage changes. `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow, existing INTAKE-014 INTAKE-011 INTAKE-009 registration in `tests/e2e/channels-and-presets.test.mjs`, notifications shard) asserts each public-door result. `migrations/core/0064_management_read_tokens.sql` adds opt-in read metadata; `tests/auth-adoption/upgrade.test.mjs` (ACCESS-001 TEAM-001 TEAM-002 upgrade preserves identities, history and subscriber authority and destroys legacy credentials, ownership-upgrade shard) proves populated 0063 metadata survives without acquiring read scope. `tests/e2e/helpers/metrics-portability-flow.mjs` in the existing native archive registration (ownership-authority shard) retains read metadata and refuses its old bearer after restore. No Settings screen changes. Proposal pending ct judgment. `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow, existing INTAKE-014 INTAKE-011 INTAKE-009 registration in `tests/e2e/channels-and-presets.test.mjs`, notifications shard) additionally asserts GET /api/v1/metrics returns the same sanitized metric definitions as the operator door to an explicit read bearer without a cookie; no-scope and metrics:write-only bearers receive 403; immediate revocation returns 401; refusals leave usage metadata unchanged. Datadog, New Relic, Pingdom and Prometheus query fixtures prove neither plaintext nor sealed provider credentials are returned. The existing read authorization, rate limit and final credential fence are shared; no scope or migration is added. Proposal pending ct judgment. Gap: Read is built only for components, groups and metric definitions; the other read resources, components:write, incidents:write, maintenance:write, subscribers:write and admin scopes, OpenAPI 3.1 and a generated incident-lifecycle client remain unbuilt. Component-state token attribution, incident-publication refusal and audit-view acceptance remain unproved.

### API-002 source record

Status: **missing**.

### API-003 source record

Status: **missing**.

### API-004 source record

Status: **missing**.

### INTEG-001 source record

Status: **missing**.

### INTEG-002 source record

Status: **missing**.

### MOBILE-001 source record

Status: **done** — `src/core/app/client/ui/responsive.css`, `src/core/features/intake/ui/alerts-page.tsx`, `tests/e2e/helpers/phone-desk-flow.mjs`. Native terminal-link sign-in, signed-alert draft, attachment, autosave/reload, preview, publish, resolution, standing claim and maintenance scheduling pass at 390×844 and 1440 px, with accessibility, overflow and 44 px phone-control checks.

### MOBILE-001 source record

Native terminal-link sign-in, signed-alert draft, attachment, autosave/reload, preview, publish, resolution, standing claim and maintenance scheduling pass at 390×844 and 1440 px, with accessibility, overflow and 44 px phone-control checks.

### MOBILE-002 source record

Status: **missing**.

### MOVE-007 source record

Status: **missing**.

### MOVE-008 source record

Status: **missing**.

### MOVE-009 source record

Status: **done** — `src/core/features/statuspage-import/public-paths.mjs`, `src/core/features/public-snapshot/import-aliases.ts`, `src/core/features/statuspage-import/operating-notes.ts`, `tests/e2e/statuspage-import.test.mjs`, `tests/e2e/cutover-browser.test.mjs`, `tests/e2e/public-contract.test.mjs`. History and Atom aliases, Statuspage /api/v2 read endpoints, RSS and the `/embed/script.js` floating notice are served after import, and Cutover lists them as served. Cutover's Operating Lamp after Statuspage guide carries the correction-update, component-state and degraded-only notes at 1440 and 390 px. Webhook bodies (SUB-018, MOVE-010) and automation addresses (INTAKE-013) are those clauses' to ship; Cutover names them unavailable until then.

### MOVE-009 source record

History and Atom aliases, Statuspage /api/v2 read endpoints, RSS and the /embed/script.js floating notice are served after import, and Cutover lists them as served. Cutover's Operating Lamp after Statuspage guide carries the correction-update, component-state and degraded-only notes at 1440 and 390 px. Webhook bodies (SUB-018, MOVE-010) and automation addresses (INTAKE-013) are those clauses' to ship; Cutover names them unavailable until then.

### MOVE-010 source record

Status: **missing**. Released imports carry email subscribers only (`src/core/features/statuspage-import/`).

### MOVE-011 source record

Status: **done** — `src/core/features/statuspage-import/postmortems.ts`, `src/core/features/statuspage-import/templates.ts`, `tests/e2e/helpers/postmortem-template-import-flow.mjs`, `tests/e2e/helpers/imported-template-apply-flow.mjs`, `tests/e2e/statuspage-import.test.mjs`, `tests/e2e/publishing-contract.test.mjs`. Statuspage published reports retain original times, draft reports remain private, and templates retain metadata, component states and full oversized wording for shortening. Dry run, silent apply, repeat and conditional undo cover both. Status.io and incident.io carry the same rules as part of MOVE-007 and MOVE-008. The next release records MOVE-001, MOVE-002 and MOVE-004 as changed; 1.8.0 shipped the reader without that record.

### MOVE-011 source record

Statuspage published reports retain original times, draft reports remain private, and templates retain metadata, component states and full oversized wording for shortening. Dry run, silent apply, repeat and conditional undo cover both. Status.io and incident.io carry the same rules as part of MOVE-007 and MOVE-008. The next release records MOVE-001, MOVE-002 and MOVE-004 as changed; 1.8.0 shipped the reader without that record.

### MOVE-012 source record

Status: **partial** — `src/core/features/statuspage-import/betterstack/read.ts`, `src/core/features/statuspage-import/instatus/normalize.ts`, `src/core/features/statuspage-import/sorry/read.ts`, `tests/betterstack/reader.test.mjs:47`. The Better Stack, Instatus and Sorry readers refuse private, password-protected, IP-restricted and audience-scoped sources rather than publishing them. The Statuspage reader also requires page and page-access-group responses and refuses private, IP-restricted, audience-scoped or unknown visibility (MOVE-012 in `tests/auth-adoption/cutover.test.mjs`). Importing private and audience pages as private (AUD-001 to AUD-005) is not built.

### PORT-001 source record

Status: **partial** — `tests/e2e/export-import.test.mjs`, `scripts/installer/archive-policy.mjs`. Export, clean restore and equivalent re-export cover every released record (HIST-004). Built target records (Uptime and grouped intake sources and their mappings, PagerDuty sources) travel in the full-table archive, with the PagerDuty REST key written as NULL so the restored source asks to reconnect. Gap: Slack and Teams `channel_destinations.sealed_url` ciphertext travels in both archives (`scripts/export.mjs`, `scripts/installer/archive-policy.mjs`), and a restore with the same `WEBHOOK_SIGNING_SECRET` posts without reconnecting, so restored integrations are not all disabled until reconnected. Pages, audiences, roles, vendor components, metrics, translations, SMS consent and API-token metadata are not built.

### PORT-002 source record

Status: **partial** — `tests/e2e/subscriber-erasure.test.mjs`, `tests/auth-adoption/operator-erasure.test.mjs`. Subscriber and operator erasure ship for released records. The identifiers that target clauses add are not built.

### AGENT-001 source record

Status: **partial** — `src/core/features/brief/build.ts`, `src/core/features/ai/service.ts`, `tests/e2e/incident-brief.test.mjs`. The model-free brief flags a monitor recovery with a non-resolved lifecycle and a passed commitment, and an operator can request a cited suggestion (DRAFT-001, DRAFT-004). Continuous comparison against responder, monitor and support evidence does not exist.

### AGENT-002 source record

Status: **done** — `src/core/features/incidents/promise-draft.ts`:16, `src/core/features/incidents/promise-draft.repository.ts`:6, `src/core/features/incidents/reminders.ts`:24, `tests/e2e/update-reminders.test.mjs`:57, `tests/e2e/incident-brief.test.mjs`:86, `tests/e2e/helpers/prepared-draft-flow.mjs`:8. Model-free preparation from the existing brief is wired before due reminders: a private draft restates the last published impact and cites newer accepted evidence, or states that nothing has changed. An atomic receipt limits preparation to one per incident and committed time; existing saved drafts are never overwritten. The composer carries private Lamp attribution and complete cited evidence, and the owner reminder links to it; unowned fallback follows INCIDENT-011. Preparation changes no commitment or publication and queues no subscriber notification. The named native Worker journeys prove one cited draft and owner reminder, preserved operator drafts, unchanged original commitments after overdue, no subscriber event, no model request, byte-identical public surfaces and working private composer citations at 1440 and 390. No gap remains for this clause.

### AGENT-002 source record

Model-free preparation from the existing brief is wired before due reminders: a private draft restates the last published impact and cites newer accepted evidence, or states that nothing has changed. An atomic receipt limits preparation to one per incident and committed time; existing saved drafts are never overwritten. The composer carries private Lamp attribution and complete cited evidence, and the owner reminder links to it; unowned fallback follows INCIDENT-011. Preparation changes no commitment or publication and queues no subscriber notification. The named native Worker journeys prove one cited draft and owner reminder, preserved operator drafts, unchanged original commitments after overdue, no subscriber event, no model request, byte-identical public surfaces and working private composer citations at 1440 and 390. No gap remains for this clause.

### AGENT-003 source record

Status: **partial** — `src/core/features/incidents/service.ts`, `tests/reference-storage/incident-publishing.test.mjs`. Each update carries an operator-written affected-audience statement (UPDATE-001). There are no audiences and no drafted variants.

### AGENT-004 source record

Status: **done** — `src/core/features/brief/recovery-check.ts`, `src/core/features/incidents/recovery-repository.ts`, `src/core/features/incidents/publication-repository.ts`, `tests/e2e/helpers/recovery-check-flow.mjs` (AGENT-004 through `tests/e2e/incident-brief.test.mjs`). Firing, recovery holds, re-fires and partial grouped recovery refuse unreasoned publication; a named operator's override is private and atomically audited.

### AGENT-005 source record

Status: **done** — `src/core/features/reports/draft.ts`, `src/core/features/reports/service.ts`, `src/core/features/reports/ui/report-editor.tsx`, AGENT-005 in `tests/e2e/publishing-contract.test.mjs` and `tests/e2e/helpers/post-incident-report-flow.mjs`. Private cited drafts, empty flagged fields, refusal until human completion, preservation of edits, and immutable publication are exercised through operator doors.

### AGENT-006 source record

Status: **missing**.

### AGENT-007 source record

Status: **missing**.

### AGENT-008 source record

Status: **missing**.

### AGENT-009 source record

Status: **missing**.

### SETUP-001 source record



### SETUP-002 source record



### ACCESS-001 source record



### MOVE-001 source record



### MOVE-002 source record



### MOVE-003 source record



### MOVE-004 source record



### MOVE-005 source record



### MOVE-006 source record



### AUD-001 source record

Replaces the released `seed.json → nonGoals` exclusions of more than one page per deployment and of private or audience-scoped pages.

### AUD-002 source record

Nothing built yet.

### AUD-003 source record

Nothing built yet.

### AUD-004 source record

Nothing built yet.

### AUD-005 source record

Nothing built yet.

### API-001 source record

`src/core/features/management-api/`, `src/core/features/metrics/`, `migrations/core/0063_management_metric_tokens.sql`, `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow, existing notifications case in `tests/e2e/channels-and-presets.test.mjs`) and `tests/e2e/helpers/metrics-portability-flow.mjs` (native rer archive in `tests/auth-adoption/portability.test.mjs`, ownership-authority shard). The bounded metrics:write slice proves bearer next-snapshot ingestion, no-scope refusal, token/issuer audit attribution, hash-only storage, last-used time, immediate revoke and inert metadata after restore. Replaces the released `seed.json → nonGoals` exclusion of a token API when the full clause ships. The read slice uses the same issuance, hash-only bearer authority, immediate revoke and last-used metadata: GET /api/v1/components returns components and groups to an explicit read token; a no-scope or metrics:write-only token receives 403, and a revoked read token receives 401 without usage changes. `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow, existing INTAKE-014 INTAKE-011 INTAKE-009 registration in `tests/e2e/channels-and-presets.test.mjs`, notifications shard) asserts each public-door result. `migrations/core/0064_management_read_tokens.sql` adds opt-in read metadata; `tests/auth-adoption/upgrade.test.mjs` (ACCESS-001 TEAM-001 TEAM-002 upgrade preserves identities, history and subscriber authority and destroys legacy credentials, ownership-upgrade shard) proves populated 0063 metadata survives without acquiring read scope. `tests/e2e/helpers/metrics-portability-flow.mjs` in the existing native archive registration (ownership-authority shard) retains read metadata and refuses its old bearer after restore. No Settings screen changes. Proposal pending ct judgment. `tests/e2e/helpers/metrics-flow.mjs` (metricsFlow, existing INTAKE-014 INTAKE-011 INTAKE-009 registration in `tests/e2e/channels-and-presets.test.mjs`, notifications shard) additionally asserts GET /api/v1/metrics returns the same sanitized metric definitions as the operator door to an explicit read bearer without a cookie; no-scope and metrics:write-only bearers receive 403; immediate revocation returns 401; refusals leave usage metadata unchanged. Datadog, New Relic, Pingdom and Prometheus query fixtures prove neither plaintext nor sealed provider credentials are returned. The existing read authorization, rate limit and final credential fence are shared; no scope or migration is added. Proposal pending ct judgment. Gap: Read is built only for components, groups and metric definitions; the other read resources, components:write, incidents:write, maintenance:write, subscribers:write and admin scopes, OpenAPI 3.1 and a generated incident-lifecycle client remain unbuilt. Component-state token attribution, incident-publication refusal and audit-view acceptance remain unproved.

### API-002 source record

Nothing built yet.

### API-003 source record

Nothing built yet.

### API-004 source record

Nothing built yet.

### INTEG-001 source record

Nothing built yet.

### INTEG-002 source record

Nothing built yet.

### MOBILE-001 source record

`src/core/app/client/ui/responsive.css`, `src/core/features/intake/ui/alerts-page.tsx`, `tests/e2e/helpers/phone-desk-flow.mjs`. Native terminal-link sign-in, signed-alert draft, attachment, autosave/reload, preview, publish, resolution, standing claim and maintenance scheduling pass at 390×844 and 1440 px, with accessibility, overflow and 44 px phone-control checks.

### MOBILE-002 source record

Nothing built yet.

### MOVE-007 source record

Nothing built yet.

### MOVE-008 source record

Nothing built yet.

### MOVE-009 source record

`src/core/features/statuspage-import/public-paths.mjs`, `src/core/features/public-snapshot/import-aliases.ts`, `src/core/features/statuspage-import/operating-notes.ts`, `tests/e2e/statuspage-import.test.mjs` (MOVE-005 case), `tests/e2e/cutover-browser.test.mjs` (MOVE-009 case), `tests/e2e/public-contract.test.mjs` (MOVE-009 case). History and Atom aliases (MOVE-005), Statuspage /api/v2 read endpoints, RSS and the `/embed/script.js` floating notice are served after import; Cutover lists them as served and its Operating Lamp after Statuspage guide carries the correction-update, component-state and degraded-only notes. Webhook bodies (SUB-018, MOVE-010) and automation addresses (INTAKE-013) are those clauses' to ship; Cutover names them unavailable until then.

### MOVE-010 source record

Released imports carry email subscribers only (`src/core/features/statuspage-import/`).

### MOVE-011 source record

`src/core/features/statuspage-import/postmortems.ts`, `src/core/features/statuspage-import/templates.ts`, `tests/e2e/helpers/postmortem-template-import-flow.mjs`, `tests/e2e/helpers/imported-template-apply-flow.mjs`, `tests/e2e/statuspage-import.test.mjs` (MOVE-011 cases), `tests/e2e/publishing-contract.test.mjs`. Statuspage published reports retain original times, draft reports remain private, and templates retain metadata, component states and full oversized wording for shortening. Dry run, silent apply, repeat and conditional undo cover both. Status.io and incident.io carry the same rules as part of MOVE-007 and MOVE-008.

### MOVE-012 source record

`src/core/features/statuspage-import/betterstack/read.ts`, `src/core/features/statuspage-import/instatus/normalize.ts`, `src/core/features/statuspage-import/sorry/read.ts`, `tests/betterstack/reader.test.mjs:47`. The Better Stack, Instatus and Sorry readers refuse private, password-protected, IP-restricted and audience-scoped sources rather than publishing them. The Statuspage reader reads no visibility at all (`docs/moving-in.md`), so a private Statuspage page would import as public, and private and audience pages (AUD-001 to AUD-005) are not built.

### PORT-001 source record

`tests/e2e/export-import.test.mjs`, `scripts/installer/archive-policy.mjs`. Export, clean restore and equivalent re-export cover every released record (HIST-004). Built target records (Uptime and grouped intake sources and their mappings, PagerDuty sources) travel in the full-table archive, with the PagerDuty REST key written as NULL so the restored source asks to reconnect. Gap: Slack and Teams `channel_destinations.sealed_url` ciphertext travels in both archives (`scripts/export.mjs`, `scripts/installer/archive-policy.mjs`), and a restore with the same `WEBHOOK_SIGNING_SECRET` posts without reconnecting, so restored integrations are not all disabled until reconnected. Pages, audiences, roles, vendor components, metrics, translations, SMS consent and API-token metadata are not built.

### PORT-002 source record

`tests/e2e/subscriber-erasure.test.mjs`, `tests/auth-adoption/operator-erasure.test.mjs`. Subscriber and operator erasure ship for released records. The identifiers that target clauses add are not built.

### AGENT-001 source record

`src/core/features/brief/build.ts`, `src/core/features/ai/service.ts`, `tests/e2e/incident-brief.test.mjs`. The model-free brief flags a monitor recovery with a non-resolved lifecycle and a passed commitment, and an operator can request a cited suggestion (DRAFT-001, DRAFT-004). Continuous comparison against responder, monitor and support evidence does not exist.

### AGENT-002 source record

`src/core/features/incidents/promise-draft.ts`:16, `src/core/features/incidents/promise-draft.repository.ts`:6, `src/core/features/incidents/reminders.ts`:24, `tests/e2e/update-reminders.test.mjs`:57, `tests/e2e/incident-brief.test.mjs`:86, `tests/e2e/helpers/prepared-draft-flow.mjs`:8. Model-free preparation from the existing brief is wired before due reminders: a private draft restates the last published impact and cites newer accepted evidence, or states that nothing has changed. An atomic receipt limits preparation to one per incident and committed time; existing saved drafts are never overwritten. The composer carries private Lamp attribution and complete cited evidence, and the owner reminder links to it; unowned fallback follows INCIDENT-011. Preparation changes no commitment or publication and queues no subscriber notification. The named native Worker journeys prove one cited draft and owner reminder, preserved operator drafts, unchanged original commitments after overdue, no subscriber event, no model request, byte-identical public surfaces and working private composer citations at 1440 and 390. No gap remains for this clause.

### AGENT-003 source record

`src/core/features/incidents/service.ts`, `tests/reference-storage/incident-publishing.test.mjs`. Each update carries an operator-written affected-audience statement (UPDATE-001). There are no audiences and no drafted variants.

### AGENT-004 source record

`tests/e2e/helpers/recovery-check-flow.mjs` through AGENT-004 in `tests/e2e/incident-brief.test.mjs`: firing and held recovery, later re-fire, partial grouped recovery, scheduled refusal, private reason and audit attribution; operator browser at 1440/390. Absent sources are not tracked; DEP-001, HIST-006, INTEG-001 and COMP-008 inherit before shipping, as CONTRACT specifies.

### AGENT-005 source record

AGENT-005 in `tests/e2e/publishing-contract.test.mjs` and `tests/e2e/helpers/post-incident-report-flow.mjs`: every available source cited, empty flagged human fields, unchanged prompts refused with 400, edits preserved and immutable publication; 1440/390 operator and public browser journey. Recorded window is not monitor-measured downtime; INTAKE-012/009/014 timeline capabilities and COMP-008/UPTIME-007 evidence inherit before shipping.

### AGENT-006 source record

Nothing built yet.

### AGENT-007 source record

Nothing built yet.

### AGENT-008 source record

Nothing built yet.

### AGENT-009 source record

Nothing built yet.


## Previous status and claim record — 26 October 2026

Judged from the code and tests at commit `9e1301e331992add4badf8b5e9ded34bc88d1f26` (26 October 2026). Rows changed after that commit name their own journeys under Evidence.

INTAKE-009 is judged done on 21 October 2026 on the 1.10.0 release candidate, which inventories its migration 0042, from its named API, browser and native archive journeys below.

UPDATE-013 is judged done on 21 October 2026 on the 1.10.0 release candidate from its named native Worker, controlled-receiver, recorded network-edge and browser journeys below; 1.10.0 records UPDATE-001 and UPDATE-002 as changed.

AGENT-002 is judged done on 23 October 2026 from its named native Worker and 1440/390 composer journeys at `0d6a2603125275533581db516548144f06b0b161`.

INTAKE-011 history: before c23, the partial rationale was “Metric ingestion and the public chart are not built; waiting for UPTIME-008” (parent of d593176, CONTRACT.md). The displayed-template proof is now repaired as a proposal; ct acceptance remains separate. UPTIME-008 now also proposes completion from its retention boundaries and metrics:write token push; API-001 remains partial for its other acceptance points.

SUB-014 completion is a proposal pending ct judgment and is uncounted in fleet acceptance totals.

### Product claim status

The full product inventory and counts are in [CONTRACT.md](CONTRACT.md). These rows record the clauses built in the 18–19 October 2026 daily-use rounds.

| Clause | Status | Proven | Remaining |
| --- | --- | --- | --- |
| TEAM-007 | partial | Settings audit filters, pagination, matching CSV, state and maintenance records, component/group deletions, anonymized erased actors; incident-component removal without an aggregate state change, template component replacement, import removals/replacements and subscriber expiry are audited atomically; repeated subscriber tombstone erasure records no duplicate successful deletion. Existing Worker and 1440/390 browser journeys carry the assertions (`tests/e2e/helpers/audit-log-flow.mjs:6`, `tests/auth-adoption/operator-erasure.test.mjs:17`). | Logo removal/replacement; standing-claim removal without an aggregate state change; restored subscriber expiry proof. The logo and standing-claim repositories are held by open uip template branches. TEAM-004, AUTO-001 and API-001 add role-restricted access and their role, rule and token events. |
| HIST-007 | done | Current email/webhook counts by channel, state, component and deactivation reason; anonymous observed daily growth, JSON/CSV parity and archive restore; Worker and 1440/390 browser journeys. | None for this clause; AUD-004 and I18N-001 add audience and language breakdowns, and daily history before tracking is labeled unknown. |
| INTAKE-010 | done | Documented Alertmanager v4/Grafana v1 grouped payloads, exact label mapping, per-fingerprint deduplication and recovery, unmapped receipts, private drafts, archive restore and 1440/390 browser journeys. | None for this clause; automatic claims remain AUTO-001/COMP-008. |
| AGENT-004 | done | Linked alert and grouped-member recovery check, five-minute reported recovery hold, atomic private audited override and scheduled recheck; named API and 1440/390 browser journey. | DEP-001, HIST-006, INTEG-001 and COMP-008 must join before shipping; absent evidence is explicitly not tracked. |
| AGENT-005 | done | Model-free report drafts from every held alert/update with source citations, empty flagged human fields, incomplete-publish refusal, preserved edits and immutable publication; API and 1440/390 browser journeys. | Recorded window is labeled as recorded. INTAKE-012/009/014 timelines and COMP-008/UPTIME-007 measured evidence inherit before shipping. |
| INTAKE-008 | done | Uptime default schema-2 HMAC envelopes, monitor mapping, exact-body and stale refusal, isolated deduplication, brief evidence, unpublished recovery and 1440/390 journeys. | AUTO-001/COMP-008 must consume the same verified evidence before claims ship. |
| UPTIME-009 | done | Component month/quarter CSV/PDF reports with shared claimed uptime math, weighted downtime, all overlapping incident claims and maintenance, authenticated actual downloads and 1440/390 journeys. | UPTIME-007/COMP-008 must add measured figures when linked evidence ships; AUD-003 must add sharing when audience pages ship. |
| INCIDENT-012 | partial | Signed Slack and Teams requests, hashed one-time linking, private incident drafts, shared preview, explicit attributed publication and one-history-row component changes; real Worker and fake provider/receiver edges. Chat links survive the full-table archive. | Settings linking panel is unmounted; live workspaces/tenants were not used. TEAM-004 carries roles. Transient link/preview/replay authority awaits the archive-policy owner; wait ten minutes before transfer. |

## Accepted main social-posting proposal — 28 October 2026

Source: `f27975c13c0bcbac7dc20a399a3092449cfed545`. Its authoritative Status row remains target/missing.

Status: **done** — DONE proposal pending ct judgment. Acceptance 1: `tests/e2e/channels-and-presets.test.mjs` (INTEG-002 SUB-014 NOTIFY-011 NOTIFY-012 UPDATE-013 — Private channels deliver the selected publication once with literal text and punctuated links), loading `tests/e2e/helpers/social-posts-flow.mjs` (socialPostsFlow) proves one bounded prefixed lifecycle/impact/permalink post per connected X, Bluesky and Mastodon account against recorded synthetic API fixtures. Acceptance 2: the same test and helper prove native reply fields preserve one incident thread and maintenance posts only when chosen. Acceptance 3: the same test and helper prove explicit deselection queues nothing, per-update defaults, retroactive/import silence, and publish/Queue redelivery without duplicates. Acceptance 4: the same test and helper prove one X 503 send plus five retries, a failed delivery with attempt/outcome times, one operator alert, and page/Atom/email/healthy-account isolation. Credentials are sealed, absent from account APIs and durable delivery envelopes, and no raw provider error is logged; private/internal service origins and missing write scopes are refused. `tests/e2e/helpers/social-browser-flow.mjs` (socialBrowserFlow), loaded by that registration, proves Settings connect/remove/default controls, hidden saved credentials, and composer defaults/deselection/reset; Settings and composers at 1440 and 390 have no horizontal overflow, serious/critical accessibility findings or page/hydration errors. No live provider acceptance is claimed. UIP-GATE-NEEDED. Generator absent: judged Status rows/counts and generated documents await ct/lander upkeep.

Original source Gap: DONE proposal pending ct judgment; generator absent, so historical judged status/counts remain unchanged.

The retained 1.11.0 snapshots remain unchanged. Edition 1.11.1 carries the accepted main addition, migration 0066 and its original buyer instructions; INTEG-002 remains a Core target at its authoritative missing status pending ct judgment.

## 2026-10-28 — Unified import door implementation record

Evidence: `tests/e2e/sorry-import.test.mjs`, including `tests/e2e/helpers/import-door-flow.mjs`, is the seeded-page/held-subscriber public journey. Existing [Verify run 40637046257](https://github.com/just-every/run-lamp/actions/runs/40637046257) at `f27975c13c0bcbac7dc20a399a3092449cfed545` executed [imports-sorry job 122646353995](https://github.com/just-every/run-lamp/actions/runs/40637046257/job/122646353995) successfully (one test passed, zero failed). That execution used synthetic local test-install data and synthetic trust; it is neither a hosted test-page acceptance nor a signed real-export receipt.

## 28 October 2026 — Cleanup reconciled with accepted social-account judgment

Judged from the code and tests at commit `c1b49c71fa58c8bb6b876074dba3b1cab8407a27` (28 October 2026). The enclosing candidate replays these journeys in Verify; its product source and tests are unchanged from this proof revision.

Main `0c54dbcd4352babe9163e1600b6b7c3e0c8d760e` records INTEG-002 as done. Its six converted acceptance points are audited against that main revision’s cited evidence; any unasserted outcome remains a named partial gap. The earlier proposal receipts above remain historical.
