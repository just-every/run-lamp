import { readPublicPlans } from "./public-plan-reader";
import { projectLateResolutions } from "../incidents/late-resolution.repository";
import type { PublishedIncidentComponentChange } from "../../shared/incident-component-changes";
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

/** Published presentation only. Private attachments, subscriber records, and
 * provider metadata remain in the custody-controlled source. */
export interface NativeStatuspageUpdate extends StatuspageUpdateFields {
  fullBody?: string;
  affectedAudience: string;
  audienceComponentIds: string[];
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
  createdAt?: string;
  componentChanges?: PublishedIncidentComponentChange[];
  componentSnapshot?: PublishedIncidentComponentChange[];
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
 * message can exceed the native column's limit, just as an imported one can.
 * A resolution entered late also names the state other problems left. */
export async function projectIncidentUpdateWording<T extends UpdateWording>(db: D1Database, updates: T[], readPlans = readPublicPlans): Promise<(T & { sourceStatuspage?: StatuspageUpdateFields; importedAudienceComponentIds?: string[] | null })[]> {
  if (!updates.length) return updates;
  updates = await projectLateResolutions(db, updates);
  const { results } = await db.prepare(`SELECT u.id,u.statuspage_update_json AS presentation,
      a.id AS edit,json_extract(a.payload_json, '$.fullCustomerImpact') AS full
    FROM json_each(?) revision JOIN incident_updates u ON u.id=json_extract(revision.value,'$[0]')
    LEFT JOIN audit_entries a ON a.entity_type='incident-update' AND a.entity_id=u.id
      AND a.action='reworded' AND json_extract(a.payload_json,'$.revision')=json_extract(revision.value,'$[1]')`)
    .bind(JSON.stringify(updates.map(update => [update.id, update.updatedAt])))
    .all<{ id: string; presentation: string | null; edit: string | null; full: string | null }>();
  const edits = new Map(results.filter(row => row.edit).map(row => [row.id, row.full]));
  const native = new Map(results.flatMap(row => row.presentation ? [[row.id, JSON.parse(row.presentation) as NativeStatuspageUpdate] as const] : []));
  let current: Array<T & { sourceStatuspage?: StatuspageUpdateFields; importedAudienceComponentIds?: string[] | null }> = updates.map(update => {
    const full = edits.get(update.id);
    const wording = full == null ? update : { ...update, customerImpact: full };
    const presentation = native.get(update.id);
    if (!presentation) return wording;
    const { fullBody, affectedAudience, audienceComponentIds, ...sourceStatuspage } = presentation;
    const projected = affectedAudience === wording.affectedAudience ? { ...wording, importedAudienceComponentIds: audienceComponentIds } : wording;
    if (edits.has(update.id) || update.updatedAt !== (sourceStatuspage.updatedAt ?? sourceStatuspage.createdAt)) return projected;
    return { ...projected, customerImpact: fullBody ?? update.customerImpact, sourceStatuspage };
  });
  // Source audience labels can survive a wording edit. Recover their component
  // scope independently of the body, which follows the owner’s current revision.
  const ids = [...new Set(current.filter(update => update.isRetroactive && !native.has(update.id)).map(update => update.incidentId))];
  if (!ids.length) return current;
  const targets = (await db.prepare(`SELECT t.id AS target_id,p.job_id,p.ordinal
    FROM statuspage_import_targets t
    LEFT JOIN ik_provenance p ON p.target_kind=t.kind AND p.target_id=t.id AND p.reversed=0 AND p.destination='lamp'
    WHERE t.kind='incident' AND t.id IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(ids))
    .all<{ job_id: string | null; ordinal: number | null; target_id: string }>()).results;
  const applied = targets.filter((row): row is { job_id: string; ordinal: number; target_id: string } => row.job_id !== null && row.ordinal !== null);
  // Native archives retain imported incidents, their wording and edit audit,
  // but omit private import plans. A generated list no longer has proof of its
  // historical scope. Preserve independently authored and reworded audiences.
  const restored = new Set(targets.filter(row => row.job_id === null).map(row => row.target_id));
  const candidates = current.filter(update => !native.has(update.id) && restored.has(update.incidentId) && update.isRetroactive && update.affectedAudience.startsWith("Customers using "));
  if (candidates.length) {
    const { results } = await db.prepare(`SELECT u.id FROM json_each(?) candidate JOIN incident_updates u ON u.id=candidate.value
      WHERE NOT EXISTS (SELECT 1 FROM audit_entries a WHERE a.entity_type='incident-update' AND a.entity_id=u.id AND a.action='published')
      AND u.affected_audience=COALESCE((SELECT json_extract(a.payload_json,'$.previous.affectedAudience') FROM audit_entries a
        WHERE a.entity_type='incident-update' AND a.entity_id=u.id AND a.action='reworded'
        ORDER BY a.created_at,a.id LIMIT 1),u.affected_audience)`)
      .bind(JSON.stringify(candidates.map(update => update.id))).all<{ id: string }>();
    const generated = new Set(results.map(row => row.id));
    current = current.map(update => generated.has(update.id) ? { ...update, importedAudienceComponentIds: null } : update);
  }
  if (!applied.length) return current;
  // Load each journal once: many incidents can belong to one chunked plan.
  const jobs = (await db.prepare("SELECT id,plan_json FROM ik_jobs WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify([...new Set(applied.map(row => row.job_id))])).all<{ id: string; plan_json: string }>()).results;
  const plans = new Map([...(await readPlans(db, jobs))].map(([id, plan]) => [id, moveInPlan(plan)]));
  const bodies = new Map<string, { body: string; sourceStatuspage?: StatuspageUpdateFields; expected: Row; incidentId: string; componentIds: string[] }>();
  for (const row of applied) {
    const entry = plans.get(row.job_id)?.entries[row.ordinal];
    if (!entry || entry.erased) continue;
    const raw = (entry.source.payload as { raw?: Record<string, unknown> }).raw;
    if (!raw) continue;
    const retained = retainedBodies(entry.source.namespace, entry.source.sourceId, raw);
    const effect = entry.effects.find(effect => effect.targetKind === "incident" && effect.targetId === row.target_id);
    const tables = (effect?.value as unknown as NativeValue | undefined)?.tables;
    const native = tables?.incident_updates ?? [];
    const componentIds = (tables?.incident_components ?? []).flatMap(row => typeof row.component_id === "string" ? [row.component_id] : []);
    for (const source of retained) {
      const expected = native.find(update => update.id === source.id);
      if (expected && expected.is_retroactive === 1) bodies.set(source.id, { body: source.body, sourceStatuspage: source.sourceStatuspage, expected, incidentId: row.target_id, componentIds });
    }
  }
  return current.map(update => {
    if (native.has(update.id)) return update;
    const source = bodies.get(update.id);
    const projected = source?.sourceStatuspage && source.incidentId === update.incidentId && source.expected.affected_audience === update.affectedAudience
      ? { ...update, importedAudienceComponentIds: source.componentIds } : update;
    if (edits.has(update.id)) return projected;
    const unchanged = source && ([
      ["customerImpact", "customer_impact"], ["affectedAudience", "affected_audience"], ["whatStillWorks", "what_still_works"], ["details", "details"],
      ["publishedAt", "published_at"], ["nextUpdateAt", "next_update_at"], ["lifecycle", "lifecycle"], ["authorOperatorId", "author_operator_id"], ["correctsUpdateId", "corrects_update_id"],
    ] as const).every(([field, column]) => update[field] === source.expected[column]);
    return source && unchanged && update.isRetroactive && update.incidentId === source.incidentId
      ? { ...projected, customerImpact: source.body, details: "", ...(source.sourceStatuspage ? { sourceStatuspage: source.sourceStatuspage } : {}) } : projected;
  });
}
