import type { SourceRecord } from "../../../../modules/import-kit/src/types";
import type { Accounting } from "./rows";

const fieldsByKind: Record<string, string[]> = {
  component: ["automation_email"],
  incident: ["incident_impacts", "metadata", "reminder_intervals", "attachments", "postmortem_body_last_updated_at", "postmortem_ignored", "postmortem_notified_subscribers", "postmortem_notified_twitter"],
  maintenance: ["metadata", "scheduled_reminded_at", "attachments"],
  subscriber: ["obfuscated_channel_name", "workspace_name", "skip_confirmation_notification", "purge_at"],
};
const updateFields = ["custom_tweet", "tweet_id", "twitter_updated_at", "wants_twitter_update", "deliver_notifications", "attachments"];

/** Summarize populated source-only fields by name. Neither an automation
 * address nor a social message belongs in an agent's migration receipt. */
export function noteSourceOnlyFields(item: Accounting, record: SourceRecord) {
  const raw = record.payload as Record<string, unknown>;
  const fields = (fieldsByKind[record.kind] ?? []).filter(name => raw[name] != null);
  if (Array.isArray(raw.incident_updates)) {
    const updates = raw.incident_updates as Array<Record<string, unknown>>;
    for (const name of updateFields) {
      if (updates.some(update => update[name] != null)) fields.push(`incident_updates[].${name}`);
    }
  }
  if (!fields.length) return;
  item.sourceOnlyFields = fields;
  item.reason += ` The saved response retains ${fields.join(", ")}. These provider fields have no matching native field or describe historical actions that Lamp does not replay.`;
}
