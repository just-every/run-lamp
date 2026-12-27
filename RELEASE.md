# Lamp 1.11.123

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
