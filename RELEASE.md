# Lamp 1.11.76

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
