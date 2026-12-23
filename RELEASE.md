# Lamp 1.11.117

A company on Instatus, Statuspage or Better Stack can move its status page, its history and its subscribers with its agent, and run both pages side by side until it is sure. People who left the old service hear nothing more from Lamp.

- **People who left stay left.** Copy the old list again whenever you like. Whoever left there since the last copy is stopped here too, and whoever came back is subscribed again. The dry run names for you who joined, who left, and who differs between the two lists. Your agent gets the numbers, not the addresses.
- **Send nothing while the old page speaks.** Settings → Notifications has a new switch, Send nothing to subscribers. While it is on, no email, text, webhook, chat message or social post goes out and nobody can subscribe. Turning it off never sends what waited. It is off until somebody turns it on. Notices to you and your team go on.
- **One message each.** Somebody who follows both your page and an incident at the same address gets each update once.
- **Your agent brings in saved Instatus and Better Stack exports.** It could do that for Statuspage and Sorry already. Copying a list writes to nobody.
- **See the new page before its name moves.** Lamp shows you the whole public page while the address still leads to the old one, and says so.
- **Planned work that is over in fact can be closed quietly,** without a late notice to anybody.
- **Alarm addresses stay when the page moves.** They now use the hostname you sign in on. An address you copied earlier keeps working while the page's hostname leads to Lamp.
- **The guide covers the way there and the way back** for Instatus, Statuspage and Better Stack, with who to tell by hand.
- **What your agent asks reaches you.** When an agent has to wait for your yes, it now gets what it needs to put the question in front of you in your Business. Open Lamp from the Business once and you can answer there, also in a Lamp without email.
- **Let an agent you run in.** Under Settings → Team → Operators you can make a key for an agent such as Claude Code or Codex, choose what it may do, and stop it on the same page.
- **The dry run tells you the truth on workers.dev.** It refuses an update the real run would refuse, and it runs for a linked Lamp without the two hostnames.
- **An older backup no longer brings deleted people back** when you name your newest backup beside it.

### Updating an existing installation

This release adds five migrations, `0111` to `0115`. They only add to the store: no subscriber, incident or setting changes, and no customer is written to. The rer pin moves to 0.2.282 and the lockfile with it. There is no new setting. Keep the `.rer/deploy` folder of the checkout that deployed Lamp, and keep the Business pairing lines in the input file.

First note the Worker version that `/health` on the app host names: it is the way back. Then bring this release into that checkout. Which command you run depends on Lamp's address.

**On your own domain,** as a Cloudflare route or a custom domain:

```sh
rer install
rer deploy --version-only --environment production --env-file <input file>
```

This applies the migrations and changes the Worker version. It works from v1.11.116, also with a key that has no rights on routes or DNS.

**On `workers.dev`,** where Lamp runs as two Workers, use the standard deploy. It updates both:

```sh
rer install
rer deploy --environment production --env-file <input file>
```

What you notice after the update:

- An agent's request that was waiting for a yes is closed. The agent asks again.
- To say yes to an agent, make a key for one or turn imports on, open Lamp from your Business once, or sign out and sign in again by email. A session from before the update, from setup or from `rer signin` can still read, pause agents and take access away.
- Slack, Teams, webhooks and email go on as before. Send nothing to subscribers is off.

### Putting back

**First look at Settings → Notifications. If Send nothing to subscribers is on, v1.11.116 does not know it: it sends the next news to everybody, and what is still waiting can go out as well.** Turn the switch off first, which settles what waited, and publish nothing until you are sure.

On your own domain:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

Run it from the same checkout, before you switch its source back. On `workers.dev`, switch the checkout's source back to v1.11.116 instead, and run `rer install` and the standard deploy again.

Only the code changes. The added tables stay and v1.11.116 works with them. Imported records and subscribers stay, and no email is caused by going back. An agent key made in this version does nothing in v1.11.116.
