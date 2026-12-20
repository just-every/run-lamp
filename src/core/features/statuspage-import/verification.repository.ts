import { readSubscriberReconciliation } from './sorry/subscriber.repository';
import { canonicalJson, readD1ImportJob, readD1PersistedImport, sha256, type D1ImportContext, type ImportPlan, type TargetRow } from '../../../../modules/import-kit/src/d1/index';
import { stored } from '../../../../modules/import-kit/src/d1/jobs';
import { attachmentHash } from '../../../../modules/import-kit/src/provenance/identity';
import type { ProvenanceRow } from '../../../../modules/import-kit/src/types';
import { entityTables, type NativeValue } from './rows';
import { sorryRowReconciliation } from './reconciliation';
import { reportFromPlan } from './planning';
import { moveInPlan } from './door-plan';

/** The policy describes the real version-1 mapping; its implementation is bound
 * separately by the candidate revision in the signed receipt. */
const sorryMappingPolicy = 'Lamp Move in mapping v1: Sorry groups and components retain order and source identity; notice messages and publication times map to native incident or maintenance history. Source lifecycle and field transformations are named by the reviewed accounting report. Public captures have no subscribers. Every mapped source entity is one atomic native target with retained source/artifact provenance; import sends no notifications.';

const digest = (value: unknown) => sha256(canonicalJson(value));
const key = (kind: string, id: string) => canonicalJson([kind, id]);
const targetIdentity = (destination: string, kind: string, id: string) => digest([destination, kind, id]);
const order = (values: string[]) => values.sort();

function rowDigest(row: Pick<TargetRow, 'destination' | 'targetKind' | 'targetId' | 'value' | 'attachment'>) {
  return digest({ targetIdentitySha256: targetIdentity(row.destination, row.targetKind, row.targetId), valueSha256: digest(row.value), attachmentSha256: attachmentHash(row.attachment) });
}

function provenanceDigest(row: Pick<ProvenanceRow, 'sourceIdentity' | 'sourceKind' | 'sourceId' | 'sourceHash' | 'artifactHash' | 'location' | 'destination' | 'targetKind' | 'targetId' | 'valueHash' | 'attachmentHash'>) {
  return digest({ sourceIdentitySha256: row.sourceIdentity, sourceKind: row.sourceKind, sourceIdSha256: sha256(row.sourceId), sourceSha256: row.sourceHash, artifactSha256: row.artifactHash, locationSha256: digest(row.location), targetIdentitySha256: targetIdentity(row.destination, row.targetKind, row.targetId), valueSha256: row.valueHash, attachmentSha256: row.attachmentHash });
}

/** Multiset difference: duplicate rows cannot disappear through set equality. */
function difference(source: string[], target: string[]) {
  const counts = new Map<string, number>();
  for (const value of source) counts.set(value, (counts.get(value) ?? 0) + 1);
  for (const value of target) counts.set(value, (counts.get(value) ?? 0) - 1);
  return [...counts.values()].reduce((total, count) => total + Math.abs(count), 0);
}

function comparison(source: string[], target: string[]) {
  return { sourceCount: source.length, targetCount: target.length, sourceManifestSha256: digest(source), targetManifestSha256: digest(target) };
}

function entityCounts(rows: Array<Pick<TargetRow, 'targetKind' | 'value'>>, namespace: string) {
  const counts = { group: 0, component: 0, incident: 0, maintenance: 0, updates: 0 };
  const statuspage = { page: 0, subscriber: 0 };
  for (const row of rows) {
    const kind = row.targetKind;
    const tables = (row.value as unknown as NativeValue).tables;
    if (kind === 'page' || kind === 'subscriber') statuspage[kind] += tables[Object.keys(entityTables[kind])[0]]?.length ?? 0;
    if (kind === 'group' || kind === 'component' || kind === 'incident' || kind === 'maintenance') counts[kind] += tables[Object.keys(entityTables[kind])[0]]?.length ?? 0;
    if (row.targetKind === 'incident') counts.updates += tables.incident_updates?.length ?? 0;
    if (row.targetKind === 'maintenance') counts.updates += tables.import_maintenance_updates?.length ?? 0;
  }
  return namespace === 'statuspage' ? { ...counts, ...statuspage } : counts;
}

