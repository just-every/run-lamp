import { sorryIntake } from "./sorry/intake.ts";
import type { Row } from "./rows";
import { stoppedSql } from "./stopped-subscribers.ts";
import { loadPlans } from "../../../../modules/import-kit/src/d1/plans.ts";
import type { ImportPlan } from "../../../../modules/import-kit/src/types";

import { sourceIdentity } from "../../../../modules/import-kit/src/provenance/identity.ts";

/** A source record Lamp already holds from a door import of the same source,
 * with the state of the import that wrote it. */
export interface OwnedRecord { kind: string; sourceId: string; state: string }

/** The record of provenance row `p` was deleted in Lamp: no longer there, or an incident of which
 * only the deletion's own trace remains. A deleted subscriber leaves import custody instead. */
const deletedHere = `CASE p.target_kind
    WHEN 'group' THEN NOT EXISTS(SELECT 1 FROM component_groups g WHERE g.id=p.target_id)
    WHEN 'component' THEN NOT EXISTS(SELECT 1 FROM components c WHERE c.id=p.target_id)
    WHEN 'incident' THEN NOT EXISTS(SELECT 1 FROM incidents i WHERE i.id=p.target_id AND i.deleted_at IS NULL)
    ELSE 0 END`;
/** Sorry's preference and archive paths name records by their first identity, so its copies keep it. */
const comesAnew = `coalesce(d.namespace,j.namespace)<>'sorry' AND j.state IN ('undone','rolled_back') AND ${deletedHere}`;

/** Somebody an undo kept because they stopped news. A later copy leaves them stopped, so it need not leave them out. */
const keptStopped = `coalesce(d.namespace,j.namespace)<>'sorry' AND j.state IN ('undone','rolled_back') AND p.target_kind='subscriber'
    AND EXISTS(SELECT 1 FROM subscribers s WHERE s.id=p.target_id AND ${stoppedSql("s")})`;

/** How often a source record was kept by an undo and then deleted in Lamp, by `kind:sourceId`.
 * A later copy brings such a record as a new one, beside what the deletion left. */
export async function deletedAfterUndo(db: D1Database, destination: string, namespace: string): Promise<Map<string, number>> {
  const { results } = await db.prepare(`SELECT json_extract(p.record_json,'$.sourceKind')||':'||json_extract(p.record_json,'$.sourceId') AS record, count(DISTINCT p.target_id) AS times
    FROM ik_provenance p JOIN ik_jobs j ON j.id=p.job_id LEFT JOIN ik_door_plans d ON d.job_id=p.job_id
    WHERE p.destination=? AND coalesce(d.namespace,j.namespace)=? AND p.reversed=0 AND ${comesAnew} GROUP BY record ORDER BY record`)
    .bind(destination, namespace).all<{ record: string; times: number }>();
  return new Map(results.map(row => [row.record, row.times]));
}

/** The records an owner upload names that an earlier door import of the same
 * source holds outside the namespace's catch-up baseline.
 *
 * A later upload of a source with an applied import is that import's catch-up:
 * the door compares it, by kind and source id, with the applied snapshot (the
 * namespace's head and every snapshot it builds on), keeps unchanged records,
 * replaces changed ones in place or lists them as conflicts, and never imports
 * a record it holds a second time. Only provenance outside that lineage has no
 * baseline to compare with: records an undo (or rollback) kept because they were
 * changed in Lamp, and an applied import whose snapshot an erasure withdrew. Those
 * records must not be imported again as new ones. A record the undo kept and the
 * owner has deleted since is not held any more. */
