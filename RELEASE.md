# Lamp 1.11.128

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
