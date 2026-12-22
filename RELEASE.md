# Lamp 1.11.111

An agent can now carry a week of incidents and maintenance on its own: say when a problem really began, replace the update Lamp prepared, correct a wrong notice, extend and finish maintenance, and answer how long a component was down.

- **Give an incident its true start.** `lamp.incidents.draft` accepts `opened_at` on a new incident. Customers read that start, and downtime counts from it. The approver sees it, and a future time is refused. Without it, an incident starts when the alert that opened it arrived, or else at its first publication. It no longer starts when a private draft was saved.
- **Correct a notice so it points at what it corrects.** `lamp.incidents.draft` accepts `corrects_update_id`. The page marks the new update as a correction of the old one, and the approver sees the words being corrected.
- **Extend and complete maintenance.** `lamp.maintenance.extend` moves the end of maintenance in progress and tells the customers already notified about it. `lamp.maintenance.complete` finishes it once the work has ended. Moving maintenance that has not started stays with a person, and so does any change that would send a paid text message.
- **Answer the uptime question.** `lamp.components.uptime` returns one component's uptime and downtime for up to 31 days, its 90-day figure, and each stretch it was not shown as Operational, with the cause.
- **Know what showing or hiding a component does.** Preparing a component says that it is hidden and how to show it. The approval to show one names the state customers will see, its note, and that incidents already published on it appear too. The approval to hide one says that incidents affecting only hidden components leave the page. Publishing an incident that nobody can see says so.

### What changes for people already using it

- **Reviewed reminder drafts stay with people.** A reminder draft that Lamp prepared, and that a person reviewed but did not save, is no longer offered to agents, and no tool can publish or replace it. A person can save it, which makes it that person's draft, or publish it.
- **A corrected incident keeps its real end.** A correction published after an incident was resolved, by an agent or a person, no longer moves the time it was resolved. The page, the public API and the `incident.resolved.v1` event all give the real end.
- **Both uptime figures now count from the same start.** They still count partial problems differently. The 90-day figure counts each published state for as long as it was shown. The all-time record counts the whole incident at its worst state until it is resolved. If a component has no recorded history that goes back to the start, the 90-day figure counts from publication. Incidents published before this version keep the start they have.
- **Badly formed header or footer HTML no longer makes saving fail.** Some malformed characters in the custom header or footer made Lamp answer "Operation unavailable". They are now saved, and show as replacement characters. This updates parse5 to 8.1.1, which fixes a published security advisory.

### Updating an existing installation

Existing grants keep working, and no tool needs a new one. There is no migration, backfill or new scope. Keep rer 0.2.251, bindings, stores and migration ledgers. Install this release's own lockfile: parse5 moves to 8.1.1 and entities to 9.0.0.

- `lamp.components.uptime` needs `lamp:read`, from an operator who can read availability reports.
- `lamp.maintenance.extend` and `lamp.maintenance.complete` need `lamp:publish`. They follow the company's external and live rules, so they may wait for approval.
- `opened_at` and `corrects_update_id` are inputs to `lamp.incidents.draft`, which needs `lamp:draft`.

Have connected agents list the tools again. See docs/agents.md for each step.

### Putting back

Pause new requests, and finish or reject pending approvals. Restore signed v1.11.110 on the same installation and stores. Only the code changes, and no stored data changes shape. The three new tools go away, and `lamp.incidents.draft` ignores `opened_at` and `corrects_update_id` without saying so.

- **An incident with an earlier start keeps it.** The page, history, API and uptime figures keep the time already counted. A draft saved with a start and first published on v1.11.110 also keeps that start, but its 90-day figure counts only from publication.
- **A corrected notice stays linked to the notice it corrects, and its incident keeps its real end.** A further correction published on v1.11.110 moves the end to the time of that correction, as before. An agent cannot link one there. A person can.
- **Extended maintenance keeps its new end.** With automatic completion on, Lamp completes it at that end and tells customers. Otherwise a person extends or completes it.

A reminder draft that a person reviewed but did not save can be offered to agents again. Malformed characters in the custom header or footer can make saving fail again, and v1.11.110 brings back parse5 8.0.1.
