# Lamp 1.11.129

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
