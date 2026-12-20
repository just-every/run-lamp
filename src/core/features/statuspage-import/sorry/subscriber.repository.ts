import type { D1Database } from "../../../../../modules/import-kit/src/d1/types";
import type { ImportPlan } from "../../../../../modules/import-kit/src/d1/index";
import { inactiveReason } from "./subscribers";
import { sorryIntake } from "../door-plan";
import { subscriberReconciliation, type NativeSubscription } from "./subscriber-report";

/** Include the exact choices of existing inactive targets in the review
 * digest. A local edit after a no-effect catch-up preview invalidates it. */
export async function readInactiveHolds(db: D1Database, installationId: string) {
  const { results } = await db.prepare(`WITH RECURSIVE lineage(id) AS (
      SELECT head_id FROM ik_door_namespaces WHERE installation_id=?1 AND namespace='sorry'
      UNION SELECT p.previous_id FROM ik_door_plans p JOIN lineage l ON p.id=l.id
        WHERE p.installation_id=?1 AND p.namespace='sorry'
    ) SELECT s.id,s.destination,s.selection_mode AS mode,
    (SELECT json_group_array(component_id) FROM (SELECT component_id FROM subscriber_components
      WHERE subscriber_id=s.id ORDER BY component_id)) AS choices
    FROM subscribers s WHERE s.channel='email' AND s.state='deactivated' AND s.deactivation_reason=?2
      AND EXISTS (SELECT 1 FROM ik_provenance p JOIN ik_door_plans d ON d.job_id=p.job_id
        WHERE p.destination='lamp' AND p.target_kind='subscriber' AND p.target_id=s.id AND p.reversed=0 AND d.namespace='sorry'
          AND d.installation_id=?1 AND d.id IN (SELECT id FROM lineage))`)
    .bind(installationId, inactiveReason).all<{ id: string; destination: string; mode: string; choices: string }>();
  return new Map(results.map(({ id, ...row }) => [id, row]));
}

/** Only unreversed subscriber writes in this job's ancestry qualify. Read
 * state and choices together, including local changes after approval. */
export async function readSubscriberReconciliation(db: D1Database, jobId: string, plan: ImportPlan, review = false) {
  if (plan.namespace !== "sorry" || !sorryIntake(plan).inactive && !plan.entries.some(entry => entry.source.kind === "subscriber")) return;
  const { results } = await db.prepare(`WITH RECURSIVE lineage AS (
    SELECT job_id, previous_id, installation_id, namespace FROM ik_door_plans WHERE job_id=? AND namespace='sorry'
    UNION SELECT p.job_id, p.previous_id, p.installation_id, p.namespace FROM ik_door_plans p
      JOIN lineage l ON p.id=l.previous_id AND p.installation_id=l.installation_id AND p.namespace=l.namespace
  )
  SELECT json_extract(p.record_json,'$.sourceId') AS sourceId, s.id, s.destination, s.state, s.deactivation_reason, s.selection_mode,
    (SELECT json_group_array(component_id) FROM subscriber_components WHERE subscriber_id=s.id) AS choices
  FROM ik_provenance p JOIN subscribers s ON s.id=p.target_id
  WHERE p.destination='lamp' AND p.target_kind='subscriber' AND p.reversed=0 AND s.channel='email'
    AND json_extract(p.record_json,'$.sourceKind')='subscriber'
    AND p.job_id IN (SELECT job_id FROM lineage UNION SELECT ?)`).bind(jobId, jobId)
    .all<Omit<NativeSubscription, "components"> & { sourceId: string; choices: string }>();
  return subscriberReconciliation(plan, new Map(results.map(row => [row.sourceId, { ...row, components: JSON.parse(row.choices) }])), review);
}
