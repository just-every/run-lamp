# Lamp 1.11.125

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
