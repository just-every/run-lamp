import { stageFirstRunStatement } from '../../../../management/integration/first-run';
import { setupPageSettingsStatement } from './page-statement';

export function createSetupRepository(db: D1Database) {
  return {
    async initializeImportedPage(
      page: Parameters<typeof setupPageSettingsStatement>[0],
      layout: Parameters<typeof stageFirstRunStatement>[0],
    ) {
      if (await db.prepare("SELECT 1 FROM page_settings WHERE id='default'").first()) return;
      await db.batch([
        db.prepare(setupPageSettingsStatement(page)),
        db.prepare(stageFirstRunStatement(layout)),
      ]);
    },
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
    async initializeCompanyFooter(attempt: string, { supportEmail, contactUrl }: { supportEmail: string; contactUrl: string }) {
      await db.prepare(`UPDATE page_settings SET theme=json_insert(theme, '$.publicFooter',
        json_object()), updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id='default' AND (?1<>'' OR ?2<>'') AND json_type(theme,'$.publicFooter') IS NULL
          AND EXISTS(SELECT 1 FROM setup_readiness WHERE step='first-run-publishing' AND evidence_key=?3)`)
        .bind(supportEmail, contactUrl, attempt).run();
      await db.prepare(`UPDATE page_settings SET theme=json_insert(theme,
        CASE WHEN ?1<>'' THEN '$.publicFooter.supportEmail' END, ?1,
        CASE WHEN ?2<>'' THEN '$.publicFooter.contactUrl' END, ?2)
        WHERE id='default' AND ((?1<>'' AND json_type(theme,'$.publicFooter.supportEmail') IS NULL)
          OR (?2<>'' AND json_type(theme,'$.publicFooter.contactUrl') IS NULL))
          AND EXISTS(SELECT 1 FROM setup_readiness WHERE step='first-run-publishing' AND evidence_key=?3)`)
        .bind(supportEmail, contactUrl, attempt).run();
    },
    async initialized() {return Boolean(await db.prepare('SELECT 1 FROM oa_bootstrap').first());},
    // Deployment or installer setup stores the page before the owner claims it;
    // hosted readiness may publish that configured page from then on.
    async pageConfigured() {return Boolean(await db.prepare("SELECT 1 FROM page_settings WHERE id='default' UNION ALL SELECT 1 FROM oa_bootstrap LIMIT 1").first());},
  };
}
