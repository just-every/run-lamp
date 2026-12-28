import { Buffer } from "node:buffer";
import { z } from "zod";
import { CHUNK_BYTES } from "../../../../../modules/import-kit/src/door/uploads";
import { parseJson } from "../../../../../modules/import-kit/src/readers/json";
import { assertNoCredentials } from "../../../../../modules/import-kit/src/provenance/identity";
import { sealedDefaults } from "../native-tables";
import { canonicalJson, sha256, type D1Sql } from "../../../../../modules/import-kit/src/d1/index";
import { targetIdentity } from "../../../../../modules/import-kit/src/d1/erasure-index";
import { insertJsonRows, exactRows } from "../../../../../modules/import-kit/src/d1/sets";
import { assertion, sql, transact } from "../../../../../modules/import-kit/src/door/store";
import { createImportDoorRepository } from "../door.repository";
import { doorExport, readDoorExport } from "../door-plan";
import { subscriberLimits } from "../../subscribers/limits";
import { inactiveSubscriberId, stableId, type Row } from "../rows";
import { currentMapping, digest, planBody, requireEvidence, reviewedMapping, unchanged } from "./preference-mapping.repository";
import { activeOriginalSchema, originalSchema, preferences, type StageInput } from "./preference-batch";
import { reviewEarlierMembers, unchangedMembers } from "./preference-members.repository";
import { previousPreferences } from "./preference-stops.repository";
import { preferencePageId } from "./component-parity";
import { readSorryResponses } from "./read";
import { SorryTemplatePageError } from "./errors";
import { checkReservation, type Reservation } from "./preference-policy.repository";
import { privateUploadName } from "./private-upload";
import { sorryLimits } from "./schema";
import { createUlid } from "../../../shared/ids";

interface Batch {
  id: string; installation: string; door_key: string; upload_id: string; bundle_hash: string;
  head_id: string; head_hash: string; mapping_hash: string; reviewed_at: string;
  fingerprint: string; original_json: string; operation_id: string | null; reversed: number | null;
}
type Review = Pick<Batch, "id" | "installation" | "door_key" | "upload_id" | "reviewed_at"> & { activeOperator?: string };
// The ordinary doorExport is strict. A whole-source plan can never consume this upload.
const carryUpload = doorExport.pick({ files: true }).extend({
  source: z.literal("sorry"), subscriberMode: z.literal("live"), subscribersOnly: z.literal(true),
  pageId: preferencePageId, publicAccessAcknowledged: z.literal(true),
});
const keyGuard = (key: string) => assertion(sql("(SELECT installation_id FROM ik_door_settings ORDER BY rowid LIMIT 1)=?", key));
const batchGuard = (row: Batch) => exactRows("sorry_preference_batches", Object.keys(row), [row]);
const insert = (table: string, rows: Row[]) => rows.length ? insertJsonRows(table, Object.keys(rows[0]), rows) : [];

// Pending approvals used to bind the operator only inside the fingerprint.
// Keep the reviewer private and keep committed receipts in their original format.
const pendingActive = activeOriginalSchema.extend({ reviewer: z.string().optional() });
function latestReview(row: Batch, operator: string) {
  // Insertion order handles simultaneous previews and clock changes. A later
  // approval or reversal must never make a superseded plan current again.
  // An older Worker left no reviewer on pending rows. A later such row in
  // this same scope cannot be shown to belong to an independent operator.
  return sql(`NOT EXISTS (SELECT 1 FROM sorry_preference_batches b
    WHERE b.installation=? AND b.door_key=? AND b.head_id=? AND b.mapping_hash=? AND b.id GLOB 'active-*'
      AND b.rowid > (SELECT rowid FROM sorry_preference_batches WHERE id=?)
      AND ((b.operation_id IS NULL AND coalesce(json_extract(b.original_json,'$.reviewer')=?,1))
        OR b.operation_id='operator:'||?||':'||b.id))`,
    row.installation, row.door_key, row.head_id, row.mapping_hash, row.id, operator, operator);
}

