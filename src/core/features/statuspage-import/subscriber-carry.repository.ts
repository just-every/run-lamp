import type { D1Sql } from "../../../../modules/import-kit/src/d1";
import { carrySubscriberBatch, CARRY_BATCH_SIZE, type CarryBatchResult, type CarryCounts } from "../../platform/mail/subscriber-carry";
import type { AppBindings } from "../../app/types";

export interface SubscriberCarryReport {
  counts: CarryCounts;
  failures: { message: string; remaining: number }[];
  remaining: number;
  message: string;
  retryable: boolean;
  code?: string;
  retryAt?: string;
}

type CarryRow = CarryCounts & {
  source: string; cursor: number; remaining: number;
  state: "pending" | "local" | "failed" | "complete";
  lease_until: string | null; error_code: string | null; message: string | null; retry_at: string | null;
};

const completed = "The relay accounted for every eligible subscriber in this move.";
const leaseUntil = () => new Date(Date.now() + 60_000).toISOString();
const now = () => new Date(Date.now()).toISOString();

function report(row: CarryRow, failures: SubscriberCarryReport["failures"]): SubscriberCarryReport {
  const busy = !!row.lease_until && row.lease_until > now();
  const { carried, already_confirmed, skipped_invalid, skipped_left, skipped_duplicate } = row;
  const message = busy ? "Subscriber carry is in progress."
    : row.state === "complete" ? completed
    : row.message ?? "Subscriber carry is waiting. Retry in Move in to continue.";
  const retryAt = busy ? row.lease_until : row.retry_at;
  return {
    counts: { carried, already_confirmed, skipped_invalid, skipped_left, skipped_duplicate },
    remaining: row.remaining, message, failures, retryable: row.state === "failed" || row.state === "pending",
    ...(row.error_code && !busy ? { code: row.error_code } : {}), ...(retryAt ? { retryAt } : {}),
  };
}

