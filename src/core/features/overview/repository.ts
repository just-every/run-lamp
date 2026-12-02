import { firstRunLeaseMs } from "../../../../management/integration/first-run";

export interface ReadinessEvidence { step: string; evidence_key: string; checked_at: string }
export interface OverviewRepository {
  evidence(): Promise<ReadinessEvidence[]>;
  record(step: string, key: string): Promise<void>;
  checkedAt(step: string): Promise<string | null>;
  clear(step: string): Promise<void>;
  completeFirstRun(attempt: string, source: "installer" | "complete"): Promise<void>;
  claimFirstRun(attempt: string): Promise<boolean>;
  releaseFirstRun(attempt: string): Promise<void>;
  hasPublishedIncident(): Promise<boolean>;
}

export function createOverviewRepository(db: D1Database): OverviewRepository {
  return {
    async evidence() { return (await db.prepare('SELECT step, evidence_key, checked_at FROM setup_readiness').all<ReadinessEvidence>()).results; },
    async record(step, key) {
      await db.prepare('INSERT INTO setup_readiness (step,evidence_key,checked_at) VALUES (?,?,?) ON CONFLICT(step) DO UPDATE SET evidence_key=excluded.evidence_key, checked_at=excluded.checked_at')
        .bind(step, key, new Date().toISOString()).run();
    },
    async checkedAt(step) { return (await db.prepare('SELECT checked_at FROM setup_readiness WHERE step=?').bind(step).first<{ checked_at: string }>())?.checked_at ?? null; },
    async clear(step) { await db.prepare('DELETE FROM setup_readiness WHERE step=?').bind(step).run(); },
    async completeFirstRun(attempt, source) {
      // The publisher still holds its lease. No installer may replace the
      // accepted answers between completing publication and clearing them.
      const ownsLease = "EXISTS(SELECT 1 FROM setup_readiness WHERE step='first-run-publishing' AND evidence_key=?)";
      const [saved] = await db.batch([
        db.prepare(`INSERT INTO setup_readiness(step,evidence_key,checked_at)
          SELECT 'first-run',?,? WHERE ${ownsLease} ON CONFLICT(step) DO NOTHING`)
          .bind(source, new Date().toISOString(), attempt),
        db.prepare(`DELETE FROM setup_readiness WHERE step IN ('first-run-answers','first-run-started') AND ${ownsLease}`).bind(attempt),
      ]);
      if (!saved.meta.changes) throw new Error("The first-run publication changed. Reopen setup to check the page.");
    },
    async claimFirstRun(attempt) {
      const now = Date.now();
      return Boolean(await db.prepare(`
        INSERT INTO setup_readiness (step, evidence_key, checked_at) VALUES ('first-run-publishing', ?, ?)
        ON CONFLICT(step) DO UPDATE SET evidence_key=excluded.evidence_key, checked_at=excluded.checked_at
        WHERE setup_readiness.checked_at < ?
        RETURNING step
      `).bind(attempt, new Date(now).toISOString(), new Date(now - firstRunLeaseMs).toISOString()).first());
    },
    async releaseFirstRun(attempt) {
      await db.prepare("DELETE FROM setup_readiness WHERE step='first-run-publishing' AND evidence_key=?").bind(attempt).run();
    },
    async hasPublishedIncident() { return Boolean(await db.prepare('SELECT id FROM incident_updates LIMIT 1').first()); },
  };
}
