# Lamp 1.11.127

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
