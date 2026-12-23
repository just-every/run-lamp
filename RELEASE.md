# Lamp 1.11.115

The dry run before a switch no longer flatters Lamp, a maintenance email says the same as your page, and customers hear once that an incident is over.

- **A dry run you can decide on.** It used to count people Lamp could not reach. It now leaves out channels you have not connected and people who follow a part Lamp does not have, and says how many there are. Where the old page's history does not show who did better, it says that nobody can tell, and why. Give your agent the old page's own export: an import alone cannot answer everything.
- **Maintenance emails match your page.** When the end of running work moves, the email says In progress, as the page does. It used to say Scheduled.
- **A title that names the wrong time.** If you move work called “Database upgrade until 10:40”, Lamp tells you that the title still says 10:40 and lets you change it in the same step. Lamp never changes a title by itself.
- **One end for each incident.** Publishing the same Resolved text a second time is refused, and nobody is written to again. New wording from you still goes out, and so does the end of an incident you reopened.
- **Start planned work early.** You or your agent can start it before its planned time, also when it would start by itself. Customers hear of the start once, and no reminder follows.
- **Approvals.** A request from your agent stays valid when a customer joins or leaves while it waits. It says the most subscriptions it may reach and shows times in your page's timezone. Overview lists the requests waiting for you.
- **Moving in.** The guide now says how to turn on the import door for a Lamp you deploy yourself.

### Updating an existing installation

There is no migration, backfill, setting or new grant. Keep rer 0.2.251, bindings, stores, migration ledgers and the lockfile.

The update itself writes to no customer. Email already waiting leaves once, as before. The stored public pages are built again on the first run after the update.

Finish or reject waiting agent requests before you update. One made by v1.11.114 may be refused once and then has to be asked again.

If a company policy limits how many people an agent may reach, check that number. Lamp now measures the most subscriptions a request may reach, never fewer than 10, and one more for the public page, so a limit below 11 now applies to every notice an agent sends to subscribers.

An agent can now call lamp.maintenance.start with the lamp:publish scope it already has. A resolution that repeats the published text and was scheduled before the update is held with its draft, and nobody is written to.

If you ran a dry run in v1.11.114, run it again with the old page's own export before you decide.

### Putting back

Restore signed v1.11.114 on the same installation and stores. Only the code changes, and no stored data changes shape. Finish or reject waiting agent requests first. The public pages are built again, and no email is caused by going back.

v1.11.114 again calls running work Scheduled in the email about a moved end, writes to followers again when a Resolved is repeated, and gives the earlier dry run answer. Work you started early stays started.
