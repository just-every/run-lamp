import { subscriberExpiryAudit } from './expiry-audit';
import { HELD_SORRY_DAYS } from './held-sorry';
import { retireSubscriberCustody, subjectsInCustody } from './custody';

/** Each import custody erasure is its own bounded D1 batch; a scheduled run takes a few. */
const CUSTODY_ERASURES_PER_RUN = 3;

/** Imports no longer hold subscribers: a move-in carries them across subscribed. A Lamp before 1.11.63 held a Sorry
 * or Business import's subscribers for a cutover release that is gone; those rows are left exactly as imported, so the
 * import still undoes cleanly (undo, then import again, brings them across subscribed), and an abandoned move still
 * keeps no one's address. Remove once no installation holds one. */
/** A held row nobody undid is deleted, address and all, HELD_SORRY_DAYS after its reviewed dry run, like an
 * unconfirmed pending row. Its retained import copies leave custody with it, a few per run. */
export async function expireHeldSorrySubscribers(db: D1Database, now = Date.now()) {
  const cutoff = new Date(now - HELD_SORRY_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const held = "state='deactivated' AND deactivation_reason IN ('held for Sorry cutover','held for Business cutover')";
  const expired = (await db.prepare(`SELECT id,destination FROM subscribers WHERE ${held} AND created_at < ?`).bind(cutoff).all<{ id: string; destination: string }>()).results;
  if (!expired.length) return;
  const custody = await subjectsInCustody(db, expired.map(row => ({ id: row.id, values: [row.destination] })));
  const at = new Date(now).toISOString();
  const predicate = { sql: `${held} AND created_at < ? AND id NOT IN (SELECT value FROM json_each(?))`, params: [cutoff, JSON.stringify(custody.map(subject => subject.id))] };
  const audit = subscriberExpiryAudit(predicate, at);
  await db.batch([
    db.prepare(audit.sql).bind(...audit.params ?? []),
    db.prepare(`DELETE FROM subscribers WHERE ${predicate.sql}`).bind(...predicate.params),
  ]);
  for (const subject of custody.slice(0, CUSTODY_ERASURES_PER_RUN)) {
    const deletion = { sql: `DELETE FROM subscribers WHERE id=? AND ${held} AND created_at < ?`, params: [subject.id, cutoff] };
    // Admitted while the row is still held past its deadline, and after its deletion.
    const marker = { sql: "DELETE FROM statuspage_import_targets WHERE kind='subscriber' AND id=?", params: [subject.id] };
    await retireSubscriberCustody(db, subject, [marker], [subscriberExpiryAudit({ sql: `id=? AND ${held} AND created_at < ?`, params: [subject.id, cutoff] }, at), deletion], { principalId: 'lamp:held-expiry', authority: { sql: `NOT EXISTS(SELECT 1 FROM subscribers WHERE id=? AND NOT (${held} AND created_at < ?))`, params: [subject.id, cutoff] } });
  }
}
