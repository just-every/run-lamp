/** Whether the platform relay takes this Business's subscribers yet (it refuses until the owner proves the company's
 * domain). A setup_readiness row read by the public page build and the subscribe route; absent means not yet. */
export function createRelayReadinessRepository(binding: D1Database) {
  return {
    async proved() {
      return (await binding.prepare("SELECT evidence_key FROM setup_readiness WHERE step = 'relay-subscribers'").first<{ evidence_key: string }>())?.evidence_key === "proved";
    },
    /** A changed answer also asks for a public page build from fresh inputs (the core snapshot triggers' request), since a
     * timed refresh reuses the saved ones and would keep the old email form. */
    async record(proved: boolean, at: string) {
      const changed = await this.proved() !== proved;
      await binding.batch([
        binding.prepare("INSERT INTO setup_readiness (step, evidence_key, checked_at) VALUES ('relay-subscribers', ?, ?) ON CONFLICT(step) DO UPDATE SET evidence_key = excluded.evidence_key, checked_at = excluded.checked_at")
          .bind(proved ? "proved" : "unproved", at),
        ...(changed ? [binding.prepare("UPDATE public_snapshot_work SET requested_revision = requested_revision + 1 WHERE id = 'default'")] : []),
      ]);
    },
  };
}
