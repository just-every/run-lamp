export function createSetupRepository(db: D1Database) {
  return {
    async pendingFirstRun() {
      return db.prepare(`SELECT a.evidence_key AS layout, o.id AS ownerId
        FROM setup_readiness a CROSS JOIN lamp_sign_in_owner o
        WHERE a.step='first-run-answers' AND a.evidence_key<>'review' AND EXISTS(SELECT 1 FROM oa_bootstrap)
        AND NOT EXISTS(SELECT 1 FROM setup_readiness WHERE step='first-run')`)
        .first<{ layout: string; ownerId: string }>();
    },
    async initialized() {return Boolean(await db.prepare('SELECT 1 FROM oa_bootstrap').first());},
    // Deployment or installer setup stores the page before the owner claims it;
    // hosted readiness may publish that configured page from then on.
    async pageConfigured() {return Boolean(await db.prepare("SELECT 1 FROM page_settings WHERE id='default' UNION ALL SELECT 1 FROM oa_bootstrap LIMIT 1").first());},
  };
}
