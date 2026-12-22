# Lamp 1.11.110

An agent can now take a failing check through to a closed public notice: find the draft its alert opened, name the component the way customers know it, keep the notice up to date, and close it once every monitor behind it has recovered.

- **Find the draft an alert opened.** `lamp.incidents.drafts` lists the drafts your operator can edit or publish now, with the ID, revision, opening time and components. It also returns the revision of a draft the agent saved and lost. It leaves out alert titles, wording, other operators' drafts and Lamp's own untouched reminder.
- **Name components for customers.** `lamp.components.edit` renames, describes, shows or hides a component at the revision the agent last read. Monitors, history and subscribers stay with it, and nobody is notified. The approval summary shows a change that customers can see.
- **Keep updating after Lamp's reminder.** Ten minutes before a promised update, Lamp saves its own private reminder draft. It used to lock the agent out of its own notice. The agent's next draft now replaces it. A draft that a person saved is still protected.
- **See notices that are already open.** `lamp.incidents.inspect` on an untouched alert draft returns `open_public_incidents`: the open public notices on the same components. The agent can update one of those instead of publishing a second.
- **See why slow-response events open no draft.** Lamp still refuses them from Uptime, and now says that only outages open drafts.

### Closing can now be refused where it used to succeed

A notice can no longer close while another monitor on one of its components is still failing, even if that failure opened a separate private draft. Each of those monitors must have been recovered for five minutes. This applies to people, agents and scheduled updates. The agent gets `incident_recovery_required` with the reason. If the check itself is wrong, correct it so that it passes and reports a recovery, because pausing or removing it reports none.

A person can still close early: publish the resolution in Lamp and give a reason. An agent cannot. A notice that an approved alert rule published keeps that rule's own recovery.

### Updating an existing installation

Existing grants keep working, and there is no migration, backfill or new scope. Keep rer 0.2.251, the frozen dependencies, bindings, stores and migration ledgers.

The two new tools use existing scopes:

- `lamp.incidents.drafts` needs `lamp:read`, from an operator who can draft incidents.
- `lamp.components.edit` needs `lamp:publish`, from an owner or admin. Reading the component's ID and revision with `lamp.components.list` needs `lamp:read`. A change that customers can see follows the company's external and live rules, so it may wait for approval. An edit to a component that stays hidden follows the standard rule.

Have connected agents list the tools again. See docs/agents.md for the steps from a new page to its first notice.

### Putting back

Pause new requests, and finish or reject pending approvals. Restore signed v1.11.109 on the same installation and stores. Only the code changes, and no stored data changes shape. Component names, descriptions and visibility that an agent edited stay as they are, and a person can change them in Components. The two new tools go away, Lamp's reminder can lock an agent out of its notice again, and a notice can again close while another monitor on its component is failing.