async function readPreferences(bytes: Uint8Array, active: boolean) {
  const value = parseJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes), { artifact: "Sorry upload" });
  assertNoCredentials(value);
  // A request for the wrong operation cannot withdraw another review's files.
  if (active !== Boolean(value && typeof value === "object" && "subscribersOnly" in value)) return;
  if (!active) return readDoorExport(bytes);
  const input = carryUpload.parse(value);
  // Use private review's conservative eligibility, including mixed parent
  // and child choices. Only the subscriber mapper changes the native state.
  return { input, read: await readSorryResponses(input.files, { ...input, subscriberMode: "inactive" }) };
}

async function prepare(db: D1Database, review: Review, reviewAuthority?: D1Sql, client?: string, reservation?: Reservation) {
  const { door_key: key, upload_id: upload, activeOperator } = review;
  const guards = [keyGuard(key)];
  if (client !== undefined) {
    const custody = sql(`EXISTS(SELECT 1 FROM ik_door_uploads WHERE installation_id=? AND namespace='sorry'
      AND id=? AND name=? AND total_bytes<=?)`, key, upload, privateUploadName(client), 2 * sorryLimits.maxBytes);
    requireEvidence(await createImportDoorRepository(db).allowed(custody));
    guards.push(assertion(custody));
  }
  const bytes = await createImportDoorRepository(db).uploadBytes(key, "sorry", upload);
  requireEvidence(bytes);
  const bundle = sha256(bytes);
  const chunks = (await db.prepare("SELECT * FROM ik_door_chunks WHERE upload_id=? ORDER BY ordinal").bind(upload).all<Row>()).results;
  requireEvidence(chunks.length === Math.ceil(bytes.length / CHUNK_BYTES) && chunks.every((row, i) => {
    const part = bytes.subarray(i * CHUNK_BYTES, (i + 1) * CHUNK_BYTES);
    return row.ordinal === i && row.size === part.length && row.sha256 === sha256(part) &&
      row.base64 === Buffer.from(part).toString("base64");
  }));
  guards.push(...unchanged("ik_door_chunks", "upload_id", [upload], chunks),
    assertion(sql(`EXISTS(SELECT 1 FROM ik_door_uploads u JOIN ik_door_scopes s USING(installation_id,namespace)
      WHERE u.id=? AND u.installation_id=? AND u.namespace='sorry' AND s.destination='lamp'
      AND u.bundle_sha256=? AND u.total_chunks=? AND u.total_bytes=?)`, upload, key, bundle, chunks.length, bytes.length)));

  guards.push(assertion(sql(`NOT EXISTS(SELECT 1 FROM sorry_preference_batches
    WHERE installation=? AND door_key=? AND upload_id=? AND operation_id IS NOT NULL)`,
    review.installation, key, upload)));

  // Only review can withdraw an unsafe or erased upload. Staging and
  // replay checks never change custody.
  async function withdraw() {
    if (reviewAuthority) await transact(db as never, reviewAuthority, [...guards,
    sql("DELETE FROM ik_door_chunks WHERE upload_id=?", upload),
    sql("DELETE FROM ik_door_uploads WHERE id=?", upload)]);
  }
  let source;
  try {
    source = await readPreferences(bytes, Boolean(activeOperator));
    if (source) requireEvidence(source.read.artifacts.every(file => file.original?.status === "available"));
  } catch (error) {
    await withdraw();
    if (reviewAuthority && error instanceof SorryTemplatePageError) throw error;
    throw new Error("UNSAFE_OR_INVALID_UPLOAD");
  }
  requireEvidence(source);
  const { input, read } = source;
  const page = read.data.inactiveSorryPage;
  requireEvidence(input.source === "sorry" && input.subscriberMode === (activeOperator ? "live" : "inactive") && page && input.pageId === page);
  if (reservation) {
    // Count even excluded and duplicate rows before mapping or withdrawing
    // an erased re-upload. Exceeding the reservation never changes custody.
    const records = read.accounting?.filter(item => item.kind === "subscriber").length;
    requireEvidence(records);
    await checkReservation(db, reservation, { source: records, review: true });
  }
  const ids = read.records.filter(r => r.kind === "subscriber").flatMap(r => [
    inactiveSubscriberId(page, r.sourceId), stableId("subscriber:" + r.sourceId, "1970-01-01T00:00:00.000Z", "sorry"),
  ]);
  const erased = sql(`NOT EXISTS(SELECT 1 FROM ik_d1_erased_targets WHERE destination='lamp' AND identity IN (SELECT value FROM json_each(?)))
    AND NOT EXISTS(SELECT 1 FROM subscribers WHERE destination='deleted:'||id AND id IN (SELECT value FROM json_each(?)))`,
    JSON.stringify(ids.map(id => targetIdentity("lamp", "subscriber", id))), JSON.stringify(ids));
  if (!await db.prepare("SELECT 1 WHERE " + erased.sql).bind(...erased.params!).first()) {
    // Like the door's source_erased refusal, withdraw a re-upload whole.
    await withdraw();
    throw new Error("SOURCE_ERASED");
  }
  guards.push(assertion(erased));
  const { head, hash, components } = await reviewedMapping(db, key, read, guards);
  const existing = (await db.prepare("SELECT id,destination,state FROM subscribers ORDER BY id").all<Row>()).results;
  const prior = activeOperator ? await previousPreferences(db, review.installation, key, page, guards) : undefined;
  const work = preferences(read, components, existing, review.reviewed_at, prior);
  requireEvidence(work.summary.source > 0);
  if (activeOperator && existing.filter(row => row.state !== "deactivated").length + work.rows.length > subscriberLimits.total)
    throw new Error("SUBSCRIBER_LIMIT");
  // Local admissions and opt-outs cannot change between deciding and writing.
  guards.push(...exactRows("subscribers", ["id", "destination", "state"], existing, sql("1")));
  const binding = {
    id: review.id, installation: review.installation, door_key: key, reviewed_at: review.reviewed_at,
    upload_id: upload, bundle_hash: bundle, head_id: head.id, head_hash: head.snapshot_hash, mapping_hash: hash,
    original_json: canonicalJson(work.summary)
  };
  const earlier = prior && await reviewEarlierMembers(db, read, components, prior, guards);
  const approval = activeOperator ? ["sorry-live-v1", activeOperator, existing, ...(earlier ? [earlier.snapshot] : [])] : "sorry-inactive-v1";
  const fingerprint = digest([approval, binding, page, work.rows, work.links]);
  return { guards, work, earlier: earlier?.report, batch: { ...binding, fingerprint } };
}

