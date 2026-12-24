import { sorryIntake } from './sorry/intake.ts';
import { readInactiveHolds, readSubscriberReconciliation } from "./sorry/subscriber.repository";
import { savedStatuspageHistory } from "../components/imported-catalogue.repository";
import { createSmsRepository } from "../sms/repository";
import { readImportPageSettings } from "./page-settings.repository";
import { createIncidentFollowSettingsRepository } from "../subscribers/incident-follow-settings.repository";
import { createSubscriberLimitRepository } from "../subscribers/limits.repository";
import { fetchSorryPublicResponses, type SorryRead } from "./sorry";
import { keepKnownSteps } from "./sorry/known-steps.repository";
import { readCutover } from "./cutover.repository";
import { loadPlans } from "../../../../modules/import-kit/src/d1/plans";
import { readImportedPublicRecords } from "./alias-repository";
import { sourcePublicAddresses, inspectSourcePublicAddresses, resolvePublicAddresses } from "./public-addresses";
import type { Session } from '@runeditrun/rer/modules/operator-auth';
import { sessionAuthority } from '../../platform/auth/authority';
import { canonicalJson, readD1ImportJob, readD1ImportUndoReport, resumeD1Import, sha256, undoD1Import, type D1ImportContext, type D1Sql, type ImportJob, type ImportPlan } from "../../../../modules/import-kit/src/d1/index.ts";
import { canonicalHash } from "../../../../modules/import-kit/src/provenance/canonical-hash";
import { draftD1Import } from "../../../../modules/import-kit/src/d1/jobs";
import { sourceIdentity } from "../../../../modules/import-kit/src/provenance/identity";
import { stored } from "../../../../modules/import-kit/src/d1/jobs.ts";
import { nowIso } from "../../shared/ids";
import { draftMoveIn, reportFromPlan, type MoveInReport } from "./planning";
import type { Accounting, Snapshot } from "./rows";
import { assertSorryLineage, assertStatuspageSourcePage, deletedAfterUndo, ownedStatuspageSubscribers, ownedWithoutBaseline, sourceSubscribers, statuspageSourcePage, type OwnedRecord } from "./ownership.repository";
import { importSources, isImportSource, sourceAdapter, type SourceInput } from "./adapters";
import type { SavedFile, SourceSubscriber } from "./source";
import { withInstatusAddresses } from "./instatus/api";
import { statuspageSubscriberAddress } from "./statuspage-subscribers";
import { countChanges, subscriberChanges } from "./subscriber-changes";
import { countStopped, readStops } from "./stopped-subscribers";
import type { StatusFeedVendor } from "../../platform/status-feeds/index.ts";
import { attributedStatuspageTargets } from "./targets";
import { doorMapping, moveInPlan, readDoorExport } from './door-plan';
import { approvalCaption } from '../../../../modules/import-kit/src/door/failures';
import { readImportVerification } from './verification.repository';

const DESTINATION = "lamp";
const SOURCES = `(${importSources.map((name) => `'${name}'`).join(",")})`;

/** Store the mapping's native inputs in a stable order. An unchanged source
 * at the same review instant can then recheck its destination without remapping. */
function pageState(snapshot: Snapshot, operatorId: string) {
  const map = <T>(rows: Map<string, T>) => [...rows].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const { allocated, destinations, sorryHolds, ownedPageSubscribers, ownedPageSubscribersByDestination: _ownedByDestination,
    // Who is active already shows in the destinations and their counted states.
    sourceSubscribers: _sourceSubscribers, formerRecords: _formerRecords, stops: _stops,
    countedDestinations, references, orders, pageOrders, templateNames, deletedAfterUndo, ...native } = snapshot;
  return sha256(canonicalJson({ ...native, operatorId, allocated: [...allocated].sort(),
    ...(sorryHolds ? { sorryHolds: map(sorryHolds) } : {}),
    ...(ownedPageSubscribers?.size ? { ownedPageSubscribers: map(ownedPageSubscribers).map(([id,{sourceId: _id,...row}]) => [id, row]) } : {}),
    ...(countedDestinations?.size ? { countedDestinations: [...countedDestinations].sort() } : {}),
    ...(pageOrders.size ? { pageOrders: map(pageOrders) } : {}),
    ...(deletedAfterUndo?.size ? { deletedAfterUndo: map(deletedAfterUndo) } : {}),
    destinations: map(destinations), references: map(references), orders: map(orders), templateNames: map(templateNames ?? new Map()) }));
}

