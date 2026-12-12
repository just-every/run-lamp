import type { D1Database } from "../../../../../modules/import-kit/src/d1/types";
import type { ImportPlan } from "../../../../../modules/import-kit/src/d1/index";
import { subscriberReconciliation, type NativeSubscription } from "./subscriber-report";

/** Only unreversed subscriber writes in this job's ancestry qualify. Read
 * state and choices together, including local changes after approval. */
export async function readSubscriberReconciliation(db: D1Database, jobId: string, plan: ImportPlan, review = false) {
  if (plan.namespace !== "sorry" || !plan.entries.some(entry => entry.source.kind === "subscriber")) return;
  const { results } = await db.prepare(`WITH RECURSIVE lineage AS (
    SELECT job_id, previous_id, installation_id, namespace FROM ik_door_plans WHERE job_id=?
    UNION SELECT p.job_id, p.previous_id, p.installation_id, p.namespace FROM ik_door_plans p
      JOIN lineage l ON p.id=l.previous_id AND p.installation_id=l.installation_id AND p.namespace=l.namespace
  )
  SELECT json_extract(p.record_json,'$.sourceId') AS sourceId, s.id, s.destination, s.state, s.selection_mode,
    (SELECT json_group_array(component_id) FROM subscriber_components WHERE subscriber_id=s.id) AS choices
  FROM ik_provenance p JOIN subscribers s ON s.id=p.target_id
  WHERE p.destination='lamp' AND p.target_kind='subscriber' AND p.reversed=0 AND s.channel='email'
    AND p.job_id IN (SELECT job_id FROM lineage UNION SELECT ?)`).bind(jobId, jobId)
    .all<Omit<NativeSubscription, "components"> & { sourceId: string; choices: string }>();
  return subscriberReconciliation(plan, new Map(results.map(row => [row.sourceId, { ...row, components: JSON.parse(row.choices) }])), review);
}
