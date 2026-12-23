# Lamp 1.11.114

Your agent can now show you what Lamp would have done with your old status page's history before you switch, and Lamp tells your customers about changes it used to miss.

- **See it before you switch.** Open Settings, Move in, and read each past event beside what the old page did: what it showed, when, and how many people it told. Nothing is published and nobody is told.
- **Your agent can bring in a saved copy of a Sorry page.** That includes the people who follow it by email, with their choices. A copy loaded after the public import keeps the steps of your past updates. Text, Slack and Teams followers have to subscribe again.
- **Text message customers.** Your agent cannot send paid texts. Lamp now says how many text customers a notice left out, and one button texts them.
- **Planned work.** People are reminded again when work moves after its reminder, and about work you brought from your old page. Everyone who follows moved work hears about it, not only those told earlier. Each text starts with what happened to the work.
- **Incidents.** A backdated entry no longer silences later updates. When you resolve an alert rule's incident, the rule leaves it alone.
- **Fewer wrong notices.** An alert rule waits while its component is in announced maintenance. An update you send to nobody no longer reaches webhooks. A text that has waited an hour is not sent.
- **New email to your team.** If an alert rule changes your page without telling customers, Lamp emails your operators once per incident and component.

### Updating an existing installation

Apply migration 0110 with the application migrations. There is no backfill, setting or new grant. Keep rer 0.2.251, bindings, stores, migration ledgers and the lockfile.

If Twilio is connected, or once it is, the next scheduled run marks texts that have waited more than an hour as not sent, with the reason in the delivery log. Planned work imported earlier gets its day-before reminder from now on, so expect subscribers to hear about it. If an alert rule only claims a component's state, tell the operators that Lamp now emails them once per incident and component.

An agent can load a saved Sorry copy where a connected Business has turned on the import door; docs/moving-in.md gives the command. Only an owner or admin can still review a private preference batch in Lamp.

If the company is moving from another status page, run the dry run described in docs/agents.md and give the owner its page, /app/dry-run.

### Putting back

Restore signed v1.11.113 on the same installation and stores, and leave migration 0110 applied. The earlier code checks for a reminder before it writes one, so it runs on the new index. Do not recreate the old index: a window with two reminders would refuse it.
