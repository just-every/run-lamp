# Lamp 1.11.126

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
