import { readPublicPlans } from "./public-plan-reader.ts";
import { canonicalJson, sha256 } from "../../../../modules/import-kit/src/provenance/identity.ts";
import type { Json } from "../../../../modules/import-kit/src/types";
import { stableId } from "./stable-id.ts";
import type { NativeValue, Row } from "./rows";

interface UpdateWording {
  id: string;
  incidentId: string;
  customerImpact: string;
  affectedAudience: string;
  whatStillWorks: string;
  details: string;
  publishedAt: string;
  updatedAt: string;
  nextUpdateAt: string | null;
  lifecycle: string;
  authorOperatorId: string;
  correctsUpdateId: string | null;
  isRetroactive: boolean;
}

/** These are the source formats already retained by both import doors. Using
 * their source update identities also supports journals made before this fix. */
function retainedBodies(namespace: string, sourceId: string, raw: Record<string, unknown>): Array<{ id: string; body: string }> {
  const updates = namespace === "statuspage" ? raw.incident_updates : namespace === "sorry" || namespace === "instatus" ? raw.updates : undefined;
  if (!Array.isArray(updates)) return [];
  return updates.flatMap((update: Record<string, unknown>) => {
    if (!update || typeof update !== "object" || Array.isArray(update)) return [];
    const content = namespace === "statuspage" ? update.body : namespace === "instatus" ? update.message : update.content;
    const instant = namespace === "statuspage" ? update.display_at ?? update.created_at : namespace === "instatus" ? update.started : update.created_at;
    if ((typeof content !== "string" && content !== null) || typeof instant !== "string" || !Number.isFinite(Date.parse(instant))) return [];
    const sourceUpdateId = namespace === "statuspage" ? update.id : `${sourceId}:${update.id ?? `at-${sha256(canonicalJson({ created_at: update.created_at, state: update.state ?? null, content: update.content } as Json))}`}`;
    if (typeof sourceUpdateId !== "string") return [];
    const fallback = namespace === "sorry" ? raw.subject : raw.name;
    const body = namespace === "instatus" && typeof content === "string" ? content
      : (typeof content === "string" ? content.trim() : "") || (typeof fallback === "string" ? fallback : "");
    return [{ id: stableId(`incident-update:${sourceUpdateId}`, instant, namespace), body: body.toWellFormed() }];
  });
}

// A historical installation/restore may still be reading its original schema.
async function hasPortableWording(db: D1Database) {
  return Boolean(await db.prepare("SELECT 1 FROM pragma_table_info('incident_updates') WHERE name='imported_message'").first());
}

/** Public wording follows the native row's current revision. A reworded
 * message can exceed the native column's limit, just as an imported one can. */
