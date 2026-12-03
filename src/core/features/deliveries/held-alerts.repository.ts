import { HELD_DIGESTED_AT, HELD_DISMISSED_AT, HELD_RELEASED_AT, dismissedOperatorAlertSql, heldOperatorAlertSql } from "./mail-off";

export interface HeldOperatorAlert { id: string; aggregateId: string; payloadJson: string; createdAt: string; dismissed: boolean }
export interface HeldAlertDigest { id: string; aggregateId: string; payloadJson: string }

const inIds = (alias: string) => `${alias}.id IN (SELECT value FROM json_each(?1))`;
const mark = (key: string) => `payload_json=CASE WHEN json_valid(payload_json) THEN json_set(payload_json,'$.${key}',?2) ELSE payload_json END`;

/** Operator alerts held while no mail sender was bound, and the one-time step that settles them once one is. */
export function createHeldAlertsRepository(db: D1Database) {
  return {
    async list(): Promise<HeldOperatorAlert[]> {
      const rows = await db.prepare(`SELECT n.id,n.aggregate_id AS aggregateId,n.payload_json AS payloadJson,n.created_at AS createdAt,
          ${dismissedOperatorAlertSql("n")} AS dismissed
        FROM notification_outbox n WHERE ${heldOperatorAlertSql("n")} ORDER BY n.created_at,n.id`).all<Omit<HeldOperatorAlert, "dismissed"> & { dismissed: number }>();
      return rows.results.map(row => ({ ...row, dismissed: row.dismissed === 1 }));
    },
    /** One transaction. The summarised rows are completed only if every one is still held, so an isolate that
     * read the same rows a moment later finds nothing left; the digests are queued only if this call completed
     * them (marked with this call's time). Dismissed rows complete unsent; young rows are due again once. */
    async settle(input: { digested: string[]; digests: HeldAlertDigest[]; dismissed: string[]; released: string[]; now: string }): Promise<void> {
      const digested = JSON.stringify(input.digested), count = input.digested.length;
      await db.batch([
        db.prepare(`UPDATE notification_outbox AS n SET completed_at=?2,locked_at=NULL,updated_at=?2,${mark(HELD_DIGESTED_AT)}
          WHERE ${inIds("n")} AND ${heldOperatorAlertSql("n")}
            AND (SELECT count(*) FROM notification_outbox m WHERE ${inIds("m")} AND ${heldOperatorAlertSql("m")})=?3`).bind(digested, input.now, count),
        ...input.digests.map(digest => db.prepare(`INSERT INTO notification_outbox(id,kind,aggregate_id,payload_json,available_at,attempts,locked_at,completed_at,failed_at,last_error,created_at,updated_at)
          SELECT ?4,'operator-alert',?5,?6,?2,0,NULL,NULL,NULL,NULL,?2,?2
          WHERE (SELECT count(*) FROM notification_outbox m WHERE ${inIds("m")} AND m.completed_at=?2 AND json_extract(m.payload_json,'$.${HELD_DIGESTED_AT}')=?2)=?3
          ON CONFLICT DO NOTHING`).bind(digested, input.now, count, digest.id, digest.aggregateId, digest.payloadJson)),
        db.prepare(`UPDATE notification_outbox AS n SET completed_at=?2,locked_at=NULL,updated_at=?2,${mark(HELD_DISMISSED_AT)}
          WHERE ${inIds("n")} AND ${heldOperatorAlertSql("n")} AND ${dismissedOperatorAlertSql("n")}`).bind(JSON.stringify(input.dismissed), input.now),
        db.prepare(`UPDATE notification_outbox AS n SET failed_at=NULL,attempts=0,available_at=?2,locked_at=NULL,updated_at=?2,${mark(HELD_RELEASED_AT)}
          WHERE ${inIds("n")} AND ${heldOperatorAlertSql("n")} AND NOT ${dismissedOperatorAlertSql("n")}`).bind(JSON.stringify(input.released), input.now),
      ]);
    },
  };
}

export type HeldAlertsRepository = ReturnType<typeof createHeldAlertsRepository>;
