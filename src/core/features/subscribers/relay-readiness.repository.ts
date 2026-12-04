// The scheduler checks every five minutes. Allow one missed interval, then require fresh proof.
const MAX_PROOF_AGE_MS = 10 * 60_000;
type RelayReadiness = "proved" | "unproved" | "unknown";

export function createRelayReadinessRepository(binding: D1Database) {
  return {
    async state(sender: string | undefined): Promise<RelayReadiness> {
      if (!sender) return "unknown";
      const row = await binding.prepare("SELECT evidence_key, checked_at FROM setup_readiness WHERE step = 'relay-subscribers'")
        .first<{ evidence_key: string; checked_at: string }>();
      if (!row) return "unknown";
      const age = Date.now() - Date.parse(row.checked_at);
      if (!(age >= 0 && age < MAX_PROOF_AGE_MS)) return "unknown";
      if (row.evidence_key === `proved:${sender}`) return "proved";
      if (row.evidence_key === `unproved:${sender}`) return "unproved";
      return "unknown";
    },
    async record(sender: string, state: RelayReadiness, checkedAt: string) {
      const key = `${state}:${sender}`;
      const cutoff = new Date(Date.parse(checkedAt) - MAX_PROOF_AGE_MS).toISOString();
      await binding.batch([
        // A timed page build reuses saved inputs. Reload them on a changed or renewed proof.
        binding.prepare(`UPDATE public_snapshot_work SET requested_revision = requested_revision + 1 WHERE id = 'default'
          AND NOT EXISTS (SELECT 1 FROM setup_readiness WHERE step = 'relay-subscribers'
            AND evidence_key = ? AND checked_at > ? AND checked_at <= ?)`)
          .bind(key, cutoff, checkedAt),
        binding.prepare(`INSERT INTO setup_readiness (step, evidence_key, checked_at) VALUES ('relay-subscribers', ?, ?)
          ON CONFLICT(step) DO UPDATE SET evidence_key = excluded.evidence_key, checked_at = excluded.checked_at
          WHERE setup_readiness.checked_at <= excluded.checked_at OR setup_readiness.checked_at > ?`)
          .bind(key, checkedAt, new Date().toISOString()),
      ]);
    },
  };
}
