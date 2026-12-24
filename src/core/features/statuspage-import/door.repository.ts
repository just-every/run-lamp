import { Buffer } from 'node:buffer';
import { writeImportDoorSettings } from '../../../../modules/import-kit/src/door';
import { sha256, type D1Sql, type ImportPlan } from '../../../../modules/import-kit/src/d1/index';
import { AuthError, type Session } from '@runeditrun/rer/modules/operator-auth';
import type { OwnerClaimConfig } from '../../../../modules/owner-claim/index.mjs';
import { sessionAuthority } from '../../platform/auth/authority';
import type { AppBindings } from '../../app/types';
import { importState, importSwitch } from '../../../../modules/owner-claim/import-switch.mjs';

/** The permanent door key of an installation that has not stored one yet. */
export const newDoorKey = (bindings: AppBindings) => bindings.RER_OWNER_CLAIM_INSTALLATION_ID?.trim() || 'lamp';
/** The door's own setting, which decides while the installation has no Business link. */
export const storedDoor = (key: string) => ({ sql: 'COALESCE((SELECT enabled FROM ik_door_settings WHERE installation_id=?),0)', params: [key] });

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
    /** The permanent door key for settings, lineage and history: the key the
     * installation first stored, before that RER's owner-claim installation id
     * when one is configured, otherwise Lamp's own fixed key. */
    async key(bindings: AppBindings) {
      const stored = await db.prepare('SELECT installation_id FROM ik_door_settings ORDER BY rowid LIMIT 1').first<{installation_id:string}>();
      return stored?.installation_id ?? newDoorKey(bindings);
    },
    /** Whether a key the owner revoked signed this read, and whether Business imports are open. */
    async rerReadState(installationId: string, kid: string, owner: { id: string; version: number }, setting?: string) {
      const { open } = importSwitch({ setting, unpaired: storedDoor(installationId) });
      const row = await db.prepare(`SELECT EXISTS(SELECT 1 FROM lamp_sign_in_owner WHERE id=? AND version=?) AS current,
        EXISTS(SELECT 1 FROM ik_door_revoked_keys WHERE installation_id=? AND kid=?) AS revoked,
        (${open.sql}) AS enabled`).bind(owner.id,owner.version,installationId,kid,...open.params).first<{current:number;revoked:number;enabled:number}>();
      return {revoked:row?.current!==1 || row?.revoked===1,enabled:row?.enabled===1};
    },
    /** Pins the door key without a choice about Business imports, under the caller's authority. */
    async ensureSettings(key: string, authority: D1Sql, setting?: string) {
      if (!await db.prepare('SELECT 1 FROM ik_door_settings WHERE installation_id=?').bind(key).first()) await writeImportDoorSettings(db,key,{},authority,setting);
    },
    /** Preserve the approval's original email when the same installation
     * resumes its reviewed operation after a profile change. */
    async approvalEmail(key: string, namespace: string, planId: string, principal: string, actor: { id: string; email: string }) {
      const row = await db.prepare(`SELECT a.owner FROM ik_door_approvals a JOIN ik_door_plans p ON p.id=a.plan_id
        WHERE p.id=? AND p.installation_id=? AND p.namespace=? AND (a.owner=? OR ?=?)`)
        .bind(planId,key,namespace,actor.email,actor.id,principal).first<{owner:string}>();
      return row?.owner ?? actor.email;
    },
    /** The owner's side of the import switch: a pause of all agents does not change what the owner chose here. */
    async settings(key: string, claim: OwnerClaimConfig | null, actor: Session, setting?: string) {
      await assertOwner(actor);
      if (!claim) return {configured:false,enabled:false,keys:[]};
      const [state,settings,revoked] = await Promise.all([
        importState(db,{setting}),
        db.prepare('SELECT enabled FROM ik_door_settings WHERE installation_id=?').bind(key).first<{enabled:number}>(),
        db.prepare('SELECT kid FROM ik_door_revoked_keys WHERE installation_id=?').bind(key).all<{kid:string}>(),
      ]);
      await assertOwner(actor);
      const enabled = state === null ? setting !== 'off' && settings?.enabled === 1 : state === 'open' || state === 'paused';
      return {configured:true,enabled,keys:[...new Set([...Object.keys(claim.publicKeys),...revoked.results.map(row=>row.kid)])].sort().map(kid=>({kid,revoked:revoked.results.some(row=>row.kid===kid)}))};
    },
    async save(key: string, actor: Session, changes: {enabled?:boolean;revokedKids?:string[]}, setting?: string) {
      await writeImportDoorSettings(db,key,changes,sessionAuthority(actor),setting);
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
    async planSnapshot(installationId: string, planId: string) {
      const row = await db.prepare(`SELECT p.job_id, prior.job_id AS previous_job FROM ik_door_plans p
        LEFT JOIN ik_door_plans prior ON prior.id=p.previous_id AND prior.installation_id=p.installation_id AND prior.namespace=p.namespace
        WHERE p.id=? AND p.installation_id=? AND p.complete=1`).bind(planId,installationId).first<{job_id:string|null;previous_job:string|null}>();
      const chunks = (await db.prepare('SELECT body FROM ik_door_plan_chunks WHERE plan_id=? ORDER BY ordinal').bind(planId).all<{body:string}>()).results;
      if (!row || !chunks.length) return null;
      return {plan:(JSON.parse(chunks.map(chunk=>chunk.body).join('')) as {plan:ImportPlan}).plan,jobId:row.job_id,previousJobId:row.previous_job};
    },
    /** The finished import of a plan, which an undo would take back. */
    async completedJob(installationId: string, namespace: string, planId: string) {
      return db.prepare("SELECT j.id FROM ik_door_plans p JOIN ik_jobs j ON j.id=p.job_id WHERE p.id=? AND p.installation_id=? AND p.namespace=? AND j.state='completed'").bind(planId,installationId,namespace).first<string>('id');
    },
    /** A namespace's snapshots undo newest first. An undo discards the `unstarted` dry run, so that one never stands in its way. */
    async assertNewest(planId: string, unstarted?: string) {
      const newer = await db.prepare(`SELECT 1 FROM ik_door_plans p JOIN ik_door_plans newer ON newer.installation_id=p.installation_id AND newer.namespace=p.namespace AND newer.rowid>p.rowid AND newer.id IS NOT ? LEFT JOIN ik_jobs j ON j.id=newer.job_id WHERE p.id=? AND (newer.job_id IS NULL OR j.state NOT IN ('undone','rolled_back')) LIMIT 1`).bind(unstarted ?? null, planId).first();
      if (newer) throw new Error('Undo the newest import of this source first.');
    },
  };
}