export async function ownedWithoutBaseline(db: D1Database, destination: string, namespace: string, identities: Array<[string, string]>): Promise<OwnedRecord[]> {
  if (!identities.length) return [];
  // Compare the sets once instead of rescanning the upload for every retained
  // record in a large subscriber import.
  const { results } = await db.prepare(`WITH RECURSIVE baseline(id) AS (
      SELECT plan FROM (SELECT head_id AS plan FROM ik_door_namespaces WHERE namespace=? UNION ALL SELECT pending_id FROM ik_door_namespaces WHERE namespace=?)
        WHERE plan IS NOT NULL AND EXISTS(SELECT 1 FROM ik_door_plan_chunks c WHERE c.plan_id=plan)
      UNION SELECT p.previous_id FROM ik_door_plans p JOIN baseline b ON p.id=b.id WHERE p.previous_id IS NOT NULL)
    SELECT DISTINCT json_extract(p.record_json,'$.sourceKind') AS kind, json_extract(p.record_json,'$.sourceId') AS sourceId, j.state
    FROM ik_provenance p JOIN ik_door_plans d ON d.job_id=p.job_id JOIN ik_jobs j ON j.id=p.job_id
    WHERE p.destination=? AND d.namespace=? AND p.reversed=0
      AND (j.state IN ('undone','rolled_back') OR d.id NOT IN (SELECT id FROM baseline)) AND NOT (${comesAnew}) AND NOT (${keptStopped})
      AND (json_extract(p.record_json,'$.sourceKind'),json_extract(p.record_json,'$.sourceId')) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))`)
    .bind(namespace, namespace, destination, namespace, JSON.stringify(identities)).all<OwnedRecord>();
  return results;
}

export interface OwnedPageSubscriber {
  sourceId: string; id: string; channel: string; destination: string; contact_email: string | null;
  created_at: string; sms_kind: number; webhook_format: string; token_hash: string;
}

/** The same recipient with what became of them here, and the incident they follow when they follow just one. */
export interface SourceSubscriberHere extends OwnedPageSubscriber { state: string; deactivation_reason: string | null; follow?: Row }

/** Look up recipients owned by a completed import of the same source page.
 * A withdrawal can name the prior source record or its exact native address. */
export async function ownedStatuspageSubscribers(db: D1Database, pageId: string, sourceIds: string[], targetIds: string[] = []) {
  const known = new Map<string, OwnedPageSubscriber>();
  if (!sourceIds.length && !targetIds.length) return known;
  const jobs = await db.prepare(`SELECT DISTINCT j.id,j.namespace
    FROM ik_provenance p JOIN ik_jobs j ON j.id=p.job_id JOIN ik_door_plans d ON d.job_id=j.id
    WHERE p.destination='lamp' AND p.target_kind='subscriber' AND p.reversed=0 AND d.namespace='statuspage'
      AND j.state='completed' AND d.complete=1
      AND (json_extract(p.record_json,'$.sourceId') IN (SELECT value FROM json_each(?)) OR p.target_id IN (SELECT value FROM json_each(?)))`)
    .bind(JSON.stringify(sourceIds), JSON.stringify(targetIds)).all<{ id: string; namespace: string }>();
  if (!jobs.results.length) return known;
  // Every plan indexes its input identities, including an unchanged page
  // that contributed no new page target during a differential catch-up.
  const pageWitnesses = JSON.stringify(jobs.results.map(job => [job.id, sourceIdentity('lamp', job.namespace, 'page', pageId)]));
  for (let start = 0; start < Math.max(sourceIds.length, targetIds.length); start += 200) {
    const { results } = await db.prepare(`WITH page_jobs AS (
        SELECT i.job_id FROM json_each(?) w JOIN ik_d1_plan_index i ON
          i.job_id=json_extract(w.value,'$[0]') AND i.source_identity=json_extract(w.value,'$[1]'))
      SELECT json_extract(p.record_json,'$.sourceId') AS sourceId,
        s.id,s.channel,s.destination,s.contact_email,s.created_at,s.sms_kind,s.webhook_format,s.token_hash
      FROM ik_provenance p JOIN subscribers s ON s.id=p.target_id
      WHERE p.job_id IN (SELECT job_id FROM page_jobs) AND p.destination='lamp'
        AND p.target_kind='subscriber' AND p.reversed=0
        AND (json_extract(p.record_json,'$.sourceId') IN (SELECT value FROM json_each(?)) OR p.target_id IN (SELECT value FROM json_each(?)))
        AND NOT EXISTS (SELECT 1 FROM incident_subscriptions i WHERE i.subscriber_id=s.id)`)
      .bind(pageWitnesses, JSON.stringify(sourceIds.slice(start, start + 200)), JSON.stringify(targetIds.slice(start, start + 200))).all<OwnedPageSubscriber>();
    for (const row of results) {
      const previous = known.get(row.sourceId);
      if (previous && previous.id !== row.id) throw new Error(`Multiple imports own Statuspage subscriber ${row.sourceId}. Resolve the duplicate before review.`);
      known.set(row.sourceId, row);
    }
  }
  return known;
}

