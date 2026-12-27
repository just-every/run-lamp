# Lamp 1.11.122

You and your visitors now see the same dates, losses and maintenance windows, also when the clocks change. And when you move planned work, the earlier announcement no longer disappears.

- **Days start at midnight on your page.** Around a clock change, Lamp could start a day an hour early or late. In Sydney, an outage just before midnight counted towards the next day. The status page, the reports and their downloads now use the same start of day.
- **Percentages are exact.** A day that was up for 45.00% could read 44.99%. Lamp still never rounds up.
- **Each day says what it lost.** A day's bar names the weighted minutes lost and the worst state. That also holds when your shortest incident length keeps the incident out of History. Its title stays hidden there, but the bar no longer says that no notice was published.
- **Every announced window stays readable.** Under Maintenance, open **Window history** on a row. Visitors find the same on the maintenance page and in History: each planned window, what an extension moved, a new title, and the wording used at the time.
- **Recorded work stands apart from the plan.** Finished work shows when it really started and ended, and how long that took. If the clocks changed in between, each time shows its own UTC offset.
- **Check a change before you send it.** **Preview notice** now also works when you change dates or extend a window. It publishes nothing.
- **Two days and longer keep their minutes.** 48 hours and 20 minutes used to read "2 days". It now reads "2 days 20 min", for incidents too.

**What Lamp cannot tell you**

- **Windows announced before this update** kept their wording, but not the dates announced with it. Lamp then says "Window at announcement unavailable".
- **Work without a recorded finish** says "Completion time unconfirmed". A planned end does not prove that the work was done.
- **Recorded work is not downtime.** It is the time between start and completion.

### Updating an existing installation

From v1.11.117 to v1.11.121 there is no migration, no new setting and no new dependency. If you are still on v1.11.120 or older, come straight to this version and read the update section of 1.11.121 in `CHANGELOG.md` as well. From v1.11.116 or older, read the one of 1.11.117 too: its five migrations and what you notice after them apply to you.

The update itself writes to nobody and changes no stored record. Lamp works out the figures again from the same history. If your page's time zone changes its clocks, a past percentage or a day's bar can therefore change a little.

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

To see that it worked, open `/health` on the app host: it names another Worker version than the one you noted.

**The public page follows a little later.** Lamp keeps finished pages and shows the earlier one until it builds the next: when you publish something, or at the regular refresh about every five minutes. You need not clear anything.

### Putting back

On your own domain, from the same checkout before you switch its source back:

```sh
rer deploy --put-back <previous version ID> --environment production --env-file <input file>
```

On `workers.dev`, switch the checkout's source back instead, and run `rer install` and the standard deploy again.

**Change only the code and keep the same database.** Do not restore an older copy or a D1 bookmark. That would lose the record of what was sent, and Lamp could send it again.

Going back to v1.11.121 sends nothing again. The earlier figures and the shorter maintenance history return with the next page build. The announced windows stay stored and show again when you return to this version. **A window you announce or move while you are back on v1.11.121** keeps its wording but not its dates.

Back to v1.11.121, v1.11.120, v1.11.119, v1.11.118 or v1.11.117, agents of a connected Business go on working. Before you go back to v1.11.120 or older, read "Putting back" under the versions in between in `CHANGELOG.md`.
