import type { IncidentDraftInput } from "../../shared/schemas";
import { untouchedPreparationSql } from "./repository";

// An ordinary wording edit may keep the previous wording in each field, or
// rely on a complete, attributed update already retained on this incident.
// Review, correction and preparation associations are cleared by a normal save.
// Lamp's own untouched preparation restates the public update, so it holds no last copy.
const snapshotSql = `WITH retained AS (
  SELECT d.*, CASE
    WHEN d.id IS NULL THEN 'no-prior-draft'
    WHEN ${untouchedPreparationSql("d")} THEN 'lamp-preparation'
    WHEN d.author_operator_id=? AND d.lifecycle=? AND (d.next_update_at IS NULL OR d.next_update_at IS ?)
      AND instr(?,d.customer_impact)>0 AND instr(?,d.affected_audience)>0
      AND instr(?,d.what_still_works)>0 AND instr(?,d.details)>0 THEN 'edited-draft'
    ELSE (SELECT u.id FROM incident_updates u WHERE u.incident_id=i.id
      AND d.component_changes_json='[]' AND d.page_paths IS NULL
      AND u.author_operator_id=d.author_operator_id AND u.lifecycle=d.lifecycle
      AND u.next_update_at IS d.next_update_at AND u.customer_impact=d.customer_impact
      AND u.affected_audience=d.affected_audience AND u.what_still_works=d.what_still_works
      AND u.details=d.details ORDER BY u.id LIMIT 1)
    END AS survivor
  FROM incidents i LEFT JOIN incident_drafts d ON d.incident_id=i.id
  WHERE i.id=? AND i.deleted_at IS NULL AND COALESCE(d.id,'-')=?
    AND d.scheduled_publish_at IS NULL AND COALESCE(d.scheduled_channels_json,'[]')='[]'
    AND d.reviewed_at IS NULL AND d.reviewed_by_operator_id IS NULL AND d.corrects_update_id IS NULL
    AND (d.id IS NULL OR ${untouchedPreparationSql("d")}
      OR NOT EXISTS (SELECT 1 FROM incident_agent_draft_preparations p WHERE p.incident_id=i.id AND p.active=1))
)
SELECT json_array(survivor,id,lifecycle,customer_impact,affected_audience,what_still_works,details,
  next_update_at,author_operator_id,created_at,updated_at,page_paths,component_changes_json) AS snapshot
FROM retained WHERE survivor IS NOT NULL`;

export async function retainedDraftEdit(db: D1Database, incident: string, draft: string, operator: string, wording: IncidentDraftInput) {
  const values = [operator, wording.lifecycle, wording.nextUpdateAt, wording.customerImpact,
    wording.affectedAudience, wording.whatStillWorks, wording.details, incident, draft];
  const snapshot = await db.prepare(snapshotSql).bind(...values).first<string>("snapshot");
  return snapshot && { snapshot, guard: { sql: `(${snapshotSql})=?`, values: [...values, snapshot] } };
}