/** Everybody completed imports of this same source page brought here and what became of them, for an upload that
 * holds a complete list of who subscribes there now. */
export async function sourceSubscribers(db: D1Database, namespace: string, pageId: string): Promise<SourceSubscriberHere[]> {
  const jobs = (await db.prepare(`SELECT j.id,j.plan_json FROM ik_jobs j JOIN ik_door_plans d ON d.job_id=j.id
    WHERE j.destination='lamp' AND j.state='completed' AND d.namespace=? AND d.complete=1`).bind(namespace).all<{ id: string; plan_json: string }>()).results;
  if (!jobs.length) return [];
  const plans = await loadPlans(jobs, db as never);
  const samePage = jobs.filter(job => statuspageSourcePage(plans.get(job.id)!.entries) === pageId).map(job => job.id);
  const [people, follows] = await db.batch([db.prepare(`SELECT DISTINCT json_extract(p.record_json,'$.sourceId') AS sourceId,
      s.id,s.channel,s.destination,s.contact_email,s.created_at,s.sms_kind,s.webhook_format,s.token_hash,s.state,s.deactivation_reason
    FROM ik_provenance p JOIN subscribers s ON s.id=p.target_id
    WHERE p.job_id IN (SELECT value FROM json_each(?)) AND p.destination='lamp' AND p.target_kind='subscriber'
      AND p.reversed=0 ORDER BY s.id`).bind(JSON.stringify(samePage)),
  db.prepare(`SELECT f.* FROM incident_subscriptions f WHERE f.subscriber_id IN (SELECT target_id FROM ik_provenance
    WHERE job_id IN (SELECT value FROM json_each(?)) AND destination='lamp' AND target_kind='subscriber' AND reversed=0)`).bind(JSON.stringify(samePage))]);
  const followed = new Map((follows.results as Row[]).map(row => [row.subscriber_id, row]));
  return (people.results as SourceSubscriberHere[]).map(row => followed.has(row.id) ? { ...row, follow: followed.get(row.id) } : row);
}

/** The subscriber behind the record ID that Statuspage prints in its mails' unsubscribe links.
 * Someone who follows a single incident is recorded under that incident's ID and their own.
 * Reads by each import's own record key, never by a scan: anybody can open such a link. */
export async function importedStatuspageSubscriber(db: D1Database, recordId: string) {
  const { results: jobs } = await db.prepare(`SELECT j.namespace FROM ik_jobs j LEFT JOIN ik_door_plans d ON d.job_id=j.id
    WHERE j.destination='lamp' AND coalesce(d.namespace,j.namespace)='statuspage'`).all<{ namespace: string }>();
  const { results: followed } = await db.prepare(`SELECT DISTINCT i.statuspage_id AS id FROM incident_subscriptions f
    JOIN incidents i ON i.id=f.incident_id WHERE i.statuspage_id IS NOT NULL`).all<{ id: string }>();
  const records = [recordId, ...followed.map(incident => `incident:${incident.id}:${recordId}`)];
  const keys = jobs.flatMap(job => records.map(record => sourceIdentity("lamp", job.namespace, "subscriber", record)));
  const row = await db.prepare(`SELECT s.id FROM ik_provenance p JOIN subscribers s ON s.id=p.target_id
    WHERE p.source_identity IN (SELECT value FROM json_each(?)) AND p.reversed=0 AND p.target_kind='subscriber'
      AND s.state IN ('pending','active') LIMIT 1`).bind(JSON.stringify(keys)).first<{ id: string }>();
  return row?.id ?? null;
}

