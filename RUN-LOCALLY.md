# Run it locally

Lamp runs on your computer without a Cloudflare account or mail credentials;
development mail is silently suppressed. Copy the Linux, macOS or WSL2
launch command from the [Run page](https://run-lamp.com/run).

Git is required; the installer brings Node when needed and rer brings pnpm.
The command clones the latest published release into `run-lamp` and starts it.
The release's first owner-entry check can include a Chromium download. The
one-liner allows up to five minutes for that check. Start from the same
checkout next time with `rer dev`.

After the curl install, if `~/.local/bin` is missing from your PATH, run the
installer's Bash line once to make the command available now and in future
terminals:

```sh
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc && export PATH="$HOME/.local/bin:$PATH"
```

For another shell, `"$HOME/.local/bin/rer" cli path` prints its line. Run the
remaining commands from the `run-lamp` folder.

The exact `@runeditrun/rer` pin is in `package.json` under `devDependencies`,
locked in `pnpm-lock.yaml`. From this folder, `rer --version` prints the installed
CLI first and the checkout's pin second. After dependencies are installed,
every command here runs that pin; the installed CLI starts it. `rer describe`
reports the commands and tooling in use.
Choose a published tag from the [releases page](https://github.com/just-every/run-lamp/releases)
and use that checkout's own instructions and pinned tooling. See
[source and tooling versions](README.md#source-and-tooling-versions).
rer selects the project's pinned Node 22.20.0 and pnpm 10.12.4, downloading its
Node version when needed even if your shell has a newer Node.

Building the separate Run site needs no network access. Its **Published at
site build** link appears only when the build is given a published tag in
`LAMP_SITE_PUBLISHED_RELEASE_TAG`, as the Run site deployment does.

## Start Lamp

To set up a company from its answers, save the private file in the checkout,
then run the following commands. The [first-run guide](docs/first-run.md#set-up-from-company-answers)
includes a complete example with a named owner, page profile and components.

```sh
chmod 600 answers.json
rer setup --answers answers.json --non-interactive
rer dev
```

Earlier local setups could save SendGrid as the default even though local
mail is off. If a repeat setup asks for a sender or provider key, add
`"MAIL_PROVIDER": "none"` to your local answers file and rerun setup with
the same owner. Keep the existing database and private settings.

For a local trial with an automatically prepared owner, run this command.

```sh
rer dev
```

On first launch, `rer dev` installs locked dependencies and prepares a local
owner automatically. When ready, it prints `RER_READY` with the app address and
`RER_OPEN` with your private one-click owner entry link. Open the `RER_OPEN`
link to work as the owner; no email is needed. Keep that link private.
On current source, the first start gives Chromium up to five minutes to
download before starting the app and checking the owner link.

Local mail is not sent or retained, and there is no local inbox. Test emailed sign-in and subscriber delivery on a hosted installation
with its real mail provider and mailbox.

The local addresses serve three different purposes:

- `RER_READY` names the operator app on the selected hostname (`127.0.0.1` by
  default). Use `RER_OPEN` to sign in.
- For the business's public status page, use `localhost` with the same app port.
  For example, if `RER_READY` is `http://127.0.0.1:8899`, open
  `http://localhost:8899/` for the public page.
  With `rer dev --host localhost --port 8899`, the app uses `localhost` and
  the public page uses `http://status.localhost:8899/`. Lamp prints both addresses.
- `RER_SITE` names a separate preview of Lamp's static run site: the product
  homepage and Run page. It uses the first free port above the app's port.
  It does not show the business's live public status page. Use the exact
  `RER_SITE` address printed by `rer dev`.

`rer dev --stop` stops development, including its run-site preview.
`rer preview --stop` stops the fixed production app preview. If a port is
already occupied, choose another with `--port P`.

## Back up and restore local data

Stop the active server before exporting, importing, transferring an archive or
resetting data. If `rer dev` is running, stop it with `rer dev --stop`; if
`rer preview` is running, use `rer preview --stop` instead. Export the archive
before any reset. The following sequence restores this checkout and signs back
in as the owner recorded in the archive:

```sh
rer dev --stop
rer export --output exports/lamp.rer
rer reset --yes
rer import --input exports/lamp.rer --yes
rer setup
rer dev
```

When `rer setup` asks, use the Owner's current sign-in email in the archive.
After an import, run setup before restarting Lamp so its local private settings
match that restored owner.

The recovery owner can sign in after import. Other restored operators need a
fresh invitation using their existing email and role. Their past work stays
linked to their account.

Local passkeys must be enrolled again after restoring an archive. Start Lamp
with `rer dev --host localhost`, open the private `RER_OPEN` link as the owner,
and choose **Settings → Sign-in → Set up a local passkey**.

To move the archive to a fresh checkout, stop the source server before exporting.
Copy the archive into the destination checkout at `exports/lamp.rer` (create the
folder there if needed). On the destination, keep the local install empty: do
not run setup or create records before import. Then install the project, import,
run setup with the same owner, and start Lamp:

```sh
rer install
rer import --input exports/lamp.rer --yes
rer setup
rer dev
```

An older backup still holds the people deleted after it was made, and still counts as
subscribed whoever stopped news since. When you restore one, name your newest backup
of the same Lamp too:

```sh
rer import --input exports/older.rer --journal exports/newest.rer --yes
```

If a subscriber was deleted or an operator erased in between, Lamp refuses, changes
nothing and asks you to restore the newest one instead. Whoever stopped news in between
stays stopped, and the restore says how many they are. Without `--journal` it cannot
know, and all those people are back: remove them again before you publish.

A backup from an earlier Lamp restores the same way, including one made before
Lamp 1.8.0: the restore adds the audit entry migration 0033 writes for each
earlier component state change, as updating that installation in place would.

These `rer export` and `rer import` commands move a local installation. To back
up the Cloudflare installation this checkout deployed as `production`, run
`rer export --target remote --output exports/hosted`; it writes Lamp's hosted
archive folder, which `node scripts/import.mjs` restores. See [Backups and
recovery](docs/backups-and-recovery.md) and the technical [Cloudflare archive
reference](OPERATIONS.md#portable-backups-and-restore).

Run `rer describe` for the installed command and flag reference.

<!-- Run Edit Run fleet, 2026-11-16: clarify the checkout rer pin and installed CLI version. -->
