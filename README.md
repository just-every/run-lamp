<p align="center">
  <a href="https://run-lamp.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/banner-dark.webp">
      <source media="(prefers-color-scheme: light)" srcset=".github/assets/banner-light.webp">
      <img src=".github/assets/banner-light.webp" width="100%" alt="Lamp: When something breaks, turn the light on.">
    </picture>
  </a>
</p>

<p align="center"><a href="https://run-lamp.com">run-lamp.com</a> · <a href="https://justevery.com">Part of Just Every</a> · <a href="LICENSE">MIT licensed</a></p>

<p align="center">
  <a href="https://justevery.com/#vol-lamp"><img src=".github/assets/media/preview.gif" width="800" alt="Lamp: an operator's words for who is affected, the impact and what still works fill the public page and email preview, the update is ready to publish, and the public status page shows Major outage"></a>
</p>
<p align="center"><a href="https://justevery.com/#vol-lamp"><b>Watch the full demo</b></a> · 51 seconds</p>

<p align="center">
  <img src=".github/assets/media/flow.webp" width="800" alt="The public status page's current status card: Major outage during the incident, then Operational once it is resolved">
</p>

<p align="center">
  <img src=".github/assets/media/screen-1.webp" width="800" alt="Lamp's incident composer: the brief of what is and is not known, numbered fields for who is affected, impact and what still works, and a live public-page preview"><br>
  <sub>Write the update from a brief of what you know, with the public page previewed as you type.</sub>
</p>

<p align="center">
  <img src=".github/assets/media/screen-2.webp" width="800" alt="Northwind's public status page showing Major outage, the Checkout is down incident with who is affected and what still works, and component uptime"><br>
  <sub>Customers see who is affected, what still works and when the next update is due.</sub>
</p>

# Lamp

Lamp is a self-hosted status page and incident communication desk for one
business. The operator app manages components, incidents, maintenance and
subscriber communication; its separate page host serves customer-facing status
information.

## Run it locally

