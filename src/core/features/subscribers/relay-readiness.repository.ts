/** Whether the platform relay takes this Business's subscribers yet (it refuses until the owner proves the company's
 * domain). A setup_readiness row read by the public page build and the subscribe route; absent means not yet. */
export function createRelayReadinessRepository(binding: D1Database) {
  return {
    async proved() {
      return (await binding.prepare("SELECT evidence_key FROM setup_readiness WHERE step = 'relay-subscribers'").first<{ evidence_key: string }>())?.evidence_key === "proved";
    },
    /** True when the answer changed, so the public page must be rebuilt. */
    async record(proved: boolean, at: string) {
      const before = await this.proved();
      await binding.prepare("INSERT INTO setup_readiness (step, evidence_key, checked_at) VALUES ('relay-subscribers', ?, ?) ON CONFLICT(step) DO UPDATE SET evidence_key = excluded.evidence_key, checked_at = excluded.checked_at")
        .bind(proved ? "proved" : "unproved", at).run();
      return before !== proved;
    },
  };
}
