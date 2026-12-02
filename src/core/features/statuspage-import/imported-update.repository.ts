import { readPublicPlans } from "./public-plan-reader";
import { canonicalJson, sha256 } from "../../../../modules/import-kit/src/d1/index";
import type { Json } from "../../../../modules/import-kit/src/types";
import { moveInPlan } from "./door-plan";
import { stableId, type NativeValue, type Row } from "./rows";

export interface StatuspageUpdateFields {
  incidentCreatedAt?: string;
  status: string;
  /** The native text projection uses the incident title for empty messages. */
  blankBody?: string | null;
  createdAt: string;
  updatedAt: string | null;
  displayAt: string | null;
}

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
function retainedBodies(namespace: string, sourceId: string, raw: Record<string, unknown>): Array<{ id: string; body: string; sourceStatuspage?: StatuspageUpdateFields }> {
  const updates = namespace === "statuspage" ? raw.incident_updates : namespace === "sorry" ? raw.updates : undefined;
  if (!Array.isArray(updates)) return [];
  return updates.flatMap((update: Record<string, unknown>) => {
    if (!update || typeof update !== "object" || Array.isArray(update)) return [];
    const content = namespace === "statuspage" ? update.body : update.content;
    const instant = namespace === "statuspage" ? update.display_at ?? update.created_at : update.created_at;
    if ((typeof content !== "string" && content !== null) || typeof instant !== "string" || !Number.isFinite(Date.parse(instant))) return [];
    const sourceUpdateId = namespace === "statuspage" ? update.id : `${sourceId}:${update.id ?? `at-${sha256(canonicalJson({ created_at: update.created_at, state: update.state ?? null, content: update.content } as Json))}`}`;
    if (typeof sourceUpdateId !== "string") return [];
    const fallback = namespace === "statuspage" ? raw.name : raw.subject;
    const body = typeof content === "string" && content.trim() ? (namespace === "statuspage" ? content : content.trim()) : typeof fallback === "string" ? fallback : "";
    const created = update.created_at, updated = update.updated_at ?? created;
    const incidentCreatedAt = typeof raw.created_at === "string" && Number.isFinite(Date.parse(raw.created_at)) ? new Date(raw.created_at).toISOString() : undefined;
    const sourceStatuspage = namespace === "statuspage" && typeof update.status === "string" && typeof created === "string" && typeof updated === "string"
      && Number.isFinite(Date.parse(created)) && Number.isFinite(Date.parse(updated))
      ? {
          incidentCreatedAt, status: update.status,
          ...(content === null || !content.trim() ? { blankBody: content } : {}),
          createdAt: new Date(created).toISOString(),
          updatedAt: update.updated_at === null ? null : new Date(updated).toISOString(),
          displayAt: typeof update.display_at === "string" ? new Date(instant).toISOString() : null,
        } : undefined;
    return [{ id: stableId(`incident-update:${sourceUpdateId}`, instant, namespace), body: body.toWellFormed(), sourceStatuspage }];
  });
}

/** Public wording follows the native row's current revision. A reworded
 * message can exceed the native column's limit, just as an imported one can. */
export async function projectIncidentUpdateWording<T extends UpdateWording>(db: D1Database, updates: T[], readPlans = readPublicPlans): Promise<(T & { sourceStatuspage?: StatuspageUpdateFields })[]> {
  if (!updates.length) return updates;
  const editRows = (await db.prepare(`SELECT a.entity_id, json_extract(a.payload_json, '$.fullCustomerImpact') AS full
    FROM json_each(?) revision
    JOIN audit_entries a ON a.entity_type = 'incident-update' AND a.entity_id = json_extract(revision.value, '$[0]')
      AND a.action = 'reworded' AND json_extract(a.payload_json, '$.revision') = json_extract(revision.value, '$[1]')`)
    .bind(JSON.stringify(updates.map(update => [update.id, update.updatedAt])))
    .all<{ entity_id: string; full: string | null }>()).results;
  const edits = new Map(editRows.map(row => [row.entity_id, row.full]));
  const current = updates.map(update => {
    const full = edits.get(update.id);
    return full == null ? update : { ...update, customerImpact: full };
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
  const plans = new Map([...(await readPlans(db, jobs))].map(([id, plan]) => [id, moveInPlan(plan)]));
  const bodies = new Map<string, { body: string; sourceStatuspage?: StatuspageUpdateFields; expected: Row; incidentId: string }>();
  for (const row of applied) {
    const entry = plans.get(row.job_id)?.entries[row.ordinal];
    if (!entry || entry.erased) continue;
    const raw = (entry.source.payload as { raw?: Record<string, unknown> }).raw;
    if (!raw) continue;
    const retained = retainedBodies(entry.source.namespace, entry.source.sourceId, raw);
    const effect = entry.effects.find(effect => effect.targetKind === "incident" && effect.targetId === row.target_id);
    const native = (effect?.value as unknown as NativeValue | undefined)?.tables.incident_updates ?? [];
    for (const source of retained) {
      const expected = native.find(update => update.id === source.id);
      if (expected && expected.is_retroactive === 1) bodies.set(source.id, { body: source.body, sourceStatuspage: source.sourceStatuspage, expected, incidentId: row.target_id });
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
      ? { ...update, customerImpact: source.body, details: "", ...(source.sourceStatuspage ? { sourceStatuspage: source.sourceStatuspage } : {}) } : update;
  });
}
