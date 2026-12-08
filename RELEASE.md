# Lamp 1.11.79

Lamp 1.11.79 accepts Business agent policy under the second agent class set, `rer-agent-classes/2`, limits public sending to what an operator published, lets an installation take its first Business trust through the version-only update, and sets up on Run Edit Run's managed hosting. Lamp pins rer 0.2.209, as 1.11.78 did.

- Each agent action is admitted only for the exact effect it planned, bound to the installation's signed policy, the paired deployment and the signed-in owner. A /2 grant needs a matching installation-local enrollment for this deployment and scope; until the Business records it, Lamp holds the grant. Requalify the destination after a restore. Grants issued under the earlier class set keep working while the signed predecessor policy they name is still current; reissue any bearer that carries no class-set version. Day-long Business bearers (1.11.78) work the same under /2: Stop and every policy revision still end them on their next request.
- An agent can start a new private incident draft or edit an existing one. A draft stays private, unscheduled and unattached to any channel. An agent edit that would remove the only retained copy of the draft's wording is refused with `incident_draft_last_copy_requires_operator`. Read tools run as planned effects, and Lamp refuses with `approval_evidence_changed` if the result changes before it is returned.
- After the policy is adopted, subscriber email, SMS and channel posts (including chat) for incident updates, incident reports, component changes and maintenance notices go out only when an operator published them. A delivery an agent published, or one queued earlier with no recorded operator origin, is suppressed for subscribers and SMS and rejected for channels with `publication_policy`. Existing component and maintenance notices keep an unknown origin. A restored queue keeps the requirement. If Lamp cannot read the evidence, the delivery stays queued and no failure mail is sent. Channel jobs published after adoption are dispatched before their retries are checked.
- An operator's existing maintenance schedule keeps its timers after adoption. A schedule an agent created needs an operator reschedule before its timers run.
- A custom-domain installation that holds no Business trust can take its first pairing through the version-only update: supply all five values `app.pair` returns (`RER_OWNER_CLAIM_ISSUER`, `RER_OWNER_CLAIM_INSTALLATION_ID`, `RER_OWNER_CLAIM_APP_ORIGIN`, `RER_OWNER_CLAIM_PUBLIC_KEYS`, `RER_BUSINESS_TRUST`) and run the same version-only command; routes, the custom domain and the import setting stay as they are, and the put-back crosses that pairing while the same five values stay supplied. A partial set, different values on a version that already holds trust, or removing the trust is refused before any write; use the standard `rer deploy` for those.
- On Run Edit Run's managed hosting, setup's own Wrangler calls (the core and company migrations and the page settings) now go through the platform's Cloudflare proxy, and the default page Worker is `lamp-page-<environment>`, the name managed hosting accepts. `LAMP_PAGE_WORKER` still wins. Nothing changes for an installation on its own Cloudflare account.
- Local development carries a Miniflare receive-loop patch; deployed Workers are unaffected.

### Upgrading from 1.11.78

1.11.79 adds five migrations: `0104_agent_effect_head.sql`, `0105_public_notice_authority.sql`, `0106_receiver_qualifications.sql`, `0107_publication_policy_floor.sql` and `0108_legacy_maintenance_timers.sql`. They apply in order, all five before the updated Worker starts (0107 needs 0104 and 0108 needs 0105). The same five apply from 1.11.77.

1. Record the serving Worker version ID; it is the put-back target. It is `receipt.provider.versionId` in `.rer/deploy/<environment>.json` and must be the only version serving in Cloudflare.
2. Let queued subscriber, SMS and channel deliveries finish.
3. Move the checkout to v1.11.79 and run `pnpm install --frozen-lockfile`.
4. A custom-domain installation updates in place with `rer deploy --version-only --environment production --env-file <input file>`, which applies the five migrations before it activates the new version. For an installation on your own Cloudflare account, put `RER_DEPLOY_TRUST=operator-trusted` in front; without it rer 0.2.209 picks an isolated deploy, which Lamp's version-only update and put-back refuse. A workers.dev installation uses the standard `rer deploy`.

Nothing else is needed: hosts, routes, the custom domain, secrets, Business pairing and the import setting stay as they are, and a paired installation keeps working on its current policy until the Business adopts a /2 policy. An installation already on Run Edit Run's managed hosting needs nothing new either: the platform supplies the proxy, and a page Worker set with `LAMP_PAGE_WORKER` keeps its name.

### Putting back to 1.11.78

The added schema stays in place and 1.11.78 ignores it, but 1.11.78 does not require an operator to have published a delivery: it sends every queued subscriber email, SMS and channel delivery, including agent-published ones and ones 1.11.79 held for lack of evidence. Deliveries 1.11.79 already suppressed or rejected are not restored by a put-back.

1. If the Business adopted a /2 policy, apply its signed Stop and withdraw this installation's /2 enrollment.
2. Review every queued subscriber email, SMS and channel delivery, deleting or letting finish what must not go out.
3. From this v1.11.79 checkout, before switching its source back, run `rer deploy --put-back <the version ID you recorded> --environment production --env-file <input file>`, with `RER_DEPLOY_TRUST=operator-trusted` in front on your own Cloudflare account and the same trust values supplied. No migration or data change is needed.
4. Then move the checkout back to v1.11.78 and run `pnpm install --frozen-lockfile`.

A workers.dev installation puts back with the standard `rer deploy` from a v1.11.78 checkout, after steps 1 and 2.