On Linux, macOS or WSL2, paste this command into your terminal. It clones
the latest published Lamp release, installs its dependencies, makes you the
owner and prints the private `RER_OPEN` link that opens Lamp signed in. Git is
required. You can also copy the command from the [Run page](https://run-lamp.com/run).

```sh
curl -fsSL https://runeditrun.com/install.sh | sh && LAMP_TAG=$(curl -fsSI -o /dev/null -w '%{redirect_url}' https://github.com/just-every/run-lamp/releases/latest | sed -nE 's|.*/releases/tag/(v[0-9]+\.[0-9]+\.[0-9]+)$|\1|p') && test -n "$LAMP_TAG" && git clone --branch "$LAMP_TAG" --single-branch https://github.com/just-every/run-lamp.git run-lamp && (cd run-lamp && RER_OWNER_READY_TIMEOUT_MS=300000 "$HOME/.local/bin/rer" dev)
```

After the curl install, to make `rer` available by name in new terminals, run:

```sh
~/.local/bin/rer cli path
```

Paste the line it prints for your shell, then open a new Terminal window.
To start Lamp again later:

```sh
cd run-lamp
~/.local/bin/rer dev
```

## Update a local release checkout

Follow the [local update guide](docs/updating.md#update-a-local-installation)
to back up your data and stop Lamp. Then run this from your `run-lamp` folder
to fetch and switch to the latest published tag.

```sh
LAMP_TAG=$(curl -fsSI -o /dev/null -w '%{redirect_url}' https://github.com/just-every/run-lamp/releases/latest | sed -nE 's|.*/releases/tag/(v[0-9]+\.[0-9]+\.[0-9]+)$|\1|p') && test -n "$LAMP_TAG" && git fetch origin "refs/tags/${LAMP_TAG}:refs/tags/${LAMP_TAG}" && git switch --detach "refs/tags/$LAMP_TAG"
```

The local update guide covers setup, verification and restart after switching.

## Owner guides

The app host serves Lamp's public documentation at `/docs`. Start with the
[overview](docs/overview.md), then choose a task:

- [Install](docs/install.md) or [run Lamp locally](RUN-LOCALLY.md).
- [First-run setup](docs/first-run.md), [components and groups](docs/components-and-groups.md),
  [incidents and updates](docs/incidents-and-updates.md), and [maintenance](docs/maintenance.md).
- [Public page](docs/public-page.md), [subscribers and notifications](docs/subscribers-and-notifications.md),
  [monitoring alerts](docs/alerts-from-monitoring-tools.md), [AI assistance](docs/ai-assistance.md),
  and [operators](docs/operators-and-sign-in.md).
- [Domains](docs/domains.md), [move-in](docs/moving-in.md),
  [backups and recovery](docs/backups-and-recovery.md), and [updating](docs/updating.md).

## Source and tooling versions

The [Run page](https://run-lamp.com/run) launch command clones the latest
published release into `run-lamp`. The first launch allows up to five minutes
for the owner-entry check, which can include a Chromium download.
After that, run `~/.local/bin/rer dev` from the same folder. The exact
`@runeditrun/rer` pin is in `package.json` under `devDependencies`, locked in
`pnpm-lock.yaml`. `package.json` and `RELEASE.json` name this checkout's Lamp
version. To use a published release, choose a tag from the
[releases page](https://github.com/just-every/run-lamp/releases), then clone it
and start it (replace `vX.Y.Z` with your chosen tag):

```sh
git clone --branch vX.Y.Z https://github.com/just-every/run-lamp.git lamp
cd lamp && ~/.local/bin/rer dev
```

Then follow the documentation inside that checkout, which matches its tools.

`~/.local/bin/rer --version` prints the `rer` you installed on its first line and the version
this checkout pins on its second. Inside the checkout every `rer` command runs the
pinned version once the checkout's dependencies are installed (`~/.local/bin/rer dev` and
`~/.local/bin/rer install` install them); the installed `rer` only starts it.

Node 22.20.0 and pnpm 10.12.4 are pinned. `rer` downloads and uses that Node
version when your shell has a different one, and says so when it starts. Every
command in the guides runs through `rer`, except
[removing a deployment](docs/deploy.md#remove-an-installation) and
[backing up or restoring a hosted one](docs/backups-and-recovery.md#back-up-a-hosted-installation),
which need Node 22 or later on your PATH (no global pnpm).

## Deploy and verify

- **Free:** you run Lamp's open source yourself in your own Cloudflare account,
  with no Run Edit Run charge. The commands in this guide are this path.
- **Assisted:** Run Edit Run installs and maintains Lamp for you, while it stays
  in your own Cloudflare account and GitHub repository (early access).
- **Managed:** Run Edit Run hosts and runs Lamp for you (waitlist only).

Compare them on [Run Edit Run plans](https://runeditrun.com/pricing).

Managed hosting includes mail: you need no provider account or mail key. RER
fills and hides `MAIL_PROVIDER=rer`, `MAIL_FROM`, `MAIL_RELAY_URL` and the private
`MAIL_API_KEY`. Free and Assisted hosting keep your own Resend or SendGrid account,
authenticated sender and API key, using `MAIL_FROM_ADDRESS`, `MAIL_DKIM_SELECTOR`
and `MAIL_PROVIDER_API_KEY` when email is enabled. You can set `MAIL_PROVIDER=none`
and use `rer signin` for terminal owner entry. Email sign-in, invitations and
subscriber email need an enabled mail provider.
[Deploy to Cloudflare](docs/deploy.md) is one guided page: it explains each input
in the order the dry run asks for it, including how to authenticate a sending
domain at SendGrid or Resend, and keeps them in a private
[input file](docs/deploy.md#step-1-make-a-private-input-file).
You can also export the input names in the calling shell. The
[input reference](docs/deployment-reference.md) distinguishes required owner
values from secrets that `rer` generates on a first deploy.

Use `rer` from the project root with the pin declared in `package.json`;
`~/.local/bin/rer --version` shows the installed CLI first and the checkout's pin second.
Before a command that builds or verifies the checkout,
stop a running development server with `~/.local/bin/rer dev --stop` or a production preview
with `~/.local/bin/rer preview --stop`.

```sh
~/.local/bin/rer deploy --dry-run --environment production --env-file "$HOME/.config/lamp/production.env" --owner-name "Alex Morgan"
~/.local/bin/rer deploy --environment production --env-file "$HOME/.config/lamp/production.env" --owner-name "Alex Morgan"
```

Replace `Alex Morgan` with your name. The dry run validates and compiles locally without contacting Cloudflare. A
deployment validates owner inputs, provisions or reuses resources, applies
migrations, builds and uploads the Worker with secrets, and checks application health.
Run `~/.local/bin/rer verify` separately for the full source and browser checks; deployment does
not run the verifier. The deploy ends by naming the sign-in address (your
`LAMP_APP_HOST`). Use the same environment on later deploys.
To change your owner name or sign-in email, open **Settings → Team → Operators**
and save it under **Owner account**. Confirm a new address in the same signed-in
session. The setup configuration seeds the first owner. See [changing the owner account](docs/operators-and-sign-in.md#change-your-owner-account).

For terminal entry to the hosted owner account, use
`~/.local/bin/rer signin --environment production --env-file "$HOME/.config/lamp/production.env"`
from the deploying checkout with the default `lamp-<environment>` resource prefix.
It prints a private, single-use link without sending email; see
[terminal sign-in](docs/operators-and-sign-in.md#terminal-entry-for-the-hosted-owner)
for custom prefixes and other prerequisites.
To retire an installation, run this from the Lamp folder that deployed it, with the same environment and input file
(it needs Node 22 or later on your PATH; the [removal guide](docs/deploy.md#remove-an-installation) gives the record limits):

```sh
node scripts/remove-deployment.mjs --environment production --env-file "$HOME/.config/lamp/production.env" --yes
```

Before `~/.local/bin/rer verify`, stop the active development server or production preview
with the corresponding command above. A passing source verifier does not
establish hosted readiness or provider delivery; record each installation's
acceptance evidence separately in [ACCEPTANCE.md](ACCEPTANCE.md).

## Your own domain

The public and operator hosts must be distinct. See [Hostnames and your own domain](docs/domains.md)
for Cloudflare zone and DNS steps.

## Maintainer references

- [CONTRACT.md](CONTRACT.md) defines Lamp's product behavior; [BASELINE.md](BASELINE.md)
  holds the shared security and data guarantees.
- [OPERATIONS.md](OPERATIONS.md) is the technical reference for Cloudflare
  provisioning, remote archives and recovery. Local data recovery uses the
  [canonical local sequence](RUN-LOCALLY.md#back-up-and-restore-local-data).
- [AUTHORING.md](AUTHORING.md) explains source selection and publication.
- [CHANGELOG.md](CHANGELOG.md), [RELEASE.json](RELEASE.json), and
  [HANDOVER.md](HANDOVER.md) record release and adoption information.

Preserve applied migration history. Back up data and the source revision before
an update, restore into an empty destination when needed, and verify the exact
candidate before adoption.

<!-- Run Edit Run fleet, 2026-11-16: clarify the checkout rer pin and installed CLI version. -->
