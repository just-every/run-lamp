# Lamp 1.11.118

After an update from v1.11.116 or older to v1.11.117, a Lamp that is connected to a Business stops answering its agents about 15 minutes later. This version puts that right.

- **Who is touched:** a Lamp connected to a Business and updated to v1.11.117 from v1.11.116 or older. A Lamp without a Business is not, and neither is one that started with v1.11.117.
- **What happens there:** your Business sends Lamp your rules for agents again every few minutes, and each copy holds for at most 15 minutes. v1.11.117 took the copy an older version had stored for a different one and refused every new copy of the same rules. When the stored one ran out, Lamp refused every agent. Your status page, notices and sign-in went on.
- **What this version does:** it takes the next copy your Business sends, and your agents work again. That is a matter of minutes, about 15 at most. You do not have to connect again, make a key or say yes to anything.
- **What stays as strict as before:** rules that differ, a pause or an agent you stopped still need a newer decision from your Business. An altered copy of the same one is refused.

### Updating an existing installation

From v1.11.117 there is no migration, no new setting and no new dependency. **If you are still on v1.11.116 or older, come straight to this version** and read the update section of 1.11.117 in `CHANGELOG.md` as well: its five migrations and what you notice after them apply to you. Your agents then work through the update without the break.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into the checkout that deployed Lamp, with its `.rer/deploy` folder and the Business pairing lines kept.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

**On `workers.dev`,** use the standard deploy:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

To see that it worked, let an agent read something in Lamp, such as the list of components, about 15 minutes after the update.

If you cannot update a v1.11.117 whose agents have stopped, confirm a change to your rules for agents in your Business. Lamp takes the changed rules, and later copies of them.

### Putting back

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

**Back to v1.11.117:** agents go on working once this version has taken a copy of your rules. Before that, the fault returns.

**Back to v1.11.116 or older: your agents stop again, about 15 minutes later.** Those versions refuse a copy of the same rules once v1.11.117 or this version has stored one. One of these two helps, after the older version runs:

- Confirm a change to your rules for agents in your Business.
- Or have whoever deploys Lamp run this once on Lamp's database. It takes out one note the older versions do not know and changes no rule:

```sh
pnpm exec wrangler d1 execute <name of Lamp's database> --remote --command "UPDATE agent_door_state SET envelope=json_remove(envelope,'$.receipt_sha256') WHERE id=1"
```

Before you go back to v1.11.116, also read "Putting back" under 1.11.117 in `CHANGELOG.md`, about Send nothing to subscribers.
