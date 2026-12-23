import type { ComponentState } from "../../shared/domain";
import { INCIDENT_CLAIM_STATES, type IncidentClaimState, type PublishedIncidentComponentChange } from "../../shared/incident-component-changes";
import { ordinarySubscriptionSql } from "../deliveries/subscriber-eligibility";
import { byOwner } from "./by-owner";
import { dryRunLimits, type DryRunInput, type OldEvent } from "./schema";

/** Subscribers who chose the same things, counted. `follows` is null for the whole page. Without `since` and `until` they were there throughout. */
export interface AudienceGroup { channel: string; count: number; since?: string; until?: string; follows: string[] | null; eventKinds: string; minimumImpact: string | null; webhookFormat: string }
export interface CopiedTable { name: string; columns: string[]; rows: Array<Array<string | number | null>> }
export interface PublishingRule { componentId: string; state: ComponentState }
export interface LampCopy { schema: string[]; tables: CopiedTable[]; timezone: string }

/** Settings and names the live rules read. Nothing here holds a subscriber, an operator or a secret. */
const copiedTables = ["component_groups", "components", "maintenance_automation_defaults", "sms_settings", "reference_counters",
  "lamp_publication_policy_floor", "incident_follow_settings"];
const maintenanceNotice: Record<string, OldEvent["updates"][number]["status"]> = {
  scheduled: "Scheduled", in_progress: "Started", verifying: "Update", completed: "Completed", cancelled: "Cancelled",
};