export async function projectIncidentUpdateWording<T extends UpdateWording>(db: D1Database, updates: T[], readPlans = readPublicPlans): Promise<T[]> {
  if (!updates.length) return updates;
  const editRows = (await db.prepare(`SELECT a.entity_id, json_extract(a.payload_json, '$.fullCustomerImpact') AS full
    FROM json_each(?) revision
    JOIN audit_entries a ON a.entity_type = 'incident-update' AND a.entity_id = json_extract(revision.value, '$[0]')
      AND a.action = 'reworded' AND json_extract(a.payload_json, '$.revision') = json_extract(revision.value, '$[1]')`)
    .bind(JSON.stringify(updates.map(update => [update.id, update.updatedAt])))
    .all<{ entity_id: string; full: string | null }>()).results;
  const edits = new Map(editRows.map(row => [row.entity_id, row.full]));
  const originals = updates.filter(update => update.isRetroactive && !edits.has(update.id));
  const native = new Set<string>();
  if (originals.length && await hasPortableWording(db)) {
    // Source journals stay on the original installation. Read the portable
    // wording for the exact native revision, alongside ordinary reword edits.
    const portable = await db.prepare(`SELECT u.id, u.imported_message FROM json_each(?) revision
      JOIN incident_updates u ON u.id=json_extract(revision.value, '$[0]') AND u.updated_at=json_extract(revision.value, '$[1]')
      WHERE u.imported_message IS NOT NULL AND u.created_at=u.updated_at`)
      .bind(JSON.stringify(originals.map(update => [update.id, update.updatedAt])))
      .all<{ id: string; imported_message: string }>();
    for (const row of portable.results) { edits.set(row.id, row.imported_message); native.add(row.id); }
  }
  const current = updates.map(update => {
    const full = edits.get(update.id);
    return full == null ? update : { ...update, customerImpact: full, ...(native.has(update.id) ? { details: "" } : {}) };
  });
  // Import journals supply full bodies only for updates the owner has not
  // edited. A reword to the original bounded value still supersedes the journal.
  const ids = [...new Set(current.filter(update => update.isRetroactive && !edits.has(update.id)).map(update => update.incidentId))];
  if (!ids.length) return current;
  const applied = (await db.prepare(`SELECT p.job_id,p.ordinal,p.target_id
    FROM ik_provenance p
    JOIN statuspage_import_targets t ON t.kind=p.target_kind AND t.id=p.target_id
    WHERE p.reversed=0 AND p.destination='lamp' AND p.target_kind='incident'
    AND p.target_id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids)).all<{ job_id: string; ordinal: number; target_id: string }>()).results;
  if (!applied.length) return current;
  // Load each journal once: many incidents can belong to one chunked plan.
  const jobs = (await db.prepare("SELECT id,plan_json FROM ik_jobs WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify([...new Set(applied.map(row => row.job_id))])).all<{ id: string; plan_json: string }>()).results;
  const plans = await readPlans(db, jobs);
  const namespaces = new Map([...plans].map(([id, plan]) => {
    const metadata = plan.entries.find(item => item.source.kind === "metadata")?.source.payload as { raw?: { importSource?: string } } | undefined;
    return [id, metadata?.raw?.importSource];
  }));
  const bodies = new Map<string, { body: string; expected: Row; incidentId: string }>();
  for (const row of applied) {
    const entry = plans.get(row.job_id)?.entries[row.ordinal];
    if (!entry || entry.erased) continue;
    const raw = (entry.source.payload as { raw?: Record<string, unknown> }).raw;
    if (!raw) continue;
    const retained = retainedBodies(namespaces.get(row.job_id) ?? entry.source.namespace, entry.source.sourceId, raw);
    const effect = entry.effects.find(effect => effect.targetKind === "incident" && effect.targetId === row.target_id);
    const native = (effect?.value as unknown as NativeValue | undefined)?.tables.incident_updates ?? [];
    for (const source of retained) {
      const expected = native.find(update => update.id === source.id);
      if (expected && expected.is_retroactive === 1) bodies.set(source.id, { body: source.body, expected, incidentId: row.target_id });
    }
  }
  return current.map(update => {
    if (edits.has(update.id)) return update;
    const source = bodies.get(update.id);
    const unchanged = source && ([
      ["customerImpact", "customer_impact"], ["affectedAudience", "affected_audience"], ["whatStillWorks", "what_still_works"], ["details", "details"],
      ["publishedAt", "published_at"], ["nextUpdateAt", "next_update_at"], ["lifecycle", "lifecycle"], ["authorOperatorId", "author_operator_id"], ["correctsUpdateId", "corrects_update_id"],
    ] as const).every(([field, column]) => update[field] === source.expected[column]);
    return source && unchanged && update.isRetroactive && update.incidentId === source.incidentId
      ? { ...update, customerImpact: source.body, details: "" } : update;
  });
}

/** Older Instatus imports kept full public messages only in private journals.
 * Freeze their current published strings for the native transfer's row policy.
 * The source rows and their sealed import revisions stay untouched. */
export async function legacyInstatusArchiveWording(db: D1Database) {
  const wording = new Map<string, { revision: string; body: string }>();
  if (!await hasPortableWording(db)) return wording;
  let after = "";
  for (;;) {
    const { results } = await db.prepare(`SELECT u.id, u.incident_id AS incidentId, u.customer_impact AS customerImpact,
      u.affected_audience AS affectedAudience, u.what_still_works AS whatStillWorks, u.details, u.published_at AS publishedAt,
      u.updated_at AS updatedAt, u.next_update_at AS nextUpdateAt, u.lifecycle, u.author_operator_id AS authorOperatorId,
      u.corrects_update_id AS correctsUpdateId, u.is_retroactive AS isRetroactive
      FROM incident_updates u WHERE u.id>? AND u.is_retroactive=1 AND u.imported_message IS NULL AND u.updated_at=u.created_at
      AND EXISTS (SELECT 1 FROM ik_provenance p JOIN ik_jobs j ON j.id=p.job_id LEFT JOIN ik_door_plans door ON door.job_id=j.id
        WHERE p.destination='lamp' AND p.target_kind='incident' AND p.target_id=u.incident_id AND p.reversed=0
        AND COALESCE(door.namespace,j.namespace)='instatus') ORDER BY u.id LIMIT 64`)
      .bind(after).all<UpdateWording>();
    if (!results.length) return wording;
    const projected = await projectIncidentUpdateWording(db, results);
    for (const [index, update] of projected.entries()) {
      if (update.customerImpact !== results[index].customerImpact || update.details !== results[index].details) {
        wording.set(update.id, { revision: update.updatedAt, body: update.customerImpact });
      }
    }
    after = results[results.length - 1].id;
  }
}