export function preferenceRepository(db: D1Database, installation: string, activeOperator?: string) {
  function retained(row: Batch): z.infer<typeof originalSchema> & { active?: number } {
    const saved = JSON.parse(row.original_json);
    if (!activeOperator) return originalSchema.parse(saved);
    if (row.operation_id) return activeOriginalSchema.parse(saved);
    const { reviewer, ...original } = pendingActive.parse(saved);
    requireEvidence(reviewer === undefined || reviewer === activeOperator);
    return original;
  }
  const size = (row: Batch) => {
    const original = retained(row);
    return original.active ?? original.inactive;
  };
  const receipt = (row: Batch) => ({ batch_id: row.id, reviewed_fingerprint: row.fingerprint, staged: size(row) });
  async function batch(id: string) {
    const row = await db.prepare(`SELECT * FROM sorry_preference_batches WHERE id=? AND installation=?
      AND door_key=(SELECT installation_id FROM ik_door_settings ORDER BY rowid LIMIT 1)`).bind(id, installation).first<Batch>();
    requireEvidence(row);
    retained(row); // An inactive stage, read or undo cannot operate on an active carry, or vice versa.
    return row;
  }
  async function reviewed(input: StageInput) {
    const row = await batch(input.batch_id);
    requireEvidence(row.fingerprint === input.reviewed_fingerprint);
    return row;
  }
  async function withinLimits(row: Batch, limits: Reservation) {
    // Native batches predate the delegated door. A delegated batch is the
    // review operation itself, whose original client owns the handoff.
    const audit = await db.prepare("SELECT json_extract(row,'$.client_id') AS client FROM agent_door_audit WHERE id=?")
      .bind(row.id).first<{ client: string | null }>();
    requireEvidence(!audit || audit.client === limits.client);
    const original = retained(row);
    await checkReservation(db, limits, original);
    return audit?.client;
  }
  return {
    async review(key: string, upload: string, authority: D1Sql, delegation?: Reservation) {
      requireEvidence(installation && !(activeOperator && delegation));
      const { guards, batch, work, earlier } = await prepare(db, {
        id: activeOperator ? `active-${crypto.randomUUID()}` : delegation?.context.operationId ?? crypto.randomUUID(),
        installation, door_key: key, upload_id: upload,
        reviewed_at: new Date().toISOString(), activeOperator
      }, authority, delegation?.client, delegation);
      if (activeOperator) {
        // Re-uploading the same export after approval finds its receipt, even
        // if a subscriber has since changed their preferences or left.
        const prior = await db.prepare(`SELECT * FROM sorry_preference_batches
          WHERE installation=? AND door_key=? AND head_id=? AND mapping_hash=? AND bundle_hash=?
            AND operation_id='operator:'||?||':'||id AND reversed IS NULL`)
          .bind(installation, key, batch.head_id, batch.mapping_hash, batch.bundle_hash, activeOperator).first<Batch>();
        if (prior) {
          requireEvidence(await createImportDoorRepository(db).allowed(authority));
          return { batch_id: prior.id, reviewed_fingerprint: prior.fingerprint, original: retained(prior), state: "already imported", earlier };
        }
        batch.original_json = canonicalJson({ ...work.summary, reviewer: activeOperator });
      }
      await transact(db as never, authority, [...guards, ...insert("sorry_preference_batches", [batch])]);
      return { batch_id: batch.id, reviewed_fingerprint: batch.fingerprint, original: work.summary, ...(earlier && { earlier }) };
    },
    async sameReviewConsent(agent: string, key: string | null, consent: string) {
      return !await db.prepare(`SELECT 1 FROM agent_door_calls c LEFT JOIN agent_door_audit a ON a.id=c.decision_id
        WHERE c.agent=? AND c.key=? AND json_extract(a.row,'$.consent') IS NOT ?`).bind(agent, key, consent).first();
    },
    // The door creates an operation UUID before approval. Use it as the
    // review's primary key so a lost acknowledgement cannot mint a new review
    // or renew the staging window. A consumed or withdrawn input stays closed.
    async pendingReview(upload: string, limits: Reservation & { consent: string }) {
      const { context, consent, client, records } = limits;
      const row = await db.prepare(`SELECT b.* FROM sorry_preference_batches b JOIN agent_door_audit a ON a.id=b.id
        WHERE b.id=? AND b.installation=? AND b.upload_id=? AND b.operation_id IS NULL
          AND json_extract(a.row,'$.sponsor.id')=? AND json_extract(a.row,'$.consent')=? AND json_extract(a.row,'$.client_id')=?
          AND json_extract(a.row,'$.revision')=(SELECT json_extract(envelope,'$.revision') FROM agent_door_state WHERE id=1)
          AND EXISTS(SELECT 1 FROM json_each(a.row,'$.classes')
            WHERE json_extract(value,'$.class')='sensitive' AND json_extract(value,'$.facts.measure')=?)
          AND b.door_key=(SELECT installation_id FROM ik_door_settings ORDER BY rowid LIMIT 1)
          AND unixepoch()-unixepoch(b.reviewed_at) BETWEEN 0 AND 1800`)
        .bind(context.operationId, installation, upload, context.person.id, consent, client, records).first<Batch>();
      if (!row) return null;
      const { batch, work } = await prepare(db, row, undefined, client);
      requireEvidence(work.summary.source <= records && batch.fingerprint === row.fingerprint && batch.original_json === row.original_json);
      return { batch_id: row.id, reviewed_fingerprint: row.fingerprint, original: work.summary };
    },
    async committed(input: StageInput, operation: string) {
      const row = await reviewed(input);
      return row.operation_id === operation ? receipt(row) : null;
    },
    async stage(input: StageInput, operation: string, authority: D1Sql, limits?: Reservation & { staged: number }) {
      const row = await reviewed(input);
      requireEvidence(activeOperator ? !limits : limits);
      if (activeOperator && row.operation_id === operation && row.reversed === null) return receipt(row);
      requireEvidence(!row.operation_id);
      const latest = activeOperator && latestReview(row, activeOperator);
      if (latest && !await createImportDoorRepository(db).allowed(latest)) throw new Error("SUPERSEDED_REVIEW");
      const client = limits && await withinLimits(row, limits);
      const { batch, work, guards } = await prepare(db, { ...row, activeOperator }, undefined, client ?? undefined);
      if (latest) guards.push(assertion(latest));
      const stored = activeOperator ? { ...row, original_json: canonicalJson(retained(row)) } : row;
      requireEvidence(Object.entries(batch).every(([key, value]) => stored[key as keyof Batch] === value));
      const ids = [...work.hashes.keys()];
      const members = [...work.hashes].map(([subscriber_id, value_hash]) => ({ subscriber_id, batch_id: row.id, value_hash }));
      const now = new Date().toISOString();
      // One transaction, including the durable operation witness. No import
      // job, public targets, snapshot request or scheduled continuation.
      await transact(db as never, authority, [
        ...batchGuard(row), ...guards,
        assertion(sql("unixepoch('now')-unixepoch(?) BETWEEN 0 AND 1800", row.reviewed_at)),
        ...insert("subscribers", work.rows), ...insert("subscriber_components", work.links),
        ...insert("sorry_preference_members", members),
        ...unchanged("subscribers", "id", ids, work.rows.map(item => ({ ...sealedDefaults.subscribers, ...item }))),
        ...unchanged("subscriber_components", "subscriber_id", ids, work.links),
        ...unchanged("sorry_preference_members", "batch_id", [row.id], members),
        sql("UPDATE sorry_preference_batches SET operation_id=?,original_json=? WHERE id=? AND operation_id IS NULL", operation, batch.original_json, row.id),
        assertion(sql("changes()=1")),
        ...(activeOperator ? [sql(`INSERT INTO audit_entries(id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at)
          VALUES(?,'import',?,'import-approved',?,?,?,?)`, createUlid(), row.id, activeOperator,
          JSON.stringify({ recordName: "Sorry active subscribers only", approvedAt: now, fingerprint: row.fingerprint, active: ids.length }), now, now)] : []),
      ]);
      return receipt(row);
    },
    async read(id: string, authority: D1Sql, limits?: Reservation) {
      const row = await batch(id);
      requireEvidence(row.operation_id && (activeOperator || limits));
      if (limits) await withinLimits(row, limits);
      const bytes = await createImportDoorRepository(db).uploadBytes(row.door_key, "sorry", row.upload_id);
      const held = bytes && sha256(bytes) === row.bundle_hash && await planBody(db, row.head_id, row.head_hash);
      let verified = false;
      if (held) {
        try {
          const current = await currentMapping(db, row.door_key);
          verified = current.head.id === row.head_id && current.hash === row.mapping_hash;
        } catch (error) {
          if (!(error instanceof Error && error.message === "PREFERENCE_EVIDENCE_CHANGED")) throw error;
        }
      }
      const { ids, matching } = await unchangedMembers(db, id);
      const original = retained(row), reversed = row.reversed ?? 0;
      requireEvidence(await createImportDoorRepository(db).allowed(authority));
      return {
        batch_id: id, reviewed_fingerprint: row.fingerprint, original, evidence: held ? "retained" : "expired",
        mapping: !held ? "unavailable" : verified ? "verified" : "changed",
        ...(activeOperator ? { active: verified ? matching : 0 } : { inactive: verified ? ids.length : 0 }),
        reversible: row.reversed === null ? ids.length : 0, reversed, undo_complete: row.reversed !== null,
        changed_or_missing: size(row) - (activeOperator ? matching : ids.length) - reversed
      };
    },
    async undo(input: StageInput, operator: string, authority: D1Sql) {
      const row = await reviewed(input);
      requireEvidence(row.operation_id);
      if (row.reversed !== null) return { reversed: row.reversed, retained: size(row) - row.reversed };
      const { ids, guards } = await unchangedMembers(db, row.id);
      const now = new Date().toISOString();
      await transact(db as never, authority, [
        keyGuard(row.door_key), ...batchGuard(row), ...guards,
        sql("DELETE FROM subscribers WHERE id IN (SELECT value FROM json_each(?))", JSON.stringify(ids)),
        assertion(sql("changes()=?", ids.length)),
        sql("UPDATE sorry_preference_batches SET reversed=? WHERE id=?", ids.length, row.id),
        sql(`INSERT INTO audit_entries(id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at)
            VALUES(?,'import',?,?,?,?,?,?)`,
          createUlid(), row.id, activeOperator ? "active-preferences-reversed" : "inactive-preferences-reversed", operator, JSON.stringify({ reversed: ids.length }), now, now),
      ]);
      return { reversed: ids.length, retained: size(row) - ids.length };
    },
  };
}
