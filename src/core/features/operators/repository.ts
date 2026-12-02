import type { D1Sql } from '../../../../modules/import-kit/src/d1/index';
import { targetIdentity } from '../../../../modules/import-kit/src/d1/erasure-index';
import { retirePersonCustody, subjectsInCustody } from '../statuspage-import/custody';
import { createOperatorRolesRepository } from './roles.repository';
import { sessionAuthority } from '../../platform/auth/authority';
import { createUlid, nowIso } from '../../shared/ids';
import { AuthError, type Operator, type Session, type AuthAuditEvent, type AuthAuditStatement } from '@runeditrun/rer/modules/operator-auth';
export interface StoredOperator { id: string; email: string; displayName: string; isSetupOperator: boolean; role: import('./permissions').OperatorRole }
export interface StoredFormerOperator extends StoredOperator { deactivatedAt: string }
export function createOperatorRepository(db: D1Database) {
  return {
    async isSetupOperator(id: string) { return Boolean(await db.prepare('SELECT 1 FROM oa_bootstrap WHERE claim_id=?').bind(id).first()); },
    async view(operator: Operator): Promise<StoredOperator> { return { id: operator.id, email: operator.email, displayName: operator.displayName, isSetupOperator: await this.isSetupOperator(operator.id), role: (await createOperatorRolesRepository(db).role(operator.id)) ?? 'viewer' }; },
    async version(id: string) {return db.prepare('SELECT version,status FROM oa_operators WHERE id=?').bind(id).first<{version:number;status:string}>();},
    async initialized() { return Boolean(await db.prepare('SELECT 1 FROM oa_bootstrap').first()); },
    async importSnapshot() {
      const { results } = await db.prepare(`SELECT o.id, o.email, (m.id IS NOT NULL) AS imported,
        (o.email='deleted-'||lower(o.id)||'@operator.invalid') AS erased,
        CASE WHEN o.role='member' THEN COALESCE(r.role,'viewer') ELSE o.role END AS role
        FROM oa_operators o LEFT JOIN statuspage_import_operator_targets m ON m.id=o.id
        LEFT JOIN operator_roles r ON r.operator_id=o.id
        ORDER BY o.id`)
        .all<{ id: string; email: string; imported: number; erased: number; role: string }>();
      const erased = new Map(results.filter(row => row.erased === 1).map(row => [row.id, targetIdentity('lamp', 'operator', row.id)]));
      const retained = erased.size ? (await db.prepare(`SELECT identity FROM ik_d1_erased_targets WHERE destination='lamp'
        AND identity IN (SELECT value FROM json_each(?))`).bind(JSON.stringify([...erased.values()])).all<{ identity: string }>()).results : [];
      const retainedIdentities = new Set(retained.map(row => row.identity));
      // Let the kit reject and withdraw a bundle when it still has the target
      // tombstone. After archive restore, the native tombstone prevents replay.
      return results.filter(row => !retainedIdentities.has(erased.get(row.id) ?? ''))
        .map(row => ({ ...row, imported: row.imported === 1, erased: row.erased === 1 }));
    },
    async listOperators(): Promise<StoredOperator[]> {
      return (await db.prepare("SELECT o.id,o.email,o.display_name AS displayName,CASE WHEN b.claim_id=o.id THEN 1 ELSE 0 END AS isSetupOperator,CASE WHEN o.role IN ('owner','admin') THEN o.role ELSE COALESCE((SELECT role FROM operator_roles WHERE operator_id=o.id),'viewer') END AS role FROM oa_operators o LEFT JOIN oa_bootstrap b ON b.singleton=1 WHERE o.status='active' ORDER BY o.email").all<StoredOperator>()).results;
    },
    async listInvitedOperators(): Promise<StoredOperator[]> {
      return (await db.prepare("SELECT id,email,display_name AS displayName,0 AS isSetupOperator,CASE WHEN role IN ('owner','admin') THEN role ELSE COALESCE((SELECT role FROM operator_roles WHERE operator_id=oa_operators.id),'viewer') END AS role FROM oa_operators WHERE status='invited' ORDER BY email").all<StoredOperator>()).results;
    },
    async listFormerOperators(): Promise<StoredFormerOperator[]> {
      return (await db.prepare("SELECT p.id,p.email,p.display_name AS displayName,EXISTS(SELECT 1 FROM oa_bootstrap WHERE claim_id=p.id) AS isSetupOperator,p.deactivated_at AS deactivatedAt,CASE WHEN o.role IN ('owner','admin') THEN o.role ELSE COALESCE((SELECT role FROM operator_roles WHERE operator_id=o.id),'viewer') END AS role FROM operators p JOIN oa_operators o ON o.id=p.id WHERE o.status='inactive' AND p.email <> 'deleted-' || lower(p.id) || '@operator.invalid' ORDER BY p.email").all<StoredFormerOperator>()).results;
    },
    invitationRoleStatements(event: AuthAuditEvent, role: StoredOperator["role"]): AuthAuditStatement[] {
      if (event.action !== 'operators.invite' || !event.subjectId) return [];
      if (role === 'owner' || role === 'admin') return [['DELETE FROM operator_roles WHERE operator_id=?', [event.subjectId]]];
      return [[`INSERT INTO operator_roles(operator_id,role) VALUES(?,?)
        ON CONFLICT(operator_id) DO UPDATE SET role=excluded.role`, [event.subjectId, role]]];
    },
    async recordInvitation(email: string, actor: string) {
      const now=nowIso();
      await db.prepare("INSERT INTO audit_entries(id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at) SELECT ?,'operator',id,'invited',?,'{}',?,? FROM oa_operators WHERE email=? AND status='invited'").bind(createUlid(),actor,now,now,email.trim().toLowerCase()).run();
    },
    async recordRevocation(id: string, actor: string) {
      const now = nowIso();
      await db.prepare("INSERT INTO audit_entries(id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at) VALUES (?,'operator',?,'access-revoked',?,'{}',?,?)").bind(createUlid(),id,actor,now,now).run();
    },
    // Base first cancels the invitation or deactivates the operator. The receipt
    // captures the complete target/actor fence inside the same atomic D1 batch
    // as every erasure write. Later statements use that transaction's receipt:
    // removing the actor's own provider/session data cannot cut erasure short.
    async erase(target: Operator, session: Session) {
      const id = target.id, actor = session.operator.id;
      if (id === actor && target.version !== session.operator.version + 1) throw new AuthError('authority_changed', 409);
      const authority = sessionAuthority(session, id === actor ? target.version : undefined);
      const fence = `EXISTS(SELECT 1 FROM oa_operators target WHERE target.id=? AND target.version=? AND target.status='inactive')
        AND (?=? OR NOT EXISTS(SELECT 1 FROM oa_bootstrap WHERE claim_id=?)) AND ${authority.sql}`;
      const args = [id, target.version, id, actor, id, ...authority.params];
      const now = nowIso(), revokedAt = Date.now(), receipt = createUlid();
      const witnessed = "EXISTS(SELECT 1 FROM audit_entries WHERE id=? AND entity_type='operator' AND entity_id=? AND action='deleted' AND operator_id=?)";
      const witness = [receipt, id, actor];
      const statement = (sql: string, ...params: NonNullable<D1Sql['params']>): D1Sql => ({ sql, params });
      const native = [
        statement("INSERT INTO audit_entries(id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at) SELECT ?,'operator',?,'deleted',?,'{}',?,? WHERE " + fence, receipt, id, actor, now, now, ...args),
        statement("UPDATE oa_operators SET email='deleted-' || lower(id) || '@operator.invalid',display_name='Erased operator',version=version+1 WHERE id=? AND " + witnessed, id, ...witness),
        statement("UPDATE incident_updates SET automation_attribution=substr(automation_attribution,1,length(automation_attribution)-length(?)) || 'Erased operator' WHERE author_operator_id=? AND automation_attribution IS NOT NULL AND substr(automation_attribution,-length(?))=? AND " + witnessed, target.displayName,id,target.displayName,target.displayName,...witness),
        statement("UPDATE incident_internal_notes SET body=replace(body,?,'approved by Erased operator;') WHERE author_operator_id=? AND incident_id IN (SELECT incident_id FROM alert_rule_runs) AND " + witnessed, `approved by ${target.displayName};`,id,...witness),
        statement("UPDATE oc_owner_claims SET email='deleted-' || lower(operator_id) || '@operator.invalid' WHERE operator_id=? AND " + witnessed, id, ...witness),
        statement("UPDATE oc_idp_grants SET subject='erased:' || ? WHERE jti IN (SELECT jti FROM oc_owner_claims WHERE operator_id=?) AND EXISTS(SELECT 1 FROM oa_external_identities identity WHERE identity.operator_id=? AND identity.issuer=oc_idp_grants.issuer AND identity.subject=oc_idp_grants.subject) AND " + witnessed, id, id, id, ...witness),
        statement('DELETE FROM oa_external_identities WHERE operator_id=? AND ' + witnessed, id, ...witness),
        statement('DELETE FROM sign_in_people WHERE operator_id=? AND ' + witnessed, id, ...witness),
        statement('DELETE FROM oa_provider_sessions WHERE session_id IN (SELECT id FROM oa_sessions WHERE operator_id=?) AND ' + witnessed, id, ...witness),
        statement('DELETE FROM oa_provider_session_pins WHERE session_id IN (SELECT id FROM oa_sessions WHERE operator_id=?) AND ' + witnessed, id, ...witness),
        statement('UPDATE oa_tokens SET revoked_at=COALESCE(revoked_at,?) WHERE (operator_id=? OR issuer_id=?) AND ' + witnessed, revokedAt, id, id, ...witness),
        statement('UPDATE oa_credentials SET revoked_at=COALESCE(revoked_at,?) WHERE operator_id=? AND ' + witnessed, revokedAt, id, ...witness),
        statement('DELETE FROM oa_owner_email_changes WHERE operator_id=? AND ' + witnessed, id, ...witness),
        statement('DELETE FROM oa_step_up_challenges WHERE operator_id=? AND ' + witnessed, id, ...witness),
        statement('UPDATE oa_sessions SET revoked_at=COALESCE(revoked_at,?) WHERE operator_id=? AND ' + witnessed, revokedAt, id, ...witness),
        statement("UPDATE audit_entries SET reason=NULL,payload_json='{}',updated_at=? WHERE entity_type='operator' AND entity_id=? AND " + witnessed, now, id, ...witness),
      ];
      const subject = { id, values: [target.email] };
      let results: { meta: { changes: number } }[];
      if ((await subjectsInCustody(db, [subject], 'operator')).length) {
        // The initial fence admits the deletion. Its one-off receipt authorizes
        // completion after the erasure itself revokes a self-deleting session.
        const retirement = await retirePersonCustody(db, 'operator', subject,
          [...native, statement('DELETE FROM operator_roles WHERE operator_id=? AND ' + witnessed, id, ...witness),
            statement('DELETE FROM statuspage_import_operator_targets WHERE id=? AND ' + witnessed, id, ...witness)],
          [statement("SELECT CASE WHEN " + witnessed + " THEN 1 ELSE json('Operator erasure authority changed.') END", ...witness)],
          { principalId: actor, authority: statement("(" + fence + ") OR " + witnessed, ...args, ...witness) });
        results = retirement.nativeResults as typeof results;
      } else {
        results = await db.batch(native.map(({ sql, params }) => db.prepare(sql).bind(...params ?? [])));
      }
      if (!results[0].meta.changes) throw new AuthError('authority_changed', 409);
      return Boolean(results[2].meta.changes);
    },
  };
}
