import { createUlid } from "../../shared/ids";

/** What Settings, the forms and the agent read. `waiting` counts messages to people who still follow the page. */
export interface SubscriberSilence { silent: boolean; since: string | null; waiting: number }

/** True while the owner's switch "Send nothing to subscribers" is on. Every statement that claims a
 * message for a subscriber carries it, so a send already queued stops with the next message. */
export const subscribersSilentSql = "EXISTS(SELECT 1 FROM setup_readiness WHERE step='subscriber-silence')";

export async function subscribersSilent(db: D1Database) {
  return await db.prepare(`SELECT ${subscribersSilentSql} AS silent`).first<number>("silent") === 1;
}

/** A Slack, Teams or social delivery that waited while the switch was on and was settled unsent, not one its provider refused. */
export const withheldDeliverySql = (delivery: string) => `EXISTS(SELECT 1 FROM integration_resolutions r WHERE r.namespace=${delivery}.namespace
  AND r.id='publication-policy:' || ${delivery}.id AND json_extract(r.outcome,'$.code')='subscriber_silence')`;

// An accepted message only waits for its provider's receipt, and a local capture was never going out.
const waitingMail = `d.outcome='queued' AND NOT EXISTS(SELECT 1 FROM notification_attempt_records a
  WHERE a.delivery_id=d.id AND (a.provider_message_id IS NOT NULL OR a.local_capture_id IS NOT NULL))`;
const waitingChat = "i.namespace='lamp-channels' AND i.state='queued' AND json_extract(i.envelope,'$.event') IS NOT 'operator.alert'";
const waitingSocial = "i.namespace='lamp-social' AND i.state='queued'";
const follows = (subscriberId: string) => `EXISTS(SELECT 1 FROM subscribers s WHERE s.id=${subscriberId} AND s.state='active')`;
const waitingSql = `(
  (SELECT count(*) FROM notification_delivery_records d WHERE ${waitingMail} AND ${follows("d.subscriber_id")})
  + (SELECT count(*) FROM sms_deliveries d WHERE d.outcome='queued' AND ${follows("d.subscriber_id")})
  + (SELECT count(*) FROM channel_posts p JOIN channel_destinations c ON c.id=p.destination_id WHERE p.enqueued_at IS NULL AND c.removed_at IS NULL)
  + (SELECT count(*) FROM subscriber_channel_posts p WHERE p.enqueued_at IS NULL AND ${follows("p.destination_id")})
  + (SELECT count(*) FROM channel_subscriber_events p WHERE p.enqueued_at IS NULL AND ${follows("p.subscriber_id")})
  + (SELECT count(*) FROM social_posts p JOIN social_accounts c ON c.id=p.account_id WHERE p.enqueued_at IS NULL AND c.removed_at IS NULL)
  + (SELECT count(*) FROM integration_deliveries i WHERE (${waitingChat}) OR (${waitingSocial}))
)`;

const authority = "SELECT CASE WHEN EXISTS (SELECT 1 FROM oa_operators WHERE id=? AND status='active' AND role IN ('owner','admin')) THEN 1 ELSE json('Subscriber silence authority changed.') END";

export function createSubscriberSilenceRepository(db: D1Database) {
  const audit = (operatorId: string, now: string, condition: string) => db.prepare(`INSERT INTO audit_entries(id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at)
    SELECT ?,'settings','subscriber-silence','subscriber-silence-updated',?,json_object('silent',json(CASE WHEN ${subscribersSilentSql} THEN 'false' ELSE 'true' END),'waiting',${waitingSql}),?,? WHERE ${condition}`)
    .bind(createUlid(), operatorId, now, now);

  return {
    async read(): Promise<SubscriberSilence> {
      const row = await db.prepare(`SELECT ${subscribersSilentSql} AS silent,
        (SELECT checked_at FROM setup_readiness WHERE step='subscriber-silence') AS since, ${waitingSql} AS waiting`)
        .first<{ silent: number; since: string | null; waiting: number }>();
      return { silent: row!.silent === 1, since: row!.since, waiting: row!.waiting };
    },
    /** Returns false when the operator is not an active owner or admin. */
    async silence(operatorId: string, now: string): Promise<boolean> {
      return authorized(db.batch([
        db.prepare(authority).bind(operatorId),
        audit(operatorId, now, `NOT ${subscribersSilentSql}`),
        db.prepare("INSERT INTO setup_readiness(step,evidence_key,checked_at) VALUES('subscriber-silence','on',?) ON CONFLICT(step) DO NOTHING").bind(now),
      ]));
    },
    /** Turns sending on again and settles, in the same transaction, every message that waited: none of them
     * is news any more, and nobody asked for them to be sent late. Answers how many will never go, or null
     * without authority. Nothing is settled when the switch was already off. */
    async resume(operatorId: string, now: string): Promise<number | null> {
      const settle = (waiting: string) => [
        // The marker channel failures already leave out, so a withheld message never counts as a failing address.
        db.prepare(`INSERT INTO integration_resolutions(namespace,id,delivery_id,at,outcome)
          SELECT i.namespace,'publication-policy:' || i.id,i.id,?,'{"kind":"rejected","code":"subscriber_silence"}' FROM integration_deliveries i
          WHERE ${waiting} AND ${subscribersSilentSql} ON CONFLICT(namespace,id) DO NOTHING`).bind(Date.parse(now)),
        db.prepare(`UPDATE integration_deliveries AS i SET state='rejected',next_at=? WHERE ${waiting} AND ${subscribersSilentSql}`).bind(Date.parse(now)),
      ];
      const batch = db.batch<{ waiting: number }>([
        db.prepare(authority).bind(operatorId),
        db.prepare(`SELECT CASE WHEN ${subscribersSilentSql} THEN ${waitingSql} ELSE 0 END AS waiting`),
        audit(operatorId, now, subscribersSilentSql),
        ...["notification_deliveries", "component_notification_deliveries", "report_notification_deliveries"].map(table =>
          db.prepare(`UPDATE ${table} AS d SET outcome='suppressed',outcome_at=?,updated_at=? WHERE ${waitingMail} AND ${subscribersSilentSql}`).bind(now, now)),
        db.prepare(`UPDATE sms_deliveries SET outcome='suppressed',outcome_at=? WHERE outcome='queued' AND ${subscribersSilentSql}`).bind(now),
        ...settle(waitingChat), ...settle(waitingSocial),
        ...["channel_posts", "subscriber_channel_posts", "channel_subscriber_events", "social_posts"].map(table =>
          db.prepare(`UPDATE ${table} SET enqueued_at=? WHERE enqueued_at IS NULL AND ${subscribersSilentSql}`).bind(Date.parse(now))),
        db.prepare("DELETE FROM setup_readiness WHERE step='subscriber-silence'"),
      ]);
      if (!await authorized(batch)) return null;
      return (await batch)[1].results[0].waiting;
    },
  };
}

async function authorized(batch: Promise<unknown>) {
  try { await batch; return true; } catch (cause) {
    if (cause instanceof Error && cause.message.includes("malformed JSON")) return false;
    throw cause;
  }
}
