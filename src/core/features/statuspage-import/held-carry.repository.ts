/** Email subscribers an import made before 1.11.63 left held for a Sorry or Business cutover, or pending an owner's
 * invitation that was never started. Imports no longer hold anyone or wait for an invitation, and that release and
 * invitation are gone, so these arrive subscribed, as a new import brings them. A job whose invitations the owner
 * started keeps its pending rows: they were told they would hear nothing more unless they confirmed. A data migration
 * cannot do this (a later UPDATE of subscribers refuses every older backup's restore), so the scheduler does it.
 * updated_at is kept, so undo still reads the row as unchanged (targets.ts carriedForm). Remove once no installation
 * holds one. */
export const HELD_REASONS = ["held for Sorry cutover", "held for Business cutover"];
const held = `state='deactivated' AND deactivation_reason IN (${HELD_REASONS.map(reason => `'${reason}'`).join(",")})`;
const uninvited = `state='pending' AND EXISTS(SELECT 1 FROM ik_provenance p WHERE p.destination='lamp' AND p.target_kind='subscriber' AND p.target_id=subscribers.id AND p.reversed=0)
  AND NOT EXISTS(SELECT 1 FROM statuspage_import_invites i JOIN ik_provenance p ON p.job_id=i.job_id WHERE p.target_kind='subscriber' AND p.target_id=subscribers.id AND p.reversed=0)`;
export const CARRY_DUE = `EXISTS(SELECT 1 FROM subscribers WHERE channel='email' AND ((${held}) OR (${uninvited})))`;

/** The subscriber limit is kept: if held rows would pass it, they stay as they are. A carry asks for a public page
 * build, since Sorry's old-link page then tells its subscribers they are still subscribed. */
export async function carryHeldSubscribers(db: D1Database) {
  const carried = await db.prepare(`UPDATE subscribers SET state='active', deactivation_reason=NULL, deactivated_at=NULL
    WHERE channel='email' AND ((${uninvited}) OR ((${held})
      AND (SELECT COUNT(*) FROM subscribers WHERE state IN ('pending','active') OR (${held})) < 25000))`).run();
  if (carried.meta.changes) await db.prepare("UPDATE public_snapshot_work SET requested_revision = requested_revision + 1 WHERE id = 'default'").run();
}
