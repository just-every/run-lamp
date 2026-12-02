import { Buffer } from 'node:buffer';
import { loadPlans } from '../../../../modules/import-kit/src/d1/plans';
import { writeImportDoorSettings } from '../../../../modules/import-kit/src/door';
import { sha256, type D1Sql, type ImportPlan } from '../../../../modules/import-kit/src/d1/index';
import { AuthError, type Session } from '@runeditrun/rer/modules/operator-auth';
import type { OwnerClaimConfig } from '../../../../modules/owner-claim/index.mjs';
import { sessionAuthority } from '../../platform/auth/authority';
import type { AppBindings } from '../../app/types';

// Already-active teammates have no import-owned target. Check their sign-in
// address, role and access state without taking ownership of the account.
function mismatchedTeammateQuery(plan: ImportPlan, ownerId: string): D1Sql | undefined {
  const matches = plan.entries.flatMap(entry => {
    if (entry.erased || entry.source.kind !== 'teammate' || entry.rejection || entry.effects.length) return [];
    const { raw, accounting } = entry.source.payload as {
      raw?: { user?: { email?: string }; accessReview?: { permission?: string; lampRole?: string } };
      accounting?: Array<{ kind: string; outcome: string }>;
    };
    if (!accounting?.some(row => row.kind === 'teammate' && row.outcome === 'changed')) return [];
    const role = raw?.accessReview?.permission === 'FULL' ? 'owner' : raw?.accessReview?.lampRole;
    return [{ sourceId: entry.source.sourceId, email: raw?.user?.email?.toLowerCase(), role }];
  });
  if (!matches.length) return undefined;
  return {
    sql: `SELECT json_extract(m.value,'$.sourceId') AS id FROM json_each(?) m WHERE NOT EXISTS(
      SELECT 1 FROM oa_operators o LEFT JOIN operator_roles r ON r.operator_id=o.id
      WHERE o.email=json_extract(m.value,'$.email') AND o.status='active'
        AND CASE WHEN o.role IN ('owner','admin') THEN o.role ELSE COALESCE(r.role,'viewer') END=json_extract(m.value,'$.role')
        AND (o.role<>'owner' OR o.id=?))`,
    params: [JSON.stringify(matches), ownerId],
  };
}

/** Same-transaction guard for every batch, including the last native write.
 * Reading a previously committed job never requires its destination to be unchanged. */
export function reviewedTeammateGuard(plan: ImportPlan, ownerId: string): D1Sql | undefined {
  const changed = mismatchedTeammateQuery(plan, ownerId);
  return changed && { sql: `NOT EXISTS(${changed.sql})`, params: changed.params };
}

