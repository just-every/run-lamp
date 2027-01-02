# Lamp 1.11.133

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
