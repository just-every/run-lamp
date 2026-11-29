/** Pending email subscribers whose consent the platform relay holds (MAIL_RECIPIENTS=subscribers). */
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
    async checked(subscriberId: string, now: string) {
      await binding.prepare("UPDATE subscribers SET updated_at = ? WHERE id = ? AND state = 'pending'").bind(now, subscriberId).run();
    },
  };
}
