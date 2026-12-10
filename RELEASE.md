# Lamp 1.11.82

Lamp 1.11.82 lets the first deploy take the company's answers. Lamp pins rer 0.2.209, as 1.11.81 did, and adds no migration.

- `rer deploy --answers FILE` now supplies the page name, page description, time zone, accent colour, owner email and owner name to Lamp's deploy. Before, the deploy refused with "Missing deployment inputs" unless the env file repeated them. A value in the env file still wins.
- Once the owner is claimed, the deploy keeps those answers in `.seed/installer/setup-answers.json` (private to you, ignored by Git), so a later deploy from the same checkout needs only the env file.

### Upgrading from 1.11.81

1.11.82 adds no migration and changes no data. An env file that holds the page fields keeps working as it is.

1. Record the serving Worker version ID; it is the put-back target. It is `receipt.provider.versionId` in `.rer/deploy/<environment>.json` and must be the only version serving in Cloudflare.
2. Move the checkout to v1.11.82 and run `pnpm install --frozen-lockfile`.
3. A custom-domain installation updates in place with `rer deploy --version-only --environment production --env-file <input file>`; on your own Cloudflare account put `RER_DEPLOY_TRUST=operator-trusted` in front. A workers.dev installation, and one on managed hosting, uses the standard `rer deploy`.

### Putting back to 1.11.81

No schema or data changes, so nothing needs undoing. From this v1.11.82 checkout, before switching its source back, run `rer deploy --put-back <the version ID you recorded> --environment production --env-file <input file>` (with `RER_DEPLOY_TRUST=operator-trusted` in front on your own Cloudflare account), then move the checkout back to v1.11.81 and run `pnpm install --frozen-lockfile`. A workers.dev or managed installation puts back with the standard `rer deploy` from a v1.11.81 checkout; keep the page fields and `SETUP_OPERATOR_EMAIL` in its env file or keep the saved answers file.