type SubscriberInput = { sourceId: string; raw?: SourceSubscriber };

export type MoveInActor = Session;
/** A door import's plan, for Move in's resume and undo through the door. */
export interface MoveInDoorPlan { planId: string; fingerprint: string; namespace: string }
export interface MoveInResult { job: ImportJob; door: MoveInDoorPlan | null; report: MoveInReport; undo?: Awaited<ReturnType<typeof readD1ImportUndoReport>> & { expiredSubscribers: number };
  /** People of this import who stopped news: an undo leaves them stopped. */ staysStopped?: number }
export interface MoveInHooks {
  publicDataChanged(): Promise<void>;
}

/** The kit evaluates this in D1 before and after every batch: a signed-out or
 * removed operator stops an import at its next batch. */
function importContext(db: D1Database, actor: MoveInActor, namespace = "statuspage", principalId = actor.operator.id, authority?: D1Sql): D1ImportContext {
  return {
    destination: DESTINATION, namespace, mappingVersion: "1",
    storage: { database: db as never, targets: attributedStatuspageTargets(actor.operator.id) },
    batchSize: 4, maxBatches: 3, reversalPolicy: "preserve-conflicts",
    authorization: {
      principalId,
      predicate: () => authority ?? sessionAuthority(actor),
    },
  };
}

/** Door preparation runs under the authority the door admitted: the owner's
 * session for Move in, the installation's active owner for a Business grant.
 * Every door write rechecks that authority itself. */
function doorPreparationContext(db: D1Database, principalId: string, namespace: string, authority: D1Sql): D1ImportContext {
  return {
    destination: DESTINATION, namespace, mappingVersion: "1",
    storage: { database: db as never, targets: attributedStatuspageTargets(principalId) },
    authorization: { principalId, predicate: () => authority },
  };
}

/** Up to three records as the dry run names them, so the owner can find them. */
function recordNames(plan: Pick<ImportPlan, 'entries'>, records: OwnedRecord[]) {
  const named = new Map(plan.entries.map(entry => [`${entry.source.kind}:${entry.source.sourceId}`,
    (entry.source.payload as { accounting?: Accounting[] }).accounting?.find(item => item.kind === entry.source.kind)?.name]));
  const names = [...new Set(records.map(({ kind, sourceId }) => {
    const points = Array.from(named.get(`${kind}:${sourceId}`) || sourceId);
    return points.length > 48 ? `${points.slice(0, 47).join('')}…` : points.join('');
  }))];
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
}

/** A source's saved responses, by file name and content. */
const artifactIdentity = (plan: ImportPlan | { artifacts: Array<{ name: string; sha256: string }> }) => {
  const artifacts = "source" in plan ? plan.source.artifacts : plan.artifacts;
  return canonicalJson(artifacts.map((artifact) => ({ name: artifact.name, sha256: artifact.sha256 })).sort((a, b) => a.name.localeCompare(b.name)));
};

