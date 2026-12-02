import { Buffer } from 'node:buffer';
import { retireD1ImportCustody, sha256, type D1ImportContext, type D1Sql } from '../../../../modules/import-kit/src/d1/index.ts';
import { loadPlans } from '../../../../modules/import-kit/src/d1/plans';
import type { ImportPlan, SourceRecord } from '../../../../modules/import-kit/src/types';
import { statuspageTargets } from './targets';

/** A person leaving Lamp, with the exact addresses they were known by. */
export interface CustodySubject { id: string; values: string[] }

/** Lamp's own read of the door's retained plan snapshots, upload bundles and
 * Business archives: every record an upload or archive held, imported or not,
 * as text. Upload and archive chunks are base64 of one UTF-8 bundle, and a
 * chunk may split a character. */
async function doorTexts(db: D1Database): Promise<string[]> {
  const [plans, uploads, archives] = await db.batch<{ owner: string; body: string }>([
    db.prepare('SELECT plan_id AS owner,body FROM ik_door_plan_chunks ORDER BY plan_id,ordinal'),
    db.prepare('SELECT upload_id AS owner,base64 AS body FROM ik_door_chunks ORDER BY upload_id,ordinal'),
    db.prepare('SELECT archive_id AS owner,base64 AS body FROM ik_door_archive_chunks ORDER BY archive_id,ordinal'),
  ]);
  const grouped = <T>(rows: Array<{ owner: string; body: string }>, part: (body: string) => T) => {
    const owners = new Map<string, T[]>();
    for (const row of rows) owners.set(row.owner, [...owners.get(row.owner) ?? [], part(row.body)]);
    return [...owners.values()];
  };
  return [
    ...grouped(plans.results, (body) => body).map((parts) => parts.join('')),
    ...[...grouped(uploads.results, (body) => Buffer.from(body, 'base64')), ...grouped(archives.results, (body) => Buffer.from(body, 'base64'))].map((parts) => Buffer.concat(parts).toString('utf8')),
  ];
}

function sourceUserEmail(record: SourceRecord) {
  const email = (record.payload as { raw?: { user?: { email?: unknown } } } | null)?.raw?.user?.email;
  return typeof email === 'string' ? email.toLowerCase() : undefined;
}

const instatusUserHash = (email: string) => sha256('instatus-user:' + email.toLowerCase());

export function instatusUserErasureGuard(plan: ImportPlan, namespace: string): D1Sql | undefined {
  if (namespace !== 'instatus') return;
  const identities = new Set<string>();
  for (const { source } of plan.entries) {
    if (source.kind !== 'teammate' && source.kind !== 'incident') continue;
    const email = sourceUserEmail(source);
    if (email) identities.add(instatusUserHash(email));
  }
  if (identities.size) return {
    sql: 'NOT EXISTS(SELECT 1 FROM instatus_erased_users WHERE identity_hash IN (SELECT value FROM json_each(?)))',
    params: [JSON.stringify([...identities])],
  };
}

/** A previous erasure may have withdrawn the door's bundles while a peer's
 * incident or unowned membership still holds this operator in a committed job. */
async function retainedOperatorEmails(db: D1Database, wanted: Set<string>) {
  const found = new Set<string>();
  let cursor = '';
  while (found.size < wanted.size) {
    const job = await db.prepare(`SELECT j.id,j.plan_json FROM ik_jobs j WHERE j.destination='lamp' AND j.id>?
      AND (j.namespace='instatus' OR EXISTS(SELECT 1 FROM ik_door_plans p WHERE p.namespace='instatus'
        AND (p.job_id=j.id OR j.operation_key='door:'||p.id))) ORDER BY j.id LIMIT 1`).bind(cursor).first<{id:string;plan_json:string}>();
    if (!job) break;
    cursor = job.id;
    const plan = (await loadPlans([job], db as never)).get(job.id)!;
    for (const entry of plan.entries) {
      if (entry.erased || !['incident', 'teammate'].includes(entry.source.kind)) continue;
      const email = sourceUserEmail(entry.source);
      if (email && wanted.has(email)) found.add(email);
    }
  }
  return found;
}

/** Which subjects import custody holds: a subscriber an import created, or an
 * address inside a retained door bundle or plan snapshot. Those are erased
 * through the kit; anyone else is an ordinary native deletion. */
