/** Email subscribers whose consent the platform relay holds (MAIL_RECIPIENTS=subscribers). */
export function createRelaySubscriberRepository(binding: D1Database) {
  return {
    /** Oldest-checked first, so every pending address is read in turn. Incident follows and imports keep their own flows. */
    async pendingEmail(limit: number) {
      return (await binding.prepare(`SELECT id, destination FROM subscriber_directory AS s WHERE s.state = 'pending' AND s.channel = 'email'
        AND NOT EXISTS (SELECT 1 FROM incident_subscriptions f WHERE f.subscriber_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM subscriber_intake i WHERE i.subscriber_id = s.id)
        ORDER BY s.updated_at, s.id LIMIT ?`).bind(limit).all<{ id: string; destination: string }>()).results;
    },
    /** The relay said confirmed: the address is an active subscriber from now on. */
    async activate(subscriberId: string, now: string) {
      const result = await binding.prepare("UPDATE subscribers SET state = 'active', deactivation_reason = NULL, deactivated_at = NULL, updated_at = ? WHERE id = ? AND state = 'pending'")
        .bind(now, subscriberId).run();
      return result.meta.changes === 1;
    },
    /** The next active addresses after the saved position, in id order. A short batch is the end of the list, so the
     * position resets and the next pass starts from the top: every active address is read in turn. */
    async activeEmailAfterCursor(limit: number) {
      const cursor = (await binding.prepare("SELECT evidence_key FROM setup_readiness WHERE step = 'relay-active-check'").first<{ evidence_key: string }>())?.evidence_key ?? "";
      const rows = (await binding.prepare(`SELECT id, destination FROM subscriber_directory AS s WHERE s.state = 'active' AND s.channel = 'email' AND s.id > ?
        AND NOT EXISTS (SELECT 1 FROM incident_subscriptions f WHERE f.subscriber_id = s.id)
        AND NOT EXISTS (SELECT 1 FROM subscriber_intake i WHERE i.subscriber_id = s.id)
        ORDER BY s.id LIMIT ?`).bind(cursor, limit).all<{ id: string; destination: string }>()).results;
      return { rows, next: rows.length < limit ? "" : rows[rows.length - 1]!.id };
    },
    /** Marks the pass (its time paces the next one; its position moves on) before any address is read, so one the relay
     * cannot answer never holds up the others. Neither column is a page input, so no public page build follows. */
    async activeChecked(next: string, now: string) {
      await binding.prepare("INSERT INTO setup_readiness (step, evidence_key, checked_at) VALUES ('relay-active-check', ?, ?) ON CONFLICT(step) DO UPDATE SET evidence_key = excluded.evidence_key, checked_at = excluded.checked_at")
        .bind(next, now).run();
    },
    /** The relay said unsubscribed: the address has left. Only a still-active row changes. */
    async leave(subscriberId: string, now: string) {
      const results = await binding.batch([
        binding.prepare("UPDATE subscribers SET state = 'deactivated', deactivation_reason = 'unsubscribed', deactivated_at = ?, updated_at = ? WHERE id = ? AND state = 'active' RETURNING id").bind(now, now, subscriberId),
        binding.prepare("UPDATE subscriber_tokens SET revoked_at = ?, updated_at = ? WHERE subscriber_id = ? AND revoked_at IS NULL").bind(now, now, subscriberId),
      ]);
      return results[0]!.results.length === 1;
    },
    async checked(subscriberId: string, now: string) {
      await binding.prepare("UPDATE subscribers SET updated_at = ? WHERE id = ? AND state = 'pending'").bind(now, subscriberId).run();
    },
  };
}
