# Link a self-hosted Lamp to Business

In Business Set up, prepare Lamp's intended HTTPS app address first. The address can be prepared before Lamp is reachable. Business supplies the normal `rer-answers.json` and a separate `rer-business-trust.env`. Save the trust file as an owned 0600 file. For a first deploy with trust already issued, use the installed rer 0.2.230 launcher and pass the company answers, your private [hosting input file](deploy.md#step-1-make-a-private-input-file) and the trust file:

```sh
rer deploy --environment production --answers rer-answers.json --env-file "$LAMP_DEPLOY_ENV" --env-file rer-business-trust.env
```

If Lamp is already deployed, use the [trust-only pairing command](deployment-reference.md#apply-a-first-business-trust) with the trust file from `app.pair`.

The host validator and generated Worker variables carry the public issuer, installation ID, exact canonical app origin and public ES256 keys. A supplied app origin must match the generated app origin. Private JWKs and incomplete trust are refused. Imports need no setting of their own: they open once the owner links Lamp with the signed link, on a `workers.dev` address and on your own domain. The public file contains no signing key, setup token or session/provider secret.

Put the named owner's email and display name, page profile and initial components
in the [setup answers](first-run.md#set-up-from-company-answers). The deploy hook
carries those answers into the hosted Lamp. It claims the native owner and
waits for the page to publish before handoff. On the app host, check that
`GET /setup/state` returns `{"state":"claimed"}`, then read the company's
components on the public host signed out. With `LAMP_FIRST_RUN` set to
`"review"`, the company has chosen to publish from the first-run card instead.

An existing Owner changes their own name or sign-in email in [Owner account](operators-and-sign-in.md#change-your-owner-account). Then use Business Claim's Verify owner action.

Once Lamp is linked, the agent asks the Business to look again with `app.verify_owner` and can then [load your records and your subscriber list](moving-in.md#let-your-agent-bring-it-in). The owner turns that off, and back on, on Lamp's Agents page under **Records coming in**. An update keeps that choice, the permanent settings key and the revoked signing keys. An installation that already carries `RER_IMPORT_DOOR=on` keeps working. Whoever deploys Lamp can close imports for everyone but the owner with `RER_IMPORT_DOOR=off`.

`POST /api/rer/owner-claim-status` is an app-host-only, read-only door. Its empty JSON body and short-lived RER read grant use the distinct `owner-claim-status` action. It checks configured owner trust, the permanent key's revocation list, native bootstrap and the stored active native Owner. A bootstrap marker, configuration or signed-claim ledger alone is insufficient. After setup, Business signed grants must name the stored Owner's current email. Successful responses contain only version, installation, origin, expected email, request challenge, native owner identity, import readiness and actually available runtime deployment facts. Missing runtime facts remain null. The `rer-import-switch` header says why imports are open or closed: `open`, `off`, `paused`, `ended`, `deployment` or `unlinked`. Responses are no-store; repeated reads do not consume grant nonces or mutate setup, ownership, settings or imports.

A verified Business self-host release proves observed ownership at that destination, not provider publication or deployed-source identity. Business's existing preview, approval, import and reconciliation doors continue to enforce their action and fingerprint boundaries. Existing Lamp records, owner identities and import history remain in Lamp.