/** Management captures identify the page as an entity. Setup's public feed
 * instead records its verified page ID in the bundle metadata. */
export function statuspageSourcePage(entries: ImportPlan["entries"]) {
  const page = entries.find(entry => !entry.erased && entry.source.kind === "page");
  if (page) return page.source.sourceId;
  const metadata = entries.find(entry => !entry.erased && entry.source.kind === "metadata");
  const payload = metadata?.source.payload as { raw?: { sourceInfo?: { pageId?: string } } } | undefined;
  return payload?.raw?.sourceInfo?.pageId;
}

/** Both import doors share Lamp's primary page. Before treating another
 * upload as a catch-up, require the same source page as the retained import. */
export async function assertStatuspageSourcePage(db: D1Database, pageId: string) {
  const managed = await db.prepare(`SELECT json_extract(p.record_json,'$.sourceId') AS id FROM ik_provenance p
    WHERE p.destination='lamp' AND p.target_kind='page' AND p.target_id='default' AND p.reversed=0`).first<{ id: string }>();
  let previous = managed?.id;
  if (!previous) {
    const journal = await db.prepare(`SELECT j.id,j.plan_json FROM ik_provenance p
      JOIN ik_jobs j ON j.id=p.job_id AND j.destination=p.destination
      JOIN ik_door_plans d ON d.job_id=j.id AND d.namespace='statuspage'
      WHERE p.destination='lamp' AND p.target_kind='source' AND p.target_id='business-door:statuspage' AND p.reversed=0`).first<{ id: string; plan_json: string }>();
    if (!journal) return;
    const plan = (await loadPlans([journal], db as never)).get(journal.id)!;
    previous = statuspageSourcePage(plan.entries);
    // Management captures made before page settings were imported retain the
    // source page ID on the original component and incident response rows.
    if (!previous) {
      for (const entry of plan.entries) {
        if (entry.erased) continue;
        const payload = entry.source.payload as { raw?: { page_id?: string } };
        if (payload.raw?.page_id) { previous = payload.raw.page_id; break; }
      }
    }
    if (!previous) throw new Error("The earlier Statuspage import does not identify its page. Undo that import before starting a separate move.");
  }
  if (previous !== pageId) throw new Error("This capture belongs to a different Statuspage page. Use the original page for catch-up or start a separate Lamp installation.");
}

/** Source ids are page-local. A later upload cannot silently switch an
 * inactive review back to the live default, including after erasure. */
export async function assertSorryLineage(db: D1Database, installationId: string, pageId: string | undefined, inactive: boolean) {
  const head = await db.prepare(`SELECT j.id, j.plan_json FROM ik_door_namespaces n
    JOIN ik_door_plans p ON p.id=n.head_id AND p.installation_id=n.installation_id AND p.namespace=n.namespace
    JOIN ik_jobs j ON j.id=p.job_id AND j.destination='lamp'
    WHERE n.installation_id=? AND n.namespace='sorry'`).bind(installationId).first<{ id: string; plan_json: string }>();
  if (!head) return;
  const prior = sorryIntake((await loadPlans([head], db as never)).get(head.id)!);
  if (!prior.inactive && !inactive) return;
  if (!pageId || pageId !== prior.pageId) throw new Error("Use the same Sorry page for an inactive import and its catch-ups.");
  if (!inactive) throw new Error("Keep subscribers inactive for this Sorry catch-up. The import cannot activate them.");
}
