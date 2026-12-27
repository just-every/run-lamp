import { createUlid } from "../../../shared/ids";
import { readOperatorMail } from "./operator-mail.repository";
import { followUpsQueries, followUpsQueryFor } from "./query.repository";
import type { FollowUpRow } from "./types";

export function createFollowUpsRepository(db: D1Database) {
  return {
    operatorMail: (alertIds: string[]) => readOperatorMail(db, alertIds),
    async list(now: string, includeReminders: boolean): Promise<FollowUpRow[]> {
      const groups = await db.batch<FollowUpRow>(followUpsQueries.map(query => db.prepare(`${query} SELECT f.* FROM follow_ups f
        WHERE NOT EXISTS(SELECT 1 FROM follow_up_dismissals d WHERE d.follow_up_id=f.id AND d.occurrence=f.occurrence)`).bind(now, Number(includeReminders))));
      return groups.flatMap(group => group.results).sort((a,b) => a.due_at.localeCompare(b.due_at) || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
    },
    async dismiss(id: string, occurrence: string, reason: string, operatorId: string, now: string, includeReminders: boolean): Promise<boolean> {
      const followUpsQuery = followUpsQueryFor(id);
      if (!followUpsQuery) return false;
      const auditId = createUlid();
      const [result] = await db.batch([
        db.prepare(`${followUpsQuery} INSERT INTO follow_up_dismissals(follow_up_id,occurrence,operator_id,reason,created_at)
          SELECT id,occurrence,?,?,? FROM follow_ups WHERE id=? AND occurrence=? AND failure_message IS NOT NULL
            AND EXISTS(SELECT 1 FROM oa_operators WHERE id=? AND status='active')
          ON CONFLICT(follow_up_id,occurrence) DO NOTHING RETURNING follow_up_id`)
          .bind(now,Number(includeReminders),operatorId,reason,now,id,occurrence,operatorId),
        db.prepare(`INSERT INTO audit_entries(id,entity_type,entity_id,action,operator_id,reason,payload_json,created_at,updated_at)
          SELECT ?,'follow-up',?,'follow-up.dismissed',?,?,json_object('occurrence',?),?,? WHERE changes()=1`)
          .bind(auditId,id,operatorId,reason,occurrence,now,now),
      ]);
      return result.results.length === 1;
    },
  };
}

export type FollowUpsRepository = ReturnType<typeof createFollowUpsRepository>;
