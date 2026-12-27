# Lamp 1.11.124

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