export function createImportDoorRepository(db: D1Database) {
  async function allowed(authority: D1Sql) {
    const row = await db.prepare(`SELECT (${authority.sql}) AS allowed`).bind(...authority.params ?? []).first<{allowed:number}>();
    return row?.allowed===1;
  }
  async function assertOwner(actor: Session) {
    if (!await allowed(sessionAuthority(actor))) throw new AuthError('owner_required',403);
  }
  return {
    allowed,
    async mismatchedTeammates(plan: ImportPlan, ownerId: string): Promise<Set<string>> {
      const query = mismatchedTeammateQuery(plan, ownerId);
      if (!query) return new Set();
      const { results } = await db.prepare(query.sql).bind(...query.params ?? []).all<{id:string}>();
      return new Set(results.map(row => row.id));
    },
    /** The permanent door key for settings, lineage and history: the key the
     * installation first stored, before that RER's owner-claim installation id
     * when one is configured, otherwise Lamp's own fixed key. */
    async key(bindings: AppBindings) {
      const stored = await db.prepare('SELECT installation_id FROM ik_door_settings ORDER BY rowid LIMIT 1').first<{installation_id:string}>();
      return stored?.installation_id ?? (bindings.RER_OWNER_CLAIM_INSTALLATION_ID?.trim() || 'lamp');
    },
    /** Whether a key the owner revoked signed this read, and whether Business imports are on for the door key. */
    async rerReadState(installationId: string, kid: string, owner: { id: string; version: number }) {
      const row = await db.prepare(`SELECT EXISTS(SELECT 1 FROM lamp_sign_in_owner WHERE id=? AND version=?) AS current,
        EXISTS(SELECT 1 FROM ik_door_revoked_keys WHERE installation_id=? AND kid=?) AS revoked,
        COALESCE((SELECT enabled FROM ik_door_settings WHERE installation_id=?),0) AS enabled`).bind(owner.id,owner.version,installationId,kid,installationId).first<{current:number;revoked:number;enabled:number}>();
      return {revoked:row?.current!==1 || row?.revoked===1,enabled:row?.enabled===1};
    },
    /** Pins the door key with Business grants off, under the owner's authority. */
    async ensureSettings(key: string, authority: D1Sql) {
      if (!await db.prepare('SELECT 1 FROM ik_door_settings WHERE installation_id=?').bind(key).first()) await writeImportDoorSettings(db,key,{enabled:false},authority);
    },
    /** Preserve the approval's original email when the same installation
     * resumes its reviewed operation after a profile change. */
    async approvalEmail(key: string, namespace: string, planId: string, principal: string, actor: { id: string; email: string }) {
      const row = await db.prepare(`SELECT a.owner FROM ik_door_approvals a JOIN ik_door_plans p ON p.id=a.plan_id
        WHERE p.id=? AND p.installation_id=? AND p.namespace=? AND (a.owner=? OR ?=?)`)
        .bind(planId,key,namespace,actor.email,actor.id,principal).first<{owner:string}>();
      return row?.owner ?? actor.email;
    },
    async settings(key: string, claim: OwnerClaimConfig | null, actor: Session) {
      await assertOwner(actor);
      if (!claim) return {configured:false,enabled:false,keys:[]};
      const [settings,revoked] = await Promise.all([
        db.prepare('SELECT enabled FROM ik_door_settings WHERE installation_id=?').bind(key).first<{enabled:number}>(),
        db.prepare('SELECT kid FROM ik_door_revoked_keys WHERE installation_id=?').bind(key).all<{kid:string}>(),
      ]);
      await assertOwner(actor);
      return {configured:true,enabled:settings?.enabled===1,keys:[...new Set([...Object.keys(claim.publicKeys),...revoked.results.map(row=>row.kid)])].sort().map(kid=>({kid,revoked:revoked.results.some(row=>row.kid===kid)}))};
    },
    async save(key: string, actor: Session, changes: {enabled:boolean;revokedKids?:string[]}) {
      await writeImportDoorSettings(db,key,changes,sessionAuthority(actor));
    },
    /** Mirrors a retained approval after the door applies a batch. Keeping this
     * in Lamp's writer avoids a trigger from excluded import custody into the
     * portable audit catalogue, so earlier archives still restore unchanged. */
    async recordApproval(jobId: string, operatorId: string, authority: D1Sql) {
      await db.prepare(`INSERT OR IGNORE INTO audit_entries(id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at)
        SELECT 'import-approval/'||p.id,'import',p.id,'import-approved',
          ?,
          json_object('recordName',CASE p.namespace WHEN 'sorry' THEN 'Sorry' WHEN 'statuspage' THEN 'Statuspage' WHEN 'betterstack' THEN 'Better Stack' WHEN 'instatus' THEN 'Instatus' ELSE p.namespace END||' import','approvedAt',a.approved_at),
          strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now')
        FROM ik_door_plans p JOIN ik_door_approvals a ON a.plan_id=p.id AND a.fingerprint=p.fingerprint
        WHERE p.job_id=? AND (${authority.sql})`).bind(operatorId,jobId,...authority.params ?? []).run();
    },
    /** A complete door upload's bytes in this installation and namespace, as the door itself reads them. */
    async uploadBytes(installationId: string, namespace: string, uploadId: string) {
      const upload = await db.prepare('SELECT bundle_sha256,total_bytes,total_chunks FROM ik_door_uploads WHERE id=? AND installation_id=? AND namespace=?').bind(uploadId,installationId,namespace).first<{bundle_sha256:string;total_bytes:number;total_chunks:number}>();
      if (!upload) return null;
      const chunks = (await db.prepare('SELECT base64 FROM ik_door_chunks WHERE upload_id=? ORDER BY ordinal').bind(uploadId).all<{base64:string}>()).results;
      if (chunks.length!==upload.total_chunks) return null;
      const bytes = Buffer.concat(chunks.map(chunk=>Buffer.from(chunk.base64,'base64')));
      return bytes.length===upload.total_bytes && sha256(bytes)===upload.bundle_sha256 ? new Uint8Array(bytes) : null;
    },
    /** The usable plan the door holds of these exact bytes, which it answers
     * without reading them again, and whether its import started. As in the
     * door, a plan whose apply failed or whose import was undone or rolled back
     * is not reused: the same bytes plan afresh. */
    async planOf(installationId: string, namespace: string, bundleSha256: string) {
      const row = await db.prepare(`SELECT p.id,p.complete,(p.job_id IS NOT NULL OR EXISTS(SELECT 1 FROM ik_jobs j WHERE j.operation_key='door:'||p.id)) AS started FROM ik_door_plans p
        WHERE installation_id=? AND namespace=? AND bundle_sha256=? AND NOT EXISTS(SELECT 1 FROM ik_door_apply_failures f WHERE f.plan_id=p.id)
        AND NOT EXISTS(SELECT 1 FROM ik_jobs j WHERE j.operation_key='door:'||p.id AND j.state IN ('undone','rolled_back')) ORDER BY p.rowid DESC LIMIT 1`).bind(installationId,namespace,bundleSha256).first<{id:string;started:number;complete:number}>();
      return row ? {id:row.id,started:row.started===1,complete:row.complete===1} : null;
    },
    /** A complete plan of the namespace nobody started importing, with its bundle. */
    async unstarted(installationId: string, namespace: string, planId: string) {
      return db.prepare(`SELECT p.id,p.bundle_sha256 FROM ik_door_plans p WHERE p.id=? AND p.installation_id=? AND p.namespace=? AND p.complete=1 AND p.job_id IS NULL
        AND NOT EXISTS(SELECT 1 FROM ik_jobs j WHERE j.operation_key='door:'||p.id)`).bind(planId,installationId,namespace).first<{id:string;bundle_sha256:string}>();
    },
    /** A Business archive's exact bytes in this installation and namespace, as the door's restore-check reads them. */
    async archiveBytes(installationId: string, namespace: string, archiveId: string) {
      const archive = await db.prepare('SELECT bundle_sha256,total_bytes FROM ik_door_archives WHERE id=? AND installation_id=? AND namespace=?').bind(archiveId,installationId,namespace).first<{bundle_sha256:string;total_bytes:number}>();
      if (!archive) return null;
      const chunks = (await db.prepare('SELECT base64 FROM ik_door_archive_chunks WHERE archive_id=? ORDER BY ordinal').bind(archiveId).all<{base64:string}>()).results;
      const bytes = Buffer.concat(chunks.map(chunk=>Buffer.from(chunk.base64,'base64')));
      return bytes.length===archive.total_bytes && sha256(bytes)===archive.bundle_sha256 ? new Uint8Array(bytes) : null;
    },
    /** The bytes of a complete upload of this bundle, as the door holds them for its plan. */
    async bundleBytes(installationId: string, namespace: string, bundleSha256: string) {
      const uploads = (await db.prepare('SELECT id FROM ik_door_uploads WHERE installation_id=? AND namespace=? AND bundle_sha256=? ORDER BY rowid').bind(installationId,namespace,bundleSha256).all<{id:string}>()).results;
      for (const upload of uploads) {
        const bytes = await this.uploadBytes(installationId,namespace,upload.id);
        if (bytes) return bytes;
      }
      return null;
    },
    /** The namespace's pending plan that nobody started applying, with its bundle. */
    async unstartedPending(installationId: string, namespace: string) {
      return db.prepare(`SELECT p.id,p.bundle_sha256 FROM ik_door_namespaces n JOIN ik_door_plans p ON p.id=n.pending_id
        WHERE n.installation_id=? AND n.namespace=? AND p.job_id IS NULL AND NOT EXISTS(SELECT 1 FROM ik_jobs j WHERE j.operation_key='door:'||p.id)`).bind(installationId,namespace).first<{id:string;bundle_sha256:string}>();
    },
    /** A saved door plan as the owner reviews it, and its import job when one started. */
    async planSnapshot(installationId: string, planId: string, namespace?: string) {
      const row = await db.prepare('SELECT job_id FROM ik_door_plans WHERE id=? AND installation_id=? AND complete=1 AND (? IS NULL OR namespace=?)').bind(planId,installationId,namespace ?? null,namespace ?? null).first<{job_id:string|null}>();
      if (!row) return null;
      const chunks = (await db.prepare('SELECT body FROM ik_door_plan_chunks WHERE plan_id=? ORDER BY ordinal').bind(planId).all<{body:string}>()).results;
      if (!chunks.length) return null;
      return {plan:(JSON.parse(chunks.map(chunk=>chunk.body).join('')) as {plan:ImportPlan}).plan,jobId:row.job_id};
    },
    /** Erasure withdraws the private door snapshot, but the kit can still
     * reverse the surviving effects of its job under the original role gate. */
    async jobPlan(installationId: string, namespace: string, planId: string) {
      const job = await db.prepare(`SELECT j.id,j.plan_json FROM ik_door_plans p
        JOIN ik_jobs j ON j.operation_key='door:'||p.id AND (p.job_id IS NULL OR p.job_id=j.id)
        WHERE p.installation_id=? AND p.namespace=? AND p.id=? AND j.destination='lamp'`)
        .bind(installationId,namespace,planId).first<{id:string;plan_json:string}>();
      return job ? (await loadPlans([job], db as never)).get(job.id) : undefined;
    },
    /** A namespace's snapshots undo newest first. */
    async assertNewest(planId: string) {
      const newer = await db.prepare(`SELECT 1 FROM ik_door_plans p JOIN ik_door_plans newer ON newer.installation_id=p.installation_id AND newer.namespace=p.namespace AND newer.rowid>p.rowid LEFT JOIN ik_jobs j ON j.id=newer.job_id WHERE p.id=? AND (newer.job_id IS NULL OR j.state NOT IN ('undone','rolled_back')) LIMIT 1`).bind(planId).first();
      if (newer) throw new Error('Undo the newest import of this source first.');
    },
  };
}