/** Everything a dry run reads from the running installation. It only selects. */
export function createDryRunHistoryRepository(db: D1Database) {
  return {
    async copy(): Promise<LampCopy> {
      const [schema, settings, ...tables] = await db.batch<Record<string, string | number | null>>([
        db.prepare(`SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND substr(name,1,4) <> '_cf_' AND substr(name,1,7) <> 'sqlite_'
          ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, rowid`),
        db.prepare("SELECT timezone FROM page_settings WHERE id = 'default'"),
        ...copiedTables.map(table => db.prepare(`SELECT * FROM ${table}`)),
      ]);
      if (!settings.results.length) throw new Error("Page settings are not configured.");
      return {
        schema: schema.results.map(row => String(row.sql)), timezone: String(settings.results[0].timezone),
        tables: tables.map(({ results }, index) => ({ name: copiedTables[index], columns: Object.keys(results[0] ?? {}), rows: results.map(row => Object.values(row)) })),
      };
    },
    async audience(): Promise<AudienceGroup[]> {
      const { results } = await db.prepare(`SELECT channel, follows, eventKinds, minimumImpact, webhookFormat, count(*) AS count FROM (
          SELECT s.channel, s.event_kinds_json AS eventKinds, s.minimum_impact AS minimumImpact, s.webhook_format AS webhookFormat,
            CASE WHEN s.selection_mode = 'all' THEN NULL ELSE COALESCE((SELECT group_concat(component_id) FROM
              (SELECT sc.component_id FROM subscriber_components sc WHERE sc.subscriber_id = s.id ORDER BY sc.component_id)), '') END AS follows
          FROM subscriber_directory s WHERE s.state = 'active' AND ${ordinarySubscriptionSql()})
        GROUP BY channel, follows, eventKinds, minimumImpact, webhookFormat ORDER BY count DESC LIMIT ?`)
        .bind(dryRunLimits.groups + 1).all<Omit<AudienceGroup, "follows"> & { follows: string | null }>();
      if (results.length > dryRunLimits.groups) throw new Error("dry_run_subscribers_required");
      return results.map(row => ({ ...row, follows: row.follows === null ? null : row.follows.split(",").filter(Boolean) }));
    },
    /** The alert rules that tell people by themselves. A history of notices cannot show when they would have. */
    async publishingRules(): Promise<PublishingRule[]> {
      return (await db.prepare("SELECT component_id AS componentId, state FROM alert_rules WHERE mode = 'claim-and-publish' AND degradation_reason IS NULL").all<PublishingRule>()).results;
    },
    /** What an import kept of the old page's notices in this period. */
    async imported({ from, to }: DryRunInput["period"]): Promise<OldEvent[]> {
      const imported = (kind: string, id: string) => `EXISTS (SELECT 1 FROM statuspage_import_targets t WHERE t.kind = '${kind}' AND t.id = ${id})`;
      const incidents = `SELECT i.id FROM incidents i WHERE i.deleted_at IS NULL AND ${imported("incident", "i.id")}
        AND EXISTS (SELECT 1 FROM incident_updates u WHERE u.incident_id = i.id AND u.is_retroactive = 1 AND u.published_at >= ?1 AND u.published_at < ?2)`;
      const windows = `SELECT m.id FROM maintenance m WHERE ${imported("maintenance", "m.id")}
        AND EXISTS (SELECT 1 FROM import_maintenance_updates u WHERE u.maintenance_id = m.id AND u.published_at >= ?1 AND u.published_at < ?2)`;
      const read = (sql: string) => db.prepare(sql).bind(from, to);
      const [incidentRows, updateRows, attachedRows, claimRows, windowRows, noticeRows, affectedRows, reportRows] = await db.batch<Record<string, string>>([
        read(`SELECT id, title, CASE lifecycle WHEN 'Resolved' THEN resolved_at END AS closedAt FROM incidents WHERE id IN (${incidents})`),
        // A Statuspage update keeps when it was posted beside the time it shows, its whole message, and the states it set.
        read(`SELECT incident_id AS ownerId, lifecycle, published_at AS at, CASE WHEN statuspage_update_json IS NOT NULL AND created_at > published_at THEN created_at END AS postedAt,
            COALESCE(length(json_extract(statuspage_update_json, '$.fullBody')), length(customer_impact) + length(details)) AS characters, component_changes_json AS changes
          FROM incident_updates WHERE is_retroactive = 1 AND incident_id IN (${incidents}) ORDER BY published_at, created_at, id`),
        read(`SELECT incident_id AS ownerId, COALESCE(component_id, component_name) AS name FROM incident_components WHERE incident_id IN (${incidents})`),
        read(`SELECT cause_id AS ownerId, component_id AS name, state, changed_at AS at FROM component_claim_events WHERE cause_type = 'incident' AND state IS NOT NULL AND cause_id IN (${incidents})`),
        read(`SELECT m.id, m.title, m.starts_at AS startsAt, m.ends_at AS endsAt, a.auto_start AS autoStart, a.auto_complete AS autoComplete
          FROM maintenance m LEFT JOIN maintenance_automation a ON a.maintenance_id = m.id WHERE m.id IN (${windows})`),
        read(`SELECT maintenance_id AS ownerId, published_at AS at, COALESCE(json_extract(source_states, '$.status'), '') AS status FROM import_maintenance_updates WHERE maintenance_id IN (${windows}) ORDER BY published_at, id`),
        read(`SELECT maintenance_id AS ownerId, COALESCE(component_id, component_name) AS name FROM maintenance_components WHERE maintenance_id IN (${windows})`),
        read(`SELECT incident_id AS ownerId, published_at AS at FROM incident_reports WHERE published_at IS NOT NULL AND incident_id IN (${incidents})`),
      ]) as Array<{ results: Array<Record<string, string>> }>;
      const owned = ({ results }: { results: Array<Record<string, string>> }) => byOwner(results as Array<Record<string, string> & { ownerId: string }>);
      const [updates, attached, claims, notices, affected, reports] = [updateRows, attachedRows, claimRows, noticeRows, affectedRows, reportRows].map(owned);
      const events: OldEvent[] = incidentRows.results.map(({ id, title, closedAt }) => {
        const states = claims.get(id) ?? [], history = updates.get(id)!, named = new Set((attached.get(id) ?? []).map(({ name }) => name));
        const statesOf = ({ at, changes }: Record<string, string>): Array<{ name: string; state: IncidentClaimState }> => {
          const set = changes ? (JSON.parse(changes) as PublishedIncidentComponentChange[]).map(({ componentId, name, newState }) => ({ name: componentId && named.has(componentId) ? componentId : name, state: newState })) : states.filter(claim => claim.at === at);
          return set.flatMap(({ name, state }) => { const claimed = INCIDENT_CLAIM_STATES.find(known => known === state); return claimed ? [{ name, state: claimed }] : []; });
        };
        const first = statesOf(history[0]), later = new Set(history.slice(1).flatMap(statesOf).map(({ name }) => name));
        return {
          title, kind: "incident",
          // A component that a later update brought in belongs to that update, and so do its followers.
          components: (attached.get(id) ?? []).filter(({ name }) => !first.length || !later.has(name) || first.some(claim => claim.name === name)).map(({ name }) => ({ name, state: first.find(claim => claim.name === name)?.state ?? "Operational" })),
          closed_at: closedAt && !history.some(({ lifecycle }) => lifecycle === "Resolved") ? closedAt : undefined,
          updates: [...history.map((row, index) => ({
            at: row.postedAt ?? row.at, shown_at: row.postedAt ? row.at : undefined, status: row.lifecycle as OldEvent["updates"][number]["status"],
            components: index ? statesOf(row) : undefined, characters: Number(row.characters),
          })), ...(reports.get(id) ?? []).map(({ at }) => ({ at, status: "Report" as const }))],
        };
      });
      const switched = (value: unknown) => value === null ? undefined : Boolean(value);
      for (const { id, title, startsAt, endsAt, autoStart, autoComplete } of windowRows.results) {
        const said = new Set<string>();
        events.push({
          title, kind: "maintenance", starts_at: startsAt, ends_at: endsAt, auto_start: switched(autoStart), auto_complete: switched(autoComplete), components: (affected.get(id) ?? []).map(({ name }) => ({ name })),
          updates: notices.get(id)!.map(({ at, status }) => {
            const repeated = said.has(status);
            said.add(status);
            // A second announcement before the start may be a move, and one during the work a new end. The import keeps only the final window.
            const mayMove = status === "scheduled" ? at < startsAt : status === "in_progress" && at >= startsAt && at < endsAt;
            return { at, status: repeated ? mayMove ? "Rescheduled" : "Update" : maintenanceNotice[status] ?? "Update" };
          }),
        });
      }
      return events;
    },
  };
}
