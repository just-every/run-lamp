# Lamp 1.11.119

Whoever stopped your news stays stopped, also when you undo an import, copy an older list again or restore an older backup beside your newest one. And Lamp's own pages now promise only what Lamp does.

- **Undoing an import subscribes nobody who stopped.** Until now, undoing a later copy of your old list subscribed again whoever that copy had stopped, and your next notice reached them. Now they stay stopped, whoever stopped them: the person, the old service, you, an agent or a failing address. Move in says beside an import how many people that is before you undo it, and the result says it again.
- **An older list brings nobody back.** A list from Instatus, Better Stack or Statuspage that you saved before somebody left still names them. Once a copy has shown Lamp that they left, that older list no longer subscribes them. The dry run says so beside their record. Whoever subscribes again at the old service afterwards, or on your page, does get news.
- **You can undo a copy that brought somebody back,** also after they were sent a notice. They are stopped again.
- **A local restore keeps later stops.** Name your newest backup with `--journal` when you restore an older one. Whoever stopped news in between stays stopped, and the restore says how many they are.
- **Unsubscribe links in earlier mail go on working** after your page gets another name, as long as the former name still leads to Lamp. Until now they answered Not found, and the person kept getting news.
- **Your agent can read who stopped and how,** by ID, channel, time and cause, never with an address. It can also ask how many people stay stopped before it undoes an import.
- **The homepage and the run page are exact.** They say that you put Lamp online on your own Cloudflare account, that email goes out through your own mail provider, that a reworded update keeps its old wording in your audit log, and what Managed hosting does not offer yet. The pictures show the words Lamp really uses.

**What Lamp still cannot know:** a page data file, a full archive restored on a hosted Lamp, or a local backup restored without `--journal` holds only the stops made before it was saved. Use your newest file. Whoever a wrong or incomplete list stopped also stays stopped after an undo, so read who left in the dry run before you copy.

### Updating an existing installation

From v1.11.117 and v1.11.118 there is no migration, no new setting and no new dependency. If you are still on v1.11.116 or older, come straight to this version and read the update section of 1.11.117 in `CHANGELOG.md` as well: its five migrations and what you notice after them apply to you.

The update writes to nobody and subscribes or stops nobody. People an earlier undo or an older list already subscribed again are not found by it: compare Subscribers with the people who left your old service, and remove whoever should not be there.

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

To see that it worked, open Move in: a finished import says how many people stay stopped if you undo it.

### Putting back

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Only the code changes. Whoever is stopped stays stopped, records and subscribers stay, and no email is caused by going back.

**After going back, do not undo an import and do not copy an older list.** The earlier versions subscribe people again who had stopped. An unsubscribe link on a former page name answers Not found again there.

Back to v1.11.118 or v1.11.117, agents of a connected Business go on working. Before you go back to v1.11.116 or older, read "Putting back" under 1.11.118 and 1.11.117 in `CHANGELOG.md`: those versions refuse your agents until one more step.
