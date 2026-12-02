export function createSetupRepository(db: D1Database) {
  return {
    async pendingFirstRun() {
      return db.prepare(`SELECT a.evidence_key AS layout, o.id AS ownerId
        FROM setup_readiness a CROSS JOIN lamp_sign_in_owner o
        WHERE a.step='first-run-answers' AND a.evidence_key<>'review' AND EXISTS(SELECT 1 FROM oa_bootstrap)
        AND NOT EXISTS(SELECT 1 FROM setup_readiness WHERE step='first-run')`)
        .first<{ layout: string; ownerId: string }>();
    },
    async signedFirstRunOwner(installationId: string, email: string) {
      const receipt = await db.prepare(`SELECT operator_id FROM oc_owner_claims
        WHERE singleton=1 AND completed=1 AND installation_id=? AND email=?`)
        .bind(installationId, email).first<{ operator_id: string }>();
      return receipt?.operator_id;
    },
    async markFirstRunStarted(attempt: string) {
      return Boolean(await db.prepare(`INSERT INTO setup_readiness (step,evidence_key,checked_at)
        SELECT 'first-run-started',?,strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE EXISTS(SELECT 1 FROM setup_readiness WHERE step='first-run-publishing' AND evidence_key=?)
        ON CONFLICT(step) DO UPDATE SET evidence_key=excluded.evidence_key RETURNING step`)
        .bind(attempt, attempt).first());
    },
    async initialized() {return Boolean(await db.prepare('SELECT 1 FROM oa_bootstrap').first());},
    // Deployment or installer setup stores the page before the owner claims it;
    // hosted readiness may publish that configured page from then on.
    async pageConfigured() {return Boolean(await db.prepare("SELECT 1 FROM page_settings WHERE id='default' UNION ALL SELECT 1 FROM oa_bootstrap LIMIT 1").first());},
  };
}