/** The capture includes rows the door could not carry. Count those source
 * identities and their messages independently of the planned native effects. */
function statuspageSourceCounts(plan: ImportPlan) {
  const counts = { group: 0, component: 0, incident: 0, maintenance: 0, page: 0, subscriber: 0, updates: 0 };
  for (const { source } of plan.entries) {
    const { kind } = source;
    if (kind === 'group' || kind === 'component' || kind === 'incident' || kind === 'maintenance' || kind === 'subscriber' || kind === 'page') counts[kind]++;
    if (kind === 'incident' || kind === 'maintenance') {
      const { raw } = source.payload as { raw?: { incident_updates?: Array<{ id: string }> } };
      counts.updates += new Set(raw?.incident_updates?.map(update => update.id)).size;
    }
  }
  return counts;
}

/** Unchanged records in a catch-up still belong to an earlier import in the
 * same installation and source lineage. Count their surviving native targets
 * without adding those earlier writes to this job's cryptographic manifests. */
async function statuspageNativeCounts(id: string, plan: ImportPlan, context: D1ImportContext, persisted: Awaited<ReturnType<typeof readD1PersistedImport>>) {
  const { results } = await context.storage.database.prepare(`WITH RECURSIVE lineage AS (
    SELECT job_id,previous_id,installation_id,namespace FROM ik_door_plans WHERE job_id=? AND namespace=?
    UNION SELECT p.job_id,p.previous_id,p.installation_id,p.namespace FROM ik_door_plans p
      JOIN lineage l ON p.id=l.previous_id AND p.installation_id=l.installation_id AND p.namespace=l.namespace
  ) SELECT job_id FROM lineage`).bind(id, plan.namespace).all<{ job_id: string }>();
  const jobs = new Set([id, ...results.map(row => row.job_id)]);
  const source = new Set(plan.entries.map(entry => key(entry.source.kind, entry.source.sourceId)));
  const targets = new Set(persisted.provenance.filter(row => !row.reversed && jobs.has(row.jobId)
    && source.has(key(row.sourceKind, row.sourceId))).map(row => key(row.targetKind, row.targetId)));
  return entityCounts(persisted.rows.filter(row => targets.has(key(row.targetKind, row.targetId))), plan.namespace);
}

/** Read-only receipt evidence. Stored plan, provenance and actual native values
 * are independently projected before hashing. Nothing returns source messages,
 * names, subscriber destinations, uploaded bytes or before-images. The kit's
 * complete-set read fences custody and native data under current authority. */
