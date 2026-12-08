import { ToolRefusal } from "../../../modules/agent-door/index.ts";
import type { EffectGuard } from "../../../modules/agent-door/effect-types.ts";

export async function evidenceDigest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function requireGuard(db: D1Database, guard: EffectGuard) {
  return db.prepare(`SELECT CASE WHEN (${guard.sql}) THEN 1 ELSE json('Lamp effect evidence changed') END`)
    .bind(...guard.values);
}

// Only a private first notice with no later work qualifies. Explicitly bind
// every field of the draft and all native incident attachments, including
// author, scheduling, private wording, state, row identity and revision.
const otherRecords = [
  "incident_attachments", "chat_previews", "incident_reports", "alert_receipts", "alert_group_members",
  "incident_impact_changes", "incident_communication_owners", "report_waivers", "report_reminders",
  "incident_agent_draft_preparations", "incident_subscriptions", "social_posts", "vendor_dependencies",
  "vendor_evidence", "incident_update_reminder_work", "incident_report_reminder_work",
];
const snapshot = `SELECT json_array(i.id,i.reference,i.title,i.lifecycle,i.opened_at,
  i.resolved_at,i.created_by_operator_id,i.created_at,i.updated_at,i.peak_impact,i.impact_override,
  d.id,d.lifecycle,d.affected_audience,d.customer_impact,d.what_still_works,d.details,
  d.next_update_at,d.author_operator_id,d.created_at,d.updated_at,d.component_changes_json,
  d.reviewed_at,d.reviewed_by_operator_id,d.corrects_update_id,d.page_paths,d.scheduled_channels_json,
  (SELECT json_group_array(json(item)) FROM (
    SELECT json_array(c.id,c.component_id,c.component_name,c.state,c.relationship,c.created_at,
      c.updated_at,c.published_at,c.detached_internal) item FROM incident_components c
      WHERE c.incident_id=i.id ORDER BY c.id)),
  (SELECT json_group_array(json(item)) FROM (
    SELECT json_array(n.id,n.body,n.author_operator_id,n.created_at,n.updated_at) item
      FROM incident_internal_notes n WHERE n.incident_id=i.id ORDER BY n.id))
  ) AS snapshot FROM incidents i JOIN incident_drafts d ON d.incident_id=i.id
  WHERE i.id=? AND d.id=? AND i.created_by_operator_id=? AND d.author_operator_id=i.created_by_operator_id
    AND d.scheduled_publish_at IS NULL AND i.deleted_at IS NULL AND i.public_hidden=1
    AND NOT EXISTS (SELECT 1 FROM incident_updates WHERE incident_id=i.id)
    AND NOT EXISTS (SELECT 1 FROM incident_status_pages WHERE incident_id=i.id)
    AND NOT EXISTS (SELECT 1 FROM component_claim_events WHERE cause_type='incident' AND cause_id=i.id)
    AND NOT EXISTS (SELECT 1 FROM alert_rule_runs WHERE incident_id=i.id OR source_incident_id=i.id)
    AND NOT EXISTS (SELECT 1 FROM alert_rule_evidence WHERE source_incident_id=i.id)
    AND NOT EXISTS (SELECT 1 FROM alert_rule_windows WHERE source_incident_id=i.id)
    AND NOT EXISTS (SELECT 1 FROM statuspage_import_targets WHERE kind='incident' AND id=i.id)
    ${otherRecords.map(table => `AND NOT EXISTS (SELECT 1 FROM ${table} WHERE incident_id=i.id)`).join("\n")}`;

export async function draftEvidence(db: D1Database, id: string, draft: string, operator: string) {
  const values = [id, draft, operator];
  const value = await db.prepare(snapshot).bind(...values).first<string>("snapshot");
  if (!value) throw new ToolRefusal("effect_evidence_unavailable");
  return { digest: await evidenceDigest(value), guard: {sql: `(${snapshot})=?`, values: [...values, value]} };
}

export function withGuard(left: EffectGuard, right: EffectGuard): EffectGuard {
  return { sql: `(${left.sql}) AND (${right.sql})`, values: [...left.values, ...right.values] };
}
