import { loadPlans } from "../../../../../modules/import-kit/src/d1/plans.ts";
import type { SorryRead } from "./read.ts";
import type { SorryUpdate } from "./schema.ts";
import { keptSteps, projectedSteps, updateStatus } from "./notices.ts";

/** Sorry's public answers name each update's step (Identified, Monitoring); its
 * answers with a token do not. When the page came from its public address first,
 * keep the steps that import recorded instead of guessing them from the times. */
export async function keepKnownSteps(db: D1Database, installationId: string, read: SorryRead) {
  const guessed = (notice: SorryRead["data"]["incidents"][number]) => notice.incident_updates.filter(update => update.authored_status === null);
  const notices = [...read.data.incidents.map(notice => ({ kind: "incident" as const, notice })), ...read.data.maintenance.map(notice => ({ kind: "maintenance" as const, notice }))]
    .filter(({ notice }) => guessed(notice).length);
  if (!notices.length) return;
  const { results } = await db.prepare(`WITH RECURSIVE lineage(id, depth) AS (
    SELECT head_id, 0 FROM ik_door_namespaces WHERE installation_id=?1 AND namespace='sorry' AND head_id IS NOT NULL
    UNION SELECT p.previous_id, l.depth+1 FROM ik_door_plans p JOIN lineage l ON l.id=p.id WHERE p.installation_id=?1 AND p.previous_id IS NOT NULL)
    SELECT j.id FROM lineage l JOIN ik_door_plans p ON p.id=l.id JOIN ik_jobs j ON j.id=p.job_id AND j.destination='lamp' ORDER BY l.depth`)
    .bind(installationId).all<{ id: string }>();
  // Newest first, one plan in memory at a time, and only until every step is known.
  for (const { id } of results) {
    const waiting = notices.filter(({ notice }) => guessed(notice).length);
    if (!waiting.length) break;
    const job = await db.prepare("SELECT id, plan_json FROM ik_jobs WHERE id=?").bind(id).first<{ id: string; plan_json: string }>();
    const plan = job && (await loadPlans([job], db as never)).get(id);
    if (!plan) continue;
    const saved = new Map(plan.entries.filter(entry => !entry.erased).map(entry => [`${entry.source.kind}:${entry.source.sourceId}`, entry.source.payload as { raw?: { updates?: SorryUpdate[] } }]));
    for (const { kind, notice } of waiting) {
      const authored = new Map(saved.get(`${kind}:${notice.id}`)?.raw?.updates?.map(update => [`${notice.id}:${update.id}`, updateStatus(kind, update.state)]));
      for (const update of guessed(notice)) {
        const status = authored.get(update.id);
        if (!status) continue;
        update.status = status;
        delete update.authored_status;
        for (const affected of update.affected_components ?? []) affected.new_status = status === "resolved" ? "operational" : "degraded_performance";
      }
      if (guessed(notice).length) continue;
      const note = read.accounting.find(row => row.kind === kind && row.sourceId === notice.id && row.reason.includes(projectedSteps));
      if (note) note.reason = note.reason.replace(projectedSteps, keptSteps);
    }
  }
}