export function createSubscriberCarryRepository(db: D1Database, bindings: Pick<AppBindings, "MAIL_RELAY_URL" | "MAIL_API_KEY">) {
  async function read(id: string, authority: D1Sql) {
    const params = [id, ...(authority.params ?? [])];
    const [status, attempts] = await db.batch([
      db.prepare(`SELECT * FROM ik_door_subscriber_carry WHERE job_id=? AND (${authority.sql})`).bind(...params),
      db.prepare(`SELECT message,remaining FROM ik_door_subscriber_carry_failures WHERE job_id=? AND (${authority.sql}) ORDER BY id`).bind(...params),
    ]);
    const row = status.results[0] as CarryRow | undefined;
    return row ? report(row, attempts.results as SubscriberCarryReport["failures"]) : undefined;
  }

  /** Only the lease holder can acknowledge a batch. After an interrupted request,
   * replaying its unacknowledged batch is safe: the relay counts addresses it already holds. */
  async function run(id: string, authority: D1Sql, retry = false) {
    const lease = crypto.randomUUID();
    const admitted = `EXISTS (SELECT 1 FROM ik_jobs WHERE id=? AND state='completed') AND (${authority.sql})`;
    const fence = [id, ...(authority.params ?? [])];
    // An untouched receipt can finish locally in one write. A prior relay lease
    // means the first batch may already have reached the relay, even at cursor -1.
    if (!bindings.MAIL_RELAY_URL) {
      const local = await db.prepare(`UPDATE ik_door_subscriber_carry SET state='local',
        message='No mail relay was configured for this move. ' ||
          CASE WHEN remaining=1 THEN '1 subscriber was' ELSE remaining || ' subscribers were' END || ' carried in Lamp only.',
        remaining=0 WHERE job_id=? AND state='pending' AND cursor=-1 AND lease_id IS NULL AND ${admitted}
        RETURNING job_id`).bind(id, ...fence).first();
      if (local) return read(id, authority);
    }
    const claim = await db.prepare(`UPDATE ik_door_subscriber_carry SET lease_id=?,lease_until=?
      WHERE job_id=? AND (state='pending' OR (state='failed' AND ?))
        AND (lease_until IS NULL OR lease_until<=?) AND (retry_at IS NULL OR retry_at<=?) AND ${admitted}
      RETURNING *`).bind(lease, leaseUntil(), id, retry ? 1 : 0, now(), now(), ...fence).first<CarryRow>();
    if (!claim) return read(id, authority);

    const failed = async (outcome: Extract<CarryBatchResult, { ok: false }>) => {
      await db.prepare(`UPDATE ik_door_subscriber_carry SET state='failed',error_code=?,message=?,retry_at=?,
          remaining=(SELECT count(*) FROM ik_door_subscriber_carry_candidates WHERE job_id=? AND ordinal>cursor),
          lease_id=NULL,lease_until=NULL WHERE job_id=? AND lease_id=?`)
        .bind(outcome.code, outcome.message, outcome.retryAt ?? null, id, id, lease).run();
    };

    // Losing an already-configured relay on retry is a configuration failure.
    if (!bindings.MAIL_RELAY_URL) {
      await failed({ ok: false, code: "relay_url_missing", message: "Restore MAIL_RELAY_URL on this installation, then retry subscriber carry in Move in." });
      return read(id, authority);
    }

    let cursor = claim.cursor;
    for (;;) {
      // A Business-wide limit can have been learned by a different move.
      const limited = await db.prepare(`SELECT error_code,message,retry_at FROM ik_door_subscriber_carry
        WHERE retry_at>? AND error_code IN ('subscriber_carry_limit','relay_rate_limited') ORDER BY retry_at DESC LIMIT 1`)
        .bind(now()).first<{ error_code: string; message: string; retry_at: string }>();
      if (limited) {
        await failed({ ok: false, code: limited.error_code, message: limited.message, retryAt: limited.retry_at });
        break;
      }
      const rows = (await db.prepare(`SELECT ordinal,email FROM ik_door_subscriber_carry_candidates
        WHERE job_id=? AND ordinal>? AND ${admitted}
          AND EXISTS (SELECT 1 FROM ik_door_subscriber_carry WHERE job_id=? AND lease_id=? AND lease_until>?)
        ORDER BY ordinal LIMIT ?`)
        .bind(id, cursor, ...fence, id, lease, now(), CARRY_BATCH_SIZE).all<{ ordinal: number; email: string }>()).results;
      if (!rows.length) {
        await db.prepare(`UPDATE ik_door_subscriber_carry SET state='complete',remaining=0,error_code=NULL,
          message=NULL,retry_at=NULL,lease_id=NULL,lease_until=NULL WHERE job_id=? AND lease_id=? AND lease_until>? AND ${admitted}`).bind(id, lease, now(), ...fence).run();
        break;
      }

      const outcome = await carrySubscriberBatch(bindings, claim.source, rows.map(row => row.email));
      if (!outcome.ok) { await failed(outcome); break; }
      cursor = rows[rows.length - 1].ordinal;
      const counts = outcome.counts;
      const saved = await db.prepare(`UPDATE ik_door_subscriber_carry SET cursor=?,remaining=waiting,
        state=CASE WHEN waiting=0 THEN 'complete' ELSE 'pending' END,
        lease_id=CASE WHEN waiting>0 THEN lease_id END,lease_until=CASE WHEN waiting>0 THEN ? END,
        carried=carried+?,already_confirmed=already_confirmed+?,skipped_invalid=skipped_invalid+?,
        skipped_left=skipped_left+?,skipped_duplicate=skipped_duplicate+?,error_code=NULL,message=NULL,retry_at=NULL
        FROM (SELECT count(*) AS waiting FROM ik_door_subscriber_carry_candidates WHERE job_id=? AND ordinal>?)
        WHERE job_id=? AND lease_id=? RETURNING remaining`)
        .bind(cursor, leaseUntil(), counts.carried, counts.already_confirmed, counts.skipped_invalid,
          counts.skipped_left, counts.skipped_duplicate, id, cursor, id, lease).first<{ remaining: number }>();
      if (!saved?.remaining) break;
    }
    return read(id, authority);
  }
  return { read, run };
}