export function createStatuspageImportService(db: D1Database, hooks: MoveInHooks, options: { apiOrigin?: string; capturePublicFeeds?: (source: StatusFeedVendor, publicUrl: string) => Promise<SavedFile[]> } = {}) {
  /** An import Move in made before the door (the operator's own, by its source
   * namespace) or a door import of a listed source, under the session's authority. */
  async function jobOf(id: string, actor: MoveInActor, authority?: D1Sql, legacyPrincipal = actor.operator.id) {
    const row = await db.prepare(`SELECT j.namespace,j.principal_id,d.id AS plan_id,d.fingerprint,d.namespace AS source FROM ik_jobs j LEFT JOIN ik_door_plans d ON d.job_id=j.id WHERE j.id=? AND j.destination=?`).bind(id, DESTINATION).first<{ namespace: string; principal_id: string; plan_id: string | null; fingerprint: string | null; source: string | null }>();
    // A door import's principal is the installation's owner; any owner session reads it.
    if (row?.plan_id && row.source && isImportSource(row.source)) return { context: importContext(db, actor, row.namespace, row.principal_id, authority), door: { planId: row.plan_id, fingerprint: row.fingerprint!, namespace: row.source } };
    if (row && !row.plan_id && row.principal_id === legacyPrincipal && isImportSource(row.namespace)) return { context: importContext(db, actor, row.namespace, row.principal_id, authority), door: null };
    throw new Error("Import not found.");
  }
  async function contextForJob(id: string, actor: MoveInActor) {
    return (await jobOf(id, actor)).context;
  }
  /** Resume and undo of an import made before the door. A door import resumes
   * and undoes through the door, like every new import. */
  async function contextForLegacyJob(id: string, actor: MoveInActor) {
    const job = await jobOf(id, actor);
    if (job.door) throw new Error("Continue or undo this import from Move in.");
    return job.context;
  }
  async function assertAuthority(context: D1ImportContext) {
    const fence = context.authorization.predicate('read', DESTINATION);
    const row = await db.prepare(`SELECT (${fence.sql}) AS allowed`).bind(...fence.params ?? []).first<{ allowed: number }>();
    if (row?.allowed !== 1) throw new Error('NOT_AUTHORIZED');
  }

  async function snapshot(context: D1ImportContext, pageId: string | undefined, componentIds: string[], subscribers: SubscriberInput[], inactiveInstallation?: string): Promise<Snapshot> {
    await assertAuthority(context);
    const [groups, components, counters, allocated, destinations, templates, references, orders] = await db.batch<Record<string, unknown>>([
      db.prepare("SELECT coalesce(max(display_order), -1) AS value FROM component_groups"),
      db.prepare("SELECT coalesce(max(display_order), -1) AS value FROM components"),
      db.prepare("SELECT namespace, last_number FROM reference_counters"),
      db.prepare("SELECT reference FROM reference_allocations"),
      db.prepare("SELECT s.destination, s.state, CASE WHEN EXISTS (SELECT 1 FROM ik_provenance p WHERE p.destination='lamp' AND p.target_kind='subscriber' AND p.target_id=s.id AND p.reversed=0) THEN s.id END AS imported FROM subscribers s"),
      db.prepare("SELECT t.name, CASE WHEN EXISTS (SELECT 1 FROM ik_provenance p WHERE p.destination='lamp' AND p.target_kind IN ('template','update-template') AND p.target_id=t.id AND p.reversed=0) THEN t.id END AS imported FROM incident_templates t"),
      db.prepare("SELECT id, reference FROM incidents UNION ALL SELECT id, reference FROM maintenance"),
      db.prepare("SELECT id, display_order, CASE WHEN group_id IS NULL THEN page_order END AS page_order FROM components UNION ALL SELECT id, display_order, NULL FROM component_groups"),
    ]);
    await assertAuthority(context);
    const savedHistory = pageId ? await savedStatuspageHistory(db, componentIds) : {};
    const last = Object.fromEntries(counters.results.map((row) => [row.namespace, Number(row.last_number)]));
    const address = (row: Record<string, unknown>) => inactiveInstallation ? String(row.destination).trim().toLowerCase() : String(row.destination);
    const nativeDestinations = new Map(destinations.results.map(row => [address(row), row.imported === null ? null : String(row.imported)]));
    const countedDestinations = new Set(destinations.results.filter(row => row.state !== "deactivated").map(address));
    const sorryHolds = inactiveInstallation ? await readInactiveHolds(db, inactiveInstallation) : undefined;
    if (sorryHolds) for (const row of destinations.results) {
      // A local opt-out wins even over a differently cased address.
      if (row.state !== "deactivated" || sorryHolds.has(String(row.imported))) continue;
      nativeDestinations.set(address(row), null);
      countedDestinations.delete(address(row));
    }
    const pageSubscribers = subscribers.filter(row => !row.sourceId.startsWith('incident:'));
    const sourceIds = [...new Set(pageSubscribers.map(row => row.raw?.id ?? row.sourceId))];
    const targetIds = [...new Set(pageSubscribers.flatMap(({raw}) => {
      const id = raw && nativeDestinations.get(statuspageSubscriberAddress(raw));
      return id ? [id] : [];
    }))];
    const ownedPageSubscribers = pageId ? await ownedStatuspageSubscribers(db, pageId, sourceIds, targetIds) : undefined;
    return {
      ...savedHistory,
      ...(pageId ? { ownedPageSubscribers,
        ownedPageSubscribersByDestination: new Map([...ownedPageSubscribers!.values()].map(row => [row.destination, row])),
        page: await readImportPageSettings(db) ?? undefined, smsCountries: (await createSmsRepository(db).settings()).countries } : {}),
      subscriberCounts: await createSubscriberLimitRepository(db).counts(),
      incidentIncludeReport: (await createIncidentFollowSettingsRepository(db).get()).includeReport,
      maxGroupOrder: Number(groups.results[0].value), maxComponentOrder: Number(components.results[0].value),
      lastReference: { INC: last.INC ?? 0, SCH: last.SCH ?? 0 },
      allocated: new Set(allocated.results.map((row) => String(row.reference))),
      references: new Map(references.results.map((row) => [String(row.id), String(row.reference)])),
      orders: new Map(orders.results.map((row) => [String(row.id), Number(row.display_order)])),
      pageOrders: new Map(orders.results.flatMap((row) => row.page_order === null ? [] : [[String(row.id), Number(row.page_order)] as const])),
      templateNames: new Map(templates.results.map((row) => [String(row.name), row.imported === null ? null : String(row.imported)])),
      countedDestinations, sorryHolds,
      deletedAfterUndo: await deletedAfterUndo(db, DESTINATION, context.namespace),
      destinations: nativeDestinations,
    };
  }

  /** Equal operators share native data, but each source record lands once. */
  async function sourceClear(plan: Pick<ImportPlan, 'namespace' | 'entries' | 'fingerprint' | 'principalId'>, business = false) {
    if (plan.namespace === "statuspage") {
      const pageId = statuspageSourcePage(plan.entries);
      if (pageId) await assertStatuspageSourcePage(db, pageId);
    }
    // Door jobs use a bundle-specific kit namespace, so owner uploads are
    // compared with the source's explicit identities. A later upload of an
    // imported source is that import's catch-up (docs/moving-in.md): the door
    // matches its records with the applied snapshot and never imports one
    // twice. A record held outside that baseline would be imported again, so
    // it is refused. Business preparation keeps its own reviewed lineage,
    // archive and restore-check paths and their revision guards.
    if (!business) {
      const owned = await ownedWithoutBaseline(db, DESTINATION, plan.namespace, plan.entries.filter(entry => entry.source.kind !== 'metadata')
        .map((entry): [string, string] => [entry.source.kind, entry.source.sourceId]));
      // An undo keeps records changed in Lamp, and that import stays undone:
      // the owner leaves those records out, and Lamp keeps its own versions.
      if (owned.length && owned.every(row => ['undone', 'rolled_back'].includes(row.state))) throw new Error(`Some of these records stayed in Lamp when their import was undone, because they were changed here: ${recordNames(plan, owned)}. Leave them out of the saved responses to import the rest.${plan.namespace === 'sorry' ? '' : ' A component, group or incident you delete in Lamp comes in again with the next dry run.'}`);
      // An applied import without its snapshot: an erasure withdrew the copy it would be compared with.
      if (owned.length) throw new Error("Lamp can no longer catch up with this source. It compares a new export with its copy of the last one, and it deletes that copy when a subscriber is deleted or an unconfirmed sign-up expires (72 hours after it was imported). Nothing was imported. Enter the news in Lamp by hand, or import the whole export into an empty Lamp.");
    }
    // Exclude this operation so the import kit's post-write authority check
    // accepts its own new job, while serializing competing alias reservations.
    const otherJobs = `SELECT count(*) AS n FROM ik_jobs WHERE destination='lamp' AND namespace IN ${SOURCES} AND NOT (principal_id=? AND fingerprint=?)`;
    const observed = await db.prepare(otherJobs).bind(plan.principalId, plan.fingerprint).first<{n: number}>();
    const pending = (await db.prepare(`SELECT id,plan_json FROM ik_jobs WHERE destination='lamp' AND namespace IN ${SOURCES} AND state NOT IN ('undone','rolled_back')`).all<{id: string; plan_json: string}>()).results;
    const occupied = new Map<string, string>();
    for (const stored of (await loadPlans(pending, db as never)).values()) {
      for (const entry of stored.entries.filter((entry) => !entry.erased && entry.effects.length && ["incident", "maintenance"].includes(entry.source.kind))) {
        const raw = (entry.source.payload as { raw?: { shortlink?: unknown } }).raw;
        // Old jobs can contain addresses that were not validated at their import.
        for (const { path } of inspectSourcePublicAddresses(entry.source.sourceId, raw?.shortlink, entry.source.namespace, (entry.source.payload as { publicAddresses?: string[] }).publicAddresses).addresses) occupied.set(path, `${entry.source.namespace}:${entry.source.kind}:${entry.source.sourceId}`);
      }
    }
    for (const record of await readImportedPublicRecords(db)) {
      for (const { path } of inspectSourcePublicAddresses(record.sourceId, record.shortlink, record.namespace, record.publicAddresses).addresses) occupied.set(path, `${record.namespace}:${record.targetKind}:${record.sourceId}`);
    }
    for (const entry of plan.entries.filter((entry) => entry.effects.length && ["incident", "maintenance"].includes(entry.source.kind))) {
      const raw = (entry.source.payload as { raw?: { shortlink?: unknown } }).raw;
      for (const { path } of sourcePublicAddresses(entry.source.sourceId, raw?.shortlink, entry.source.namespace, (entry.source.payload as { publicAddresses?: string[] }).publicAddresses)) {
        const previous = occupied.get(path);
        if (previous && previous !== `${entry.source.namespace}:${entry.source.kind}:${entry.source.sourceId}`) throw new Error(`Public address ${path} conflicts with imported ${previous}.`);
        occupied.set(path, `${entry.source.namespace}:${entry.source.kind}:${entry.source.sourceId}`);
      }
    }
    const clear = {
      sql: `(SELECT count(*) FROM ik_jobs WHERE destination='lamp' AND namespace IN ${SOURCES} AND NOT (principal_id=? AND fingerprint=?))=? AND NOT EXISTS (SELECT 1 FROM ik_d1_plan_index i JOIN ik_jobs j ON j.id=i.job_id WHERE j.destination=? AND j.namespace=? AND i.source_identity IN (SELECT value FROM json_each(?)) AND j.state NOT IN ('undone','rolled_back') AND NOT (j.principal_id=? AND j.fingerprint=?))`,
      params: [plan.principalId, plan.fingerprint, observed?.n ?? 0, DESTINATION, plan.namespace, JSON.stringify(plan.entries.map((entry) => entry.identity)), plan.principalId, plan.fingerprint],
    };
    const result = await db.prepare(`SELECT ${clear.sql} AS clear`).bind(...clear.params).first<{ clear: number }>();
    if (result?.clear !== 1) throw new Error("Some of these records were imported already. Undo that import first, or import only new saved responses.");
    return clear;
  }

  // An imported subscriber already gone before the undo (an unconfirmed one an earlier
  // Lamp expired, or one erased) reads as retained in the undo report; it is counted apart.
  async function undoReport(id: string, context: D1ImportContext) {
    const report = await readD1ImportUndoReport(id, context, { limit: 1000 });
    const kept = report.dispositions.filter((row) => row.disposition === "retained" && row.targetKind === "subscriber").map((row) => row.targetId);
    const present = new Set(kept.length ? (await db.prepare("SELECT id FROM subscribers WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(kept)).all<{ id: string }>()).results.map((row) => row.id) : []);
    const expired = new Set(kept.filter((targetId) => !present.has(targetId)));
    return { ...report, dispositions: report.dispositions.filter((row) => !(row.targetKind === "subscriber" && expired.has(row.targetId))), expiredSubscribers: expired.size };
  }

  // A catch-up can own unchanged choices through its ancestors. Count the
  // verified inactive rows, not just writes performed by this one job.
  function reconcileCutover(report: MoveInReport) {
    const summary = report.subscriberReconciliation;
    if (!summary) return;
    report.cutover.subscriberMode = summary.subscriberMode;
    if (summary.subscriberMode === "inactive" && (report.state === "dry run" || report.state === "completed")) {
      report.cutover.subscribers = summary.inactive;
      report.cutover.inactiveSubscribers = summary.inactive;
    }
  }

  async function result(id: string, actor: MoveInActor, authority?: D1Sql, legacyPrincipal?: string): Promise<MoveInResult> {
    const { context, door } = await jobOf(id, actor, authority, legacyPrincipal);
    const job = await readD1ImportJob(id, context);
    const { plan } = await stored(id, context);
    const cutover = await readCutover(db, job.id, moveInPlan(plan));
    await assertAuthority(context);
    const report = reportFromPlan(plan, job.state);
    report.cutover = cutover;
    if (job.state === "completed" && report.subscriberReconciliation) {
      report.subscriberReconciliation = await readSubscriberReconciliation(db, id, moveInPlan(plan));
    }
    reconcileCutover(report);
    const existingAddresses = resolvePublicAddresses((await readImportedPublicRecords(db)).map((record) => ({ ...record, target: `${record.targetKind}:${record.targetId}` })));
    report.unavailableAddresses = [...new Set([...report.unavailableAddresses, ...cutover.unavailable])];
    await assertAuthority(context);
    // A door import's job reads as its source, as Move in's history lists it.
    return { job: door ? { ...job, namespace: door.namespace } : job, door, report, ...(job.state === "undone" ? { undo: await undoReport(job.id, context) } : {}),
      ...(["completed", "undoing", "undone"].includes(job.state) ? { staysStopped: await countStopped(db, job.id) } : {}) };
  }

  return {
    /** Hash-only persisted evidence for a receipt, under the same current
     * session and retained-job authority as Move in's normal job read. */
    async verification(id: string, actor: MoveInActor) {
      const context = await contextForJob(id, actor);
      await assertAuthority(context);
      const evidence = await readImportVerification(id, context);
      await assertAuthority(context);
      return evidence;
    },
    /** One door upload, planned as Move in has always planned a source, for the
     * door's own plan: the records it reads and the mapping it applies. Read-only;
     * the door admitted the session or grant first. */
    async prepareDoor(installationId: string, bytes: Uint8Array, namespace: string, principalId: string, operatorId: string, authority: D1Sql, business: boolean, asOf = nowIso(), legacyReview = false) {
      const {input,read} = await readDoorExport(bytes);
      if (namespace!==input.source) throw new Error('The grant namespace must match the source.');
      const context = doorPreparationContext(db, principalId, input.source, authority);
      // Imported records name the operator who imported them as their author.
      const native = await snapshot(context, read.data.page?.id as string | undefined, read.data.components.map(row => row.id),
        input.source === 'statuspage' ? read.records.filter(row => row.kind === "subscriber")
          .map(row => ({ sourceId: row.sourceId, raw: row.payload as SourceSubscriber })) : [], input.subscriberMode === "inactive" ? installationId : undefined);
      const sourcePage = read.sourceInfo?.pageId ?? read.data.page?.id as string | undefined;
      if (read.subscriberLists?.length && sourcePage) native.sourceSubscribers = await sourceSubscribers(db, namespace, sourcePage);
      if (namespace !== "sorry" && read.data.subscribers.length) native.stops = await readStops(db, namespace);
      if (namespace === "sorry") {
        await assertSorryLineage(db, installationId, read.sourceInfo?.pageId, input.subscriberMode === "inactive");
        await keepKnownSteps(db, installationId, read as SorryRead);
      }
      const reviewed = pageState(native, operatorId);
      const draft = draftMoveIn(read,native,operatorId,asOf);
      // Only reviews saved before the destination digest used the internal
      // planner's fingerprint. New reviews admit the final door plan once.
      const plan = legacyReview ? await draftD1Import(draft.source,draft.mapping,context)
        : { ...draft, principalId, fingerprint: canonicalHash(draft.entries) };
      await sourceClear(plan, business);
      await assertAuthority(context);
      return { ...doorMapping(plan, reviewed), inactivePageState: input.subscriberMode === "inactive" ? reviewed : undefined };
    },
    async reviewDestination(installationId: string, plan: ImportPlan, fingerprint: string, expected: string, principalId: string, operatorId: string, authority: D1Sql, business = false) {
      const view = moveInPlan(plan);
      const context = doorPreparationContext(db, principalId, view.namespace, authority);
      const pageId = view.entries.find(entry => entry.source.kind === "page")?.source.sourceId;
      const componentIds = view.entries.filter(entry => entry.source.kind === "component").map(entry => entry.source.sourceId);
      const subscribers = view.namespace === 'statuspage' ? view.entries.filter(entry => entry.source.kind === "subscriber")
        .map(({source}) => ({ sourceId: source.sourceId, raw: (source.payload as { raw?: SourceSubscriber }).raw })) : [];
      if (pageState(await snapshot(context, pageId, componentIds, subscribers, sorryIntake(view).inactive ? installationId : undefined), operatorId) !== expected) return false;
      const entries = view.entries.map(entry => ({
        ...entry, identity: sourceIdentity(DESTINATION, view.namespace, entry.source.kind, entry.source.sourceId),
      }));
      await sourceClear({ ...view, entries, fingerprint }, business);
      await assertAuthority(context);
      return true;
    },
    /** A source Move in imported before the door, by its saved responses (an
     * import the operator made and did not undo): Move in reports it as already
     * imported and changes nothing, as it always has. Door imports carry their own
     * kit namespace, so only those earlier imports match. */
    async importedBefore(bytes: Uint8Array, namespace: string, actor: MoveInActor, authority?: D1Sql, legacyPrincipal = actor.operator.id) {
      const context = importContext(db, actor, namespace, legacyPrincipal, authority);
      await assertAuthority(context);
      const rows = (await db.prepare("SELECT id FROM ik_jobs WHERE principal_id=? AND destination=? AND namespace=? AND state NOT IN ('undone','rolled_back') ORDER BY rowid DESC").bind(legacyPrincipal, DESTINATION, namespace).all<{ id: string }>()).results;
      if (!rows.length) return null;
      const {input,read} = await readDoorExport(bytes);
      if (namespace!==input.source || input.subscriberMode === "inactive") return null;
      const identity = artifactIdentity(read);
      for (const row of rows) {
        const { plan } = await stored(row.id, context);
        if (artifactIdentity(plan) !== identity) continue;
        const current = await result(row.id, actor, authority, legacyPrincipal);
        return { report: { ...current.report, state: "already imported" }, jobId: row.id };
      }
      await assertAuthority(context);
      return null;
    },
    /** Writes nothing: reads a source account or public page with its key or
     * address, and returns its saved responses for Move in to upload. The key is
     * used for these reads and never saved. */
    async fetchSource(input: SourceInput, actor: MoveInActor) {
      await assertAuthority(importContext(db, actor));
      if (input.source === "sorry" && input.publicUrl) return fetchSorryPublicResponses({ publicUrl: input.publicUrl });
      // A Statuspage, Instatus or Better Stack page's own public feeds, read keyless through the website reader's guard.
      if (input.publicUrl && (input.source === "statuspage" || input.source === "instatus" || input.source === "betterstack")) {
        if (!options.capturePublicFeeds) throw new Error("Lamp can't read public status pages here.");
        return options.capturePublicFeeds(input.source, input.publicUrl).catch(() => { throw new Error("That status page's public feeds could not be read."); });
      }
      if (!input.pageId || !input.apiKey) throw new Error(`Choose saved ${sourceAdapter(input.source).label} responses, or enter a page ID and API key.`);
      const files = await sourceAdapter(input.source).fetch({ pageId: input.pageId, apiKey: input.apiKey }, options.apiOrigin);
      return input.source === "instatus" && options.capturePublicFeeds ? withInstatusAddresses(files, input.pageId, options.capturePublicFeeds) : files;
    },
    /** The dry-run report of a door plan, from the plan the owner reviews. A
     * plan whose import already finished reads as already imported. */
    async planReport(plan: ImportPlan, jobId: string | null, actor: MoveInActor, authority?: D1Sql, previousJobId?: string | null, agent = false) {
      const compare = async (applied: boolean) => {
        const changes = await subscriberChanges(db, plan, applied);
        return changes ? { subscriberChangeCounts: countChanges(changes), ...(agent ? {} : { subscriberChanges: changes }) } : {};
      };
      if (jobId) {
        const current = await result(jobId, actor, authority);
        // Nothing changed there. The owner still needs to know who joined or left here, most of all on the way back.
        if (current.job.state === "completed") return { report: { ...current.report, state: "already imported", ...await compare(true) }, jobId };
      }
      const report = reportFromPlan(plan);
      if (previousJobId && report.subscriberReconciliation) {
        report.subscriberReconciliation = await readSubscriberReconciliation(db, previousJobId, moveInPlan(plan), true);
      }
      reconcileCutover(report);
      if (previousJobId) Object.assign(report, await compare(false));
      await assertAuthority(importContext(db, actor, "statuspage", actor.operator.id, authority));
      return { report };
    },
    async resume(id: string, actor: MoveInActor) {
      const context = await contextForLegacyJob(id, actor);
      const before = await readD1ImportJob(id, context);
      if (before.state === "applying" || before.state === "queued") {
        await resumeD1Import(id, context);
        if ((await readD1ImportJob(id, context)).state === "completed") await hooks.publicDataChanged();
      }
      return result(id, actor);
    },
    /** Removes what the import created and nobody changed since; changed records stay and are named. */
    async undo(id: string, actor: MoveInActor) {
      const context = await contextForLegacyJob(id, actor);
      await undoD1Import(id, context);
      await assertAuthority(context);
      await hooks.publicDataChanged();
      return result(id, actor);
    },
    /** How many people of this import stay stopped when it is undone. */
    staysStopped: (id: string) => countStopped(db, id),
    read: (id: string, actor: MoveInActor) => result(id, actor),
    /** Move in's history: every door import, the owner's own and Business's,
     * with the operator's imports from before the door. */
    async list(actor: MoveInActor) {
      const context = importContext(db, actor);
      await assertAuthority(context);
      // A queued job can exist before the door records its job ID. Its operation
      // key and fingerprint still identify the reviewed plan for the next apply.
      const rows = (await db.prepare(`SELECT j.id,coalesce(d.namespace,j.namespace) AS namespace,
        j.state,j.checkpoint,j.total,d.id AS planId,d.fingerprint,a.plan_id AS approved,
        a.owner,a.approved_at,a.approval_id,a.reviewer,f.reason_code AS failure
        FROM ik_jobs j
        LEFT JOIN ik_door_plans d ON substr(j.operation_key,1,5)='door:' AND d.id=substr(j.operation_key,6)
          AND (d.job_id=j.id OR (j.state='queued' AND d.job_id IS NULL AND j.fingerprint=d.fingerprint))
        LEFT JOIN ik_door_approvals a ON a.plan_id=d.id AND a.fingerprint=d.fingerprint
        LEFT JOIN ik_door_apply_failures f ON f.plan_id=d.id
        WHERE j.destination=? AND ((d.id IS NULL AND j.principal_id=? AND j.namespace IN ${SOURCES}) OR d.namespace IN ${SOURCES})
        ORDER BY j.rowid DESC LIMIT 30`).bind(DESTINATION, actor.operator.id).all<Record<string, unknown>>()).results;
      // Imports undo newest first, so only the newest one standing of each source can be next.
      const next = rows.filter((job, index) => job.state === "completed" && index === rows.findIndex(row => row.state === "completed" && row.namespace === job.namespace));
      const stopped = new Map(await Promise.all(next.map(async job => [job.id, await countStopped(db, String(job.id))] as const)));
      await assertAuthority(context);
      // An owner's approval reads "approved by …", Business's "approved via Business by …", and a failed apply says so.
      return rows.map(({ approved, owner, approved_at, approval_id, reviewer, failure, ...job }) => ({
        ...job,
        ...(stopped.has(job.id) ? { staysStopped: stopped.get(job.id) } : {}),
        canResume: job.state === "applying" || (job.state === "queued" && approved !== null && failure === null),
        approver: owner ?? null,
        approvedAt: approved_at ?? null,
        approvalCaption: approved === null ? null : approvalCaption({ owner, approved_at, approval_id, reviewer }, job.fingerprint, failure),
      }));
    },
  };
}

export type StatuspageImportService = ReturnType<typeof createStatuspageImportService>;
