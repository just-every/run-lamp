import { ToolRefusal } from "../../../modules/agent-door/index.ts";

/** What an agent reads when Lamp refuses a call: what happened, and what moves the work on. */
const words = {
  // Who may do this
  native_permission_required: ["The person this agent acts for may not do this in Lamp, or this page is not open to agents for it.",
    "Leave this to the owner or an admin in Lamp, and carry on with other work."],
  policy_unset: ["This works only under the company policy of a linked Business.", "Ask the owner to link Lamp to the Business and set its policy."],

  // The call
  invalid_arguments: ["The arguments do not fit together.", "Check them against this tool's description and inputSchema, then call again. Nothing was changed."],
  not_found: ["Nothing in Lamp has that ID.", "Read the current ID with Lamp's list tools, then call again."],
  component_not_found: ["A component named here is not on this status page.", "Read the current IDs with lamp.components.list, then call again."],
  revision_conflict: ["This changed after you read it. Nothing was saved.", "Read it again, check that your change is still right, and call again with the new revision and a new idempotency_key."],
  read_plan_missing: ["Lamp lost this read before it finished.", "Make the same read again."],

  // Incidents
  incident_not_found: ["No incident with that ID is open to this agent. Another person may own its draft.", "Find it with lamp.incidents.list, or lamp.incidents.drafts for a draft."],
  incident_draft_required: ["This incident has no saved draft of yours to publish.", "Save the wording with lamp.incidents.draft, then publish with the revision it returns."],
  incident_draft_incomplete: ["The draft lacks something its publication needs.", "Say who is affected and what they notice, give an active notice a next update time in the future, save the draft and publish the new revision."],
  incident_lifecycle_conflict: ["This tool does not fit where the incident stands.", "Use lamp.incidents.declare for the first notice, lamp.incidents.update for a later one, and lamp.incidents.resolve for a draft whose lifecycle is Resolved."],
  incident_schedule_requires_operator: ["A person scheduled this draft.", "Leave it to that person. They can change or publish it in Lamp."],
  incident_review_required: ["Company rules ask a second person to review this draft before it is published.", "Ask a colleague of its author to review it in Lamp, then publish."],
  incident_title_published: ["This title is already public.", "Leave the title out and save the rest."],
  incident_opened_by_alert: ["An alert opened this draft, so it stays with that alert.", "Leave it. It closes when the alert recovers, or a person can delete it in Lamp."],
  incident_already_resolved: ["This incident has already ended.", "Send no second ending."],
  incident_recovery_required: ["Lamp has not yet seen this incident recover.", "Wait for the recovery, then resolve with the same revision and a new idempotency_key. Say how things stand with lamp.incidents.update meanwhile."],
  corrected_update_not_found: ["The update to correct is not one of this incident's published updates.", "Read the update IDs with lamp.incidents.list."],

  approval_evidence_changed: ["The draft changed after it was checked. Nothing was published.", "Read the incident again and publish the current draft with a new idempotency_key."],

  // Who hears
  publication_plan_missing: ["Lamp lost the plan for this change before it ran. Nothing was published.", "Read the current record and call again with a new idempotency_key."],
  recipient_scope_changed: ["The people who would hear this changed while it was being prepared. Nothing was published.", "Read the current record and call again with a new idempotency_key, so that the right audience is approved."],
  publication_audience_changed: ["More people would hear this than when it was checked. Nothing was published.", "Read the incident again and publish with a new idempotency_key, so that the right audience is approved."],
  publication_policy_changed: ["Lamp publishes only what a person sends since its data was restored. Nothing was published.", "Ask a person to publish it in Lamp."],
  publication_delivery_unsupported: ["This publication would reach people in a way an agent may not. Nothing was published.", "Ask a person to publish it in Lamp."],
  paid_channel_requires_operator: ["This would send text messages that cost money.", "Ask a person to do this in Lamp."],
  paid_notification_requires_operator: ["Someone who follows this incident gets text messages, which cost money.", "Ask a person to publish it in Lamp."],

  // Maintenance
  maintenance_not_scheduled: ["This maintenance is no longer scheduled.", "Read its state with lamp.maintenance.list."],
  maintenance_not_in_progress: ["This maintenance is not in progress.", "Read its state with lamp.maintenance.list."],
  maintenance_end_not_later: ["The new end is not later than the current one.", "Choose a later end, or finish now with lamp.maintenance.complete."],

  // Moving in and connected tools
  ambiguous_monitor_mapping: ["This source has the same monitor more than once.", "Ask a person to keep one row for each monitor in Lamp under Settings, Connected tools."],
  preference_batch_unavailable: ["Lamp cannot use this batch of preferences. Nothing was saved.", "Review the upload again with lamp.subscribers.review_sorry_inactive and use the batch it returns."],
  dry_run_unavailable: ["This Lamp cannot run a dry run.", "Carry on with the move without one. The owner's deployment decides this."],
  dry_run_subscribers_required: ["Lamp holds too many different subscribers to count them for each event.", "Give subscribers as counts and call again."],
  dry_run_period_too_long: ["This period holds more history than one dry run can take.", "Choose a shorter period and call again."],
} satisfies Record<string, [message: string, next: string]>;

export type Refusal = keyof typeof words;

/** `reason` replaces the general words where the tool knows more. The other details go to the agent as they are. */
export function refusal(code: Refusal, details: Record<string, unknown> & { reason?: string } = {}) {
  const [message, next] = words[code];
  return new ToolRefusal(code, details.reason ?? message, { next, ...details });
}
