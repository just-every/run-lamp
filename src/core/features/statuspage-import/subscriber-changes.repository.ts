/** One subscription as Lamp holds it, under the address its owner would recognize. */
export interface SubscriptionHere { id: string; mode: string; address: string; state: string; reason: string | null; incident: string | null }

/** Every subscription here that a source record could stand for. Connected chat channels have no counterpart in an
 * import, and somebody whose followed incident is over has not left anything. */
export async function subscriptionsHere(db: D1Database): Promise<SubscriptionHere[]> {
  return (await db.prepare(`SELECT s.id,CASE WHEN s.sms_kind=1 THEN 'sms' ELSE s.channel END AS mode,COALESCE(f.destination,s.destination) AS address,
      s.state,s.deactivation_reason AS reason,i.title AS incident
    FROM subscribers s LEFT JOIN incident_subscriptions f ON f.subscriber_id=s.id LEFT JOIN incidents i ON i.id=f.incident_id
    WHERE s.chat_kind IS NULL AND s.destination NOT LIKE 'deleted:%' AND COALESCE(s.deactivation_reason,'')<>'incident-follow-ended'
    ORDER BY address,s.id`).all<SubscriptionHere>()).results;
}