export async function subjectsInCustody(db: D1Database, subjects: CustodySubject[], kind: 'subscriber' | 'teammate' = 'subscriber'): Promise<CustodySubject[]> {
  if (!subjects.length) return [];
  const imported = new Set((await db.prepare("SELECT DISTINCT target_id AS id FROM ik_provenance WHERE destination='lamp' AND target_kind=? AND target_id IN (SELECT value FROM json_each(?))")
    .bind(kind, JSON.stringify(subjects.map((subject) => subject.id))).all<{ id: string }>()).results.map((row) => row.id));
  if (subjects.every((subject) => imported.has(subject.id))) return subjects;
  // Addresses compare case-insensitively: a source may spell one in any case.
  const texts = (await doorTexts(db)).map((text) => text.toLowerCase());
  const held = (value: string) => [value, JSON.stringify(value).slice(1, -1)].map((form) => form.toLowerCase()).some((form) => texts.some((text) => text.includes(form)));
  for (const subject of subjects) if (subject.values.some(value => value && held(value))) imported.add(subject.id);
  if (kind === 'teammate' && imported.size < subjects.length) {
    const pending = subjects.filter(subject => !imported.has(subject.id));
    const retained = await retainedOperatorEmails(db, new Set(pending.flatMap(subject => subject.values.map(value => value.toLowerCase()))));
    for (const subject of pending) if (subject.values.some(value => retained.has(value.toLowerCase()))) imported.add(subject.id);
  }
  return subjects.filter(subject => imported.has(subject.id));
}

/** Erase a subscriber from Lamp's import custody in one D1 batch with their
 * native deletion: their imported records become tombstones in every import,
 * the door's retained bundles, plan snapshots and archive bytes are withdrawn
 * whole (they are indivisible), and the kit journals it. `authority` is the deletion's own
 * admission, checked before and after the batch's writes. Lamp's archives never
 * carry import custody, so `checkpoint`, the deletion's record, fences it. */
export async function retireSubscriberCustody(db: D1Database, subject: CustodySubject, native: D1Sql[], checkpoint: D1Sql[], authorization: { principalId: string; authority: D1Sql }) {
  return retirePersonCustody(db, 'subscriber', subject, native, checkpoint, authorization);
}

export async function retirePersonCustody(db: D1Database, kind: 'subscriber' | 'teammate', subject: CustodySubject, native: D1Sql[], checkpoint: D1Sql[], authorization: { principalId: string; authority: D1Sql }) {
  const context: D1ImportContext = {
    destination: 'lamp', namespace: `${kind}-erasure`, mappingVersion: '1',
    storage: { database: db as never, targets: kind === 'teammate' ? {
      ...statuspageTargets,
      matchesParts(row, destination, targetKind, id) {
        // A teammate may have matched an existing Lamp account without creating
        // an owned target. The erasure checkpoint fences that native account.
        if (!row && targetKind === 'teammate') return [{ sql: 'NOT EXISTS(SELECT 1 FROM statuspage_import_teammate_targets WHERE id=?)', params: [id] }];
        return statuspageTargets.matchesParts!(row, destination, targetKind, id);
      },
    } : statuspageTargets },
    authorization: { principalId: authorization.principalId, predicate: () => authorization.authority },
  };
  const values = subject.values.filter(Boolean);
  const retirement = kind === 'teammate' ? [...checkpoint, {
    sql: 'INSERT OR IGNORE INTO instatus_erased_users(identity_hash) SELECT value FROM json_each(?)',
    params: [JSON.stringify(values.map(instatusUserHash))],
  }] : checkpoint;
  const related = kind === 'teammate' ? {
    // An incident retains its original creator separately from its native
    // timeline. Erase that person's entire identity without severing the incident.
    fields: values.map(value => ({ path: ['raw', 'user'], emailProperty: 'email', value, optional: true })),
    source(record: SourceRecord) {
      const email = sourceUserEmail(record);
      return record.kind === kind && values.some(value => value.toLowerCase() === email);
    },
  } : undefined;
  return retireD1ImportCustody({ target: { kind, id: subject.id }, values, related }, native, context, retirement);
}
