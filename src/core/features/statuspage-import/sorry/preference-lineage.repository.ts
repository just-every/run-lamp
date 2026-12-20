import type { D1Sql } from "../../../../../modules/import-kit/src/d1/index";
import { guard } from "../../../../../modules/import-kit/src/d1/guards";
import { exactRows } from "../../../../../modules/import-kit/src/d1/sets";
import { sql } from "../../../../../modules/import-kit/src/door/store";
import { digest, requireEvidence } from "./preference-evidence";
import type { Row } from "../rows";

type Job = {
  id: string; namespace: string; mapping_version: string; principal_id: string; fingerprint: string;
  operation_key: string; total: number; checkpoint: number; destination: string; state: string;
};

export async function preferenceLineage(db: D1Database, key: string, head: string, guards?: D1Sql[]) {
  const { results } = await db.prepare(`WITH RECURSIVE lineage(id) AS (
    SELECT ? UNION SELECT d.previous_id FROM ik_door_plans d JOIN lineage l ON l.id=d.id
      WHERE d.namespace='sorry' AND d.installation_id=? AND d.previous_id IS NOT NULL)
    SELECT d.id,d.installation_id,d.namespace,d.complete,d.fingerprint,d.bundle_sha256,d.previous_id,d.job_id
    FROM ik_door_plans d JOIN lineage l ON l.id=d.id`).bind(head, key).all<{
      id: string; installation_id: string; namespace: string; complete: number; fingerprint: string;
      bundle_sha256: string; previous_id: string | null; job_id: string;
    }>();
  const plans = new Map(results.map(plan => [plan.id, plan]));
  const jobs = (await db.prepare(`SELECT id,namespace,mapping_version,principal_id,fingerprint,operation_key,
    total,checkpoint,destination,state FROM ik_jobs WHERE id IN (SELECT value FROM json_each(?))`)
    .bind(JSON.stringify(results.map(plan => plan.job_id))).all<Job>()).results;
  const owners = new Map<string, Job>();
  const byJob = new Map(jobs.map(job => [job.id, job]));
  for (let id: string | null = head; id !== null;) {
    const plan = plans.get(id);
    requireEvidence(plan && !owners.has(id) && plan.complete === 1 &&
      plan.installation_id === key && plan.namespace === "sorry", "job");
    const job = byJob.get(plan.job_id);
    requireEvidence(job && job.destination === "lamp" && job.operation_key === "door:" + id &&
      job.state === "completed" && job.total > 0 && job.checkpoint === job.total && job.fingerprint === plan.fingerprint &&
      job.namespace === "door:" + digest(["sorry", plan.bundle_sha256, id]), "job");
    owners.set(id, job);
    id = plan.previous_id;
  }
  guards?.push(...exactRows("ik_door_plans", Object.keys(results[0]), results), ...exactRows("ik_jobs", Object.keys(jobs[0]), jobs));

  // Include every live owner, including an unexpected extra. Verify that
  // each published source still has its matching job entry and claim.
  const scope = `FROM ik_provenance p JOIN ik_door_plans d ON p.job_id=d.job_id
    WHERE d.id IN (SELECT value FROM json_each(?)) AND p.reversed=0 AND p.target_kind IN ('component','group','source')`;
  const ids = JSON.stringify([...owners.keys()]);
  const claims = `EXISTS(SELECT 1 FROM ik_d1_entries e JOIN ik_sources s ON s.identity=e.source_identity
    JOIN ik_jobs j ON j.id=e.job_id WHERE e.job_id=p.job_id AND e.ordinal=p.ordinal AND e.owner_job_id=p.job_id
      AND e.source_identity=p.source_identity AND s.job_id=p.job_id AND s.mapping_version=j.mapping_version
      AND s.effects_hash=e.effects_hash AND s.source_hash=json_extract(p.record_json,'$.sourceHash'))`;
  const rows = (await db.prepare(`SELECT p.*,d.id AS owner, ${claims} AS claimed ${scope} ORDER BY p.target_kind,p.target_id`)
    .bind(ids).all<Row & { owner: string; claimed: number; record_json: string; target_kind: string; target_id: string }>()).results;
  requireEvidence(rows.every(row => row.claimed === 1 && row.destination === "lamp"));
  guards?.push(guard(sql(`(SELECT count(*) ${scope})=? AND NOT EXISTS(SELECT 1 ${scope} AND NOT ${claims})`, ids, rows.length, ids)));
  return { owners, results: rows.map(({ claimed, ...row }) => row) };
}
