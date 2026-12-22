# Lamp 1.11.112

An agent can now move a company from Statuspage without its subscribers going silent, tell the page's owner who heard about each maintenance notice and whether the audience grows, and learn why it may not replace a waiting draft.

- **Subscribers keep hearing after a move.** The import itself still sends nothing. After it, the next live update of an open incident reaches the carried subscribers on the channels you name. The first change, extension or cancellation of planned work reaches the subscribers to its components. Before, both reached nobody except the people who followed that one incident. Unconfirmed, unsubscribed and deactivated subscribers receive nothing.
- **The move takes fewer steps.** `scripts/move-in-statuspage.mjs` lists every record that stays behind, with the reason. When one address has several Statuspage records, Lamp settles them from their own states and dates, and never subscribes someone who left. The pairs it cannot settle are named together in one refusal. A dry run that was interrupted continues with the same command.
- **Old addresses keep working.** The old address of every public imported record redirects to it. Before, only the most recent records did.
- **Say who heard about maintenance.** `lamp.maintenance.reach` returns, for each notice of a window and each channel, how many it was meant for, accepted, delivered, bounced, failed and still waiting.
- **Say whether the audience grows.** `lamp.subscribers.changes` returns the totals at the start and end of a period, with joins, confirmations and departures by cause.
- **Know why a draft is in the way.** `lamp.incidents.inspect` returns `pending_draft` when a saved draft holds a public incident: whose it is, any schedule, whether the agent may replace it, and why not.

What Lamp did not record is unknown in both new tools, never zero.

### What changes for people already using it

- **An agent is now refused where text messages would be sent.** `lamp.maintenance.cancel` on an imported window answers `paid_channel_requires_operator` when text subscribers chose its components. It used to be accepted, and nobody was told. `lamp.maintenance.extend` answers the same. Texts cost money, so a person makes that change in Lamp, and everyone hears about it.
- **Agents hear about two refusals before anyone is asked to approve.** `lamp.incidents.update` and `lamp.incidents.resolve` answer `paid_notification_requires_operator` if someone follows the incident by text, and all three publishing tools answer `incident_draft_incomplete` if the draft does not say who is affected and how.
- **Pages that already moved in are included, from any source.** The next live update of an incident they imported, and the first change to a window they imported, now reach their active subscribers.

### What still needs a person

- Before the import: enable the text message countries your subscribers use. Afterwards: verify the sending domain, move the hostname's DNS, and point the monitoring tool at Lamp.
- Publishing an update, or changing maintenance, that would send a paid text message. Moving maintenance that has not started.
- A draft that is scheduled, that another operator saved, or that Lamp prepared and a person reviewed.
- Telling Slack subscribers about the move. Statuspage does not export them.

The move command needs a connected Business that has turned on this installation's import door. Otherwise the owner gives the same files to Move in. Someone who subscribes to the page and also follows an open incident has two subscriptions, as in Lamp itself, and receives one message for each.

### Updating an existing installation

Existing grants keep working. There is no migration, backfill or new scope. Keep rer 0.2.251, bindings, stores, migration ledgers and the lockfile.

- `lamp.maintenance.reach` and `lamp.subscribers.changes` need `lamp:read`.
- If this page moved in from another service and has an open imported incident or a planned imported window, its next update or change now reaches the carried subscribers. Check that the old service no longer sends its own messages first.

Have connected agents list the tools again. See docs/agents.md for each step, and docs/moving-in.md for the order to switch over from Statuspage.

### Putting back

Pause new requests, and finish or reject pending approvals. Restore signed v1.11.111 on the same installation and stores. Only the code changes, and no stored data changes shape. The two new tools and `pending_draft` go away.

A page that moved in with this version keeps its incidents, windows, subscribers and their choices. The same files still read as already imported. These things change back:

- **An imported open incident goes quiet again.** Its next update reaches only the people who follow that incident, even if this version already reached everyone. Tell the others another way, or stay on this version until it is resolved.
- **An imported window depends on whether this version sent a notice about it.** If it did, later changes still reach the people it told. If it did not, a change or cancellation tells nobody, and the agent is not refused when text subscribers chose its components.
- **Old addresses of imported records beyond the most recent ones answer 404 again.** The addresses of recent and open records keep working.
- **A new export in which one address has several different records is refused again** until the rows are reconciled by hand.
