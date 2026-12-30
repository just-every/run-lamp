# Lamp 1.11.132

Your public history, feeds and brief now match what happened when an entry is made late or corrected.

**A late resolution no longer announces a recovery that did not happen.** If you resolved an incident with a past time while another incident still held the component down, the incident page and both history pages said "Slow → Working". They now say the component remains down, as they already did when you resolved it on time. Lamp looks at what held the component at the time you chose, so a problem that has ended since still counts and one that began later does not. The preview shows the same words. Status, downtime and exports were right and have not changed.

Entries published this way before the update are corrected when read. Their stored records stay as they were. Lamp cannot correct an entry whose component you have since deleted, and it leaves imported history as the old page told it. Follow-up webhooks about an old entry repeat its original component changes.

**The brief follows a correction.** When you edit a published update, the open **Brief** shows the new wording at once. A draft Lamp prepared earlier keeps its words and says its source was corrected. The note goes once you save your own changes to that draft.

**Feeds say when work happens.** Atom and RSS now show the affected components and the window each maintenance notice announced, so a notice that changes only the dates makes sense. A component's feed keeps a late correction to an older incident even after many newer ones have been resolved.

**A dry run no longer guesses who was told.** It compares what the two pages show. It lists channel counts separately, marks missing counts as unknown and no longer claims that equal numbers mean the same people.

The overall uptime figure is now added up before it is rounded. It could read 30.60% beside a component's own 30.61%.

Three older faults remain. After a late resolution, Lamp can refuse the next late entry on the same component and say it cannot reconstruct the state history. Your draft stays and nothing is published. If you detach a component from an incident, that day's detail loses the link to the incident but keeps its downtime. In the rare time zones where a date came round again just after midnight, such as St John's in 2009, some minutes can fall on the wrong day. Dates in 2026 are right.

We checked this release with invented records and simulated email. No real message was sent.

### Updating an existing installation

From v1.11.131 there are no migrations, new dependencies or settings. For an earlier installation, read the update and return instructions for each intervening release in `CHANGELOG.md`.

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

Check the new version at `/health` on the app host. Lamp rebuilds its public pages and feeds on the first scheduled run after the deploy. If you resolved an incident with a past time while something else held its component, open that incident's page and check the last entry. Feed entries keep their IDs and times, so a feed reader may keep the text it already has. Lamp sends no notice for any of this.

Make a new dry run if you relied on an earlier one to retire a notice script. Earlier runs still open and say what they cannot show.

### Putting back

Return to signed v1.11.131 on the same stores. Practise first on a stopped, isolated copy that cannot send. Never go back with notifications waiting. Keep all later updates, drafts, subscriber choices and settings. Do not restore an old database, replay an import or resend updates.

On your own domain, run this from the same checkout before switching its source back.

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

Check the returning version at `/health` and confirm the latest incident and draft. On v1.11.131 the entries this version corrected on reading say "Working" again, and a new late resolution has the old fault. Those published on v1.11.132 keep their words. A dry run made on v1.11.132 does not open there. Run it again.

For older installations, v1.11.115 can attempt held notices on return because it does not enforce the pause. Keep delivery isolated and avoid returning to that version with notices waiting.
