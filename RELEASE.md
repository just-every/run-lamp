# Lamp 1.11.130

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