export async function readImportVerification(id: string, context: D1ImportContext) {
  const before = await readD1ImportJob(id, context);
  if (before.state !== 'completed') throw new Error('Import verification requires a completed import.');
  const { plan } = await stored(id, context);
  if (plan.entries.some(entry => entry.erased)) throw new Error('Erased source records cannot issue an import verification receipt.');
  const persisted = await readD1PersistedImport(context);
  // Global counts include completed work: a silently created delivery or an
  // invitation claim remains observable even if the import queued no pending
  // outbox work. No recipient, message or invitation value is returned.
  const authority = context.authorization.predicate('read', context.destination);
  const notifications = await context.storage.database.prepare(`SELECT
    (SELECT count(*) FROM notification_outbox) AS outbox,
    (SELECT count(*) FROM notification_delivery_records) AS deliveries,
    (SELECT count(*) FROM statuspage_import_invites) AS invitations
    WHERE ${authority.sql}`).bind(...authority.params ?? []).first<{ outbox: number; deliveries: number; invitations: number }>();
  if (!notifications) throw new Error('NOT_AUTHORIZED');
  const sourcePlan = moveInPlan(plan);
  const subscriberReconciliation = await readSubscriberReconciliation(context.storage.database, id, sourcePlan);
  const after = await readD1ImportJob(id, context);
  if (canonicalJson(before) !== canonicalJson(after)) throw new Error('The import changed while its verification evidence was read.');

  const effects = plan.entries.flatMap(entry => entry.effects.map(effect => ({ entry, effect })));
  const actualProvenance = persisted.provenance.filter(row => row.jobId === id && !row.reversed);
  const owned = new Set([...effects.map(({ effect }) => key(effect.targetKind, effect.targetId)), ...actualProvenance.map(row => key(row.targetKind, row.targetId))]);
  const actualRows = persisted.rows.filter(row => owned.has(key(row.targetKind, row.targetId)));
  const expectedRows = effects.map(({ effect }) => ({ destination: plan.destination, ...effect }));
  const manifests = {
    rows: { source: order(expectedRows.map(rowDigest)), target: order(actualRows.map(rowDigest)) },
    provenance: {
      source: order(effects.map(({ entry, effect }) => provenanceDigest({ sourceIdentity: entry.identity, sourceKind: entry.source.kind, sourceId: entry.source.sourceId, sourceHash: entry.source.payloadHash, artifactHash: entry.source.artifactHash, location: entry.source.location, destination: plan.destination, targetKind: effect.targetKind, targetId: effect.targetId, valueHash: digest(effect.value), attachmentHash: attachmentHash(effect.attachment) }))),
      target: order(actualProvenance.map(provenanceDigest)),
    },
    attachments: {
      source: order(expectedRows.filter(row => row.attachment).map(row => digest({ targetIdentitySha256: targetIdentity(row.destination, row.targetKind, row.targetId), attachmentSha256: attachmentHash(row.attachment) }))),
      target: order(actualRows.filter(row => row.attachment).map(row => digest({ targetIdentitySha256: targetIdentity(row.destination, row.targetKind, row.targetId), attachmentSha256: attachmentHash(row.attachment) }))),
    },
  };
  const items = plan.entries.filter(entry => entry.unmapped.length).map(entry => ({ sourceIdentitySha256: entry.identity, sourceKind: entry.source.kind, fields: [...new Set(entry.unmapped.map(item => item.field ?? 'record'))].sort() })).sort((a, b) => a.sourceIdentitySha256.localeCompare(b.sourceIdentitySha256));
  const revisionsByTarget = new Map<string, string | null>();
  for (const row of actualRows) {
    const identity = key(row.targetKind, row.targetId);
    // Two native rows sharing one identity are a discrepancy even if their revisions match.
    revisionsByTarget.set(identity, revisionsByTarget.has(identity) ? null : row.revision);
  }
  const revisions = actualProvenance.filter(row => revisionsByTarget.get(key(row.targetKind, row.targetId)) !== row.appliedRevision).length;
  const mappingPolicy = sourcePlan.namespace === 'sorry' ? sorryMappingPolicy +
    (subscriberReconciliation?.subscriberMode === 'inactive' ? ' Email preferences are retained inactive with exact component choices. No consent to send is inferred.' : '')
    : `Lamp Move in mapping v1 (${sourcePlan.namespace}): the reviewed plan identifies each source record, the fields transformed or omitted, and its native targets. Historical updates retain their publication times. Import does not notify subscribers.`;
  const differences = { rows: difference(manifests.rows.source, manifests.rows.target), provenance: difference(manifests.provenance.source, manifests.provenance.target), attachments: difference(manifests.attachments.source, manifests.attachments.target), revisions };
  return {
    job: { id: after.id, state: after.state, fingerprint: after.fingerprint },
    counts: plan.counts,
    mapping: { version: plan.mappingVersion, policy: mappingPolicy, policySha256: sha256(mappingPolicy) },
    reconciliation: { rows: comparison(manifests.rows.source, manifests.rows.target), provenance: comparison(manifests.provenance.source, manifests.provenance.target), attachments: comparison(manifests.attachments.source, manifests.attachments.target) },
    ...(plan.entries.some(entry => (entry.source.payload as { fieldLedger?: unknown }).fieldLedger) ? { fieldLedger: reportFromPlan(plan).fieldLedger } : {}),
    subscriberReconciliation,
    rowReconciliation: sorryRowReconciliation(sourcePlan) ?? null,
    unmapped: { count: items.length, itemManifestSha256: digest(items), items },
    sourceCounts: sourcePlan.namespace === 'statuspage' ? statuspageSourceCounts(sourcePlan) : entityCounts(expectedRows, sourcePlan.namespace),
    nativeCounts: sourcePlan.namespace === 'statuspage' ? await statuspageNativeCounts(id, sourcePlan, context, persisted) : entityCounts(actualRows, sourcePlan.namespace), manifests, differences, notifications,
    unexplainedDifferences: Object.values(differences).reduce((total, count) => total + count, 0),
  };
}
