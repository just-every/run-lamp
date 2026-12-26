import { gatewayStatuses } from "../../shared/lost-answer";
import { beforePublicationPolicy, operatorEvent } from "../deliveries/agent-dispatch";
import { incidentThresholdSql } from "../deliveries/subscriber-eligibility";
import { subscribersSilentSql, withheldDeliverySql } from "../subscriber-silence/repository";
import { createUlid } from "../../shared/ids";
import type { IncidentImpact } from "../../shared/incident-impact";
import type { IncidentLifecycle } from "../../shared/domain";

export type ChannelKind = "slack" | "teams";
export interface ChannelDestination { id: string; kind: ChannelKind; name: string; sealedUrl: string; host: string; selectionMode: "all" | "selected"; createdAt: string; operatorAlerts: boolean; operatorManaged?: boolean; componentIds: string[] }
export interface PendingPost { incidentImpact: IncidentImpact | null; componentChangesJson: string; id: string; destinationId: string; kind: ChannelKind; incidentUpdateId: string; reference: string; title: string; lifecycle: IncidentLifecycle; customerImpact: string; affectedAudience: string; whatStillWorks: string; details: string; nextUpdateAt: string | null; timezone: string; publishedAt: string }

export const operatorChannelDelivery = (delivery: string) => `(json_extract(${delivery}.envelope,'$.event') IS 'operator.alert'
  OR EXISTS(SELECT 1 FROM lamp_operator_channel_posts a WHERE a.id=${delivery}.id
    AND a.destination_id=json_extract(${delivery}.envelope,'$.destinationId') AND a.event=json_extract(${delivery}.envelope,'$.event')))`;
const suppressionId = (delivery: string) => `'publication-policy:' || ${delivery}.id`;
export const channelPublicationSuppressed = (delivery: string) =>
  `EXISTS(SELECT 1 FROM integration_resolutions r WHERE r.namespace=${delivery}.namespace AND r.id=${suppressionId(delivery)})`;

/** While the owner sends nothing to subscribers only the owner's own alerts leave for Slack and Teams. */
const mayLeave = `(NOT ${subscribersSilentSql} OR json_extract(i.envelope,'$.event') IS 'operator.alert')`;

/** A post (p, with its delivery x if it ever got one) that waited for the switch and was settled unsent. */
export const withheldPostSql = `((x.id IS NULL AND EXISTS(SELECT 1 FROM channel_posts q WHERE q.id=p.id AND q.enqueued_at IS NOT NULL
    UNION ALL SELECT 1 FROM subscriber_channel_posts q WHERE q.id=p.id AND q.enqueued_at IS NOT NULL))
  OR (x.state='rejected' AND ${withheldDeliverySql("x")}))`;

/** Slack and Teams channels a page posts its incident updates to, and the
 * posts each published update committed to them. */
export function createChannelRepository(db: D1Database) {
  return {
    async list(): Promise<ChannelDestination[]> {
      const rows = (await db.prepare("SELECT d.id, d.kind, d.name, d.sealed_url AS sealedUrl, d.host, d.selection_mode AS selectionMode, d.created_at AS createdAt, COALESCE(o.operator_alerts,0) AS operatorAlerts, o.id IS NOT NULL AS operatorManaged FROM delivery_channel_destinations d LEFT JOIN channel_destinations o ON o.id=d.id WHERE d.removed_at IS NULL ORDER BY d.created_at, d.id").all<Omit<ChannelDestination, "componentIds">>()).results;
      const selections = (await db.prepare("SELECT destination_id AS destinationId, component_id AS componentId FROM channel_destination_components").all<{ destinationId: string; componentId: string }>()).results;
      return rows.map((row) => ({ ...row, operatorAlerts: Boolean(row.operatorAlerts), operatorManaged: Boolean(row.operatorManaged), componentIds: selections.filter((selection) => selection.destinationId === row.id).map((selection) => selection.componentId) }));
    },
    /** Only operator-configured channels receive private operator alerts. */
    async operatorDestinations() {
      return (await db.prepare("SELECT id, kind FROM channel_destinations WHERE created_by_operator_id IS NOT NULL AND operator_alerts=1 AND removed_at IS NULL ORDER BY id").all<{id:string;kind:ChannelKind}>()).results;
    },
    async operatorAlertsEnabled(id: string) {
      return Boolean(await db.prepare("SELECT 1 FROM channel_destinations WHERE id=? AND operator_alerts=1 AND removed_at IS NULL").bind(id).first());
    },
    async find(id: string) { return (await this.list()).find((row) => row.id === id) ?? null; },
    async insert(destination: Omit<ChannelDestination, "componentIds">, componentIds: string[], operatorId: string) {
      await db.batch([
        db.prepare("INSERT INTO channel_destinations (id, kind, name, sealed_url, host, selection_mode, operator_alerts, created_by_operator_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(destination.id, destination.kind, destination.name, destination.sealedUrl, destination.host, destination.selectionMode, destination.operatorAlerts ? 1 : 0, operatorId, destination.createdAt, destination.createdAt),
        ...componentIds.map((componentId) => db.prepare("INSERT INTO channel_destination_components (destination_id, component_id) SELECT ?, id FROM components WHERE id = ?").bind(destination.id, componentId)),
      ]);
    },
    async setOperatorAlerts(id: string, enabled: boolean, operatorId: string, now: string) {
      const result=await db.batch([
        db.prepare("INSERT INTO audit_entries(id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at) SELECT ?,'channel',id,'operator-alerts-changed',?,json_object('operatorAlerts',?),?,? FROM channel_destinations WHERE id=? AND removed_at IS NULL AND operator_alerts<>?").bind(createUlid(),operatorId,enabled ? 1 : 0,now,now,id,enabled ? 1 : 0),
        db.prepare("UPDATE channel_destinations SET operator_alerts=?,updated_at=? WHERE id=? AND removed_at IS NULL").bind(enabled ? 1 : 0,now,id),
      ]);
      return result[1].meta.changes === 1;
    },
    async remove(id: string, operatorId: string, removedAt: string) {
      // D1 batches commit atomically: a competing/repeated removal sees no active
      // row and records nothing. Never copy the sealed URL into the audit log.
      const results = await db.batch([
        db.prepare("INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, payload_json, created_at, updated_at) SELECT ?, 'channel', id, 'deleted', ?, json_object('kind', kind, 'name', name), ?, ? FROM delivery_channel_destinations AS channel_destinations WHERE id = ? AND removed_at IS NULL").bind(createUlid(), operatorId, removedAt, removedAt, id),
        db.prepare("UPDATE channel_destinations SET removed_at = ?, updated_at = ? WHERE id = ? AND removed_at IS NULL").bind(removedAt, removedAt, id),
        db.prepare("UPDATE subscriber_chat_destinations SET removed_at = ?, updated_at = ? WHERE subscriber_id = ? AND removed_at IS NULL").bind(removedAt, removedAt, id),
      ]);
      return results[1].meta.changes + results[2].meta.changes === 1;
    },
    /** Placed in the publish batch: one post per eligible channel, committed with the update. */
    postStatements(input: { updateId: string; componentIds: readonly string[]; queuedAt: string }): D1PreparedStatement[] {
      if (!input.componentIds.length) return [];
      const placeholders = input.componentIds.map(() => "?").join(", ");
      return (["channel_posts", "subscriber_channel_posts"] as const).map(table => db.prepare(`INSERT OR IGNORE INTO ${table} (id, incident_update_id, destination_id, queued_at)
        SELECT ? || '.' || d.id, ?, d.id, ? FROM delivery_channel_destinations d
        WHERE ${table === 'channel_posts' ? 'd.created_by_operator_id IS NOT NULL' : 'd.created_by_operator_id IS NULL'} AND d.removed_at IS NULL AND (d.created_by_operator_id IS NOT NULL OR EXISTS(SELECT 1 FROM subscriber_directory own WHERE own.id=d.id AND own.state='active')) AND NOT EXISTS (SELECT 1 FROM subscriber_directory cs WHERE cs.id=d.id AND (cs.state<>'active' OR NOT EXISTS(SELECT 1 FROM json_each(cs.event_kinds_json) WHERE value='incidents') OR NOT ${incidentThresholdSql("(SELECT incident_id FROM incident_updates WHERE id = ?)", "cs")})) AND (
          (COALESCE((SELECT cs.selection_mode FROM subscriber_directory cs WHERE cs.id=d.id),d.selection_mode) = 'all' AND EXISTS (SELECT 1 FROM components c WHERE c.id IN (${placeholders}) AND c.internal = 0))
          OR (COALESCE((SELECT cs.selection_mode FROM subscriber_directory cs WHERE cs.id=d.id),d.selection_mode) = 'selected' AND (EXISTS (SELECT 1 FROM channel_destination_components s JOIN components c ON c.id = s.component_id WHERE s.destination_id = d.id AND NOT EXISTS(SELECT 1 FROM subscriber_directory cs WHERE cs.id=d.id) AND s.component_id IN (${placeholders}) AND c.internal = 0) OR EXISTS(SELECT 1 FROM subscriber_components s JOIN components c ON c.id=s.component_id WHERE s.subscriber_id=d.id AND s.component_id IN (${placeholders}) AND c.internal=0))))`)
        .bind(input.updateId, input.updateId, input.queuedAt,input.updateId, ...input.componentIds, ...input.componentIds,...input.componentIds));
    },
    /** Marks posts and chat events whose durable delivery is queued, including
     * those queued before the marker existed or restored from an archive. */
    async markQueued() {
      await db.batch(["channel_posts", "subscriber_channel_posts", "channel_subscriber_events"].map(table => db.prepare(`UPDATE ${table}
        SET enqueued_at = (SELECT x.created_at FROM integration_deliveries x WHERE x.namespace = 'lamp-channels' AND x.id = ${table}.id)
        WHERE id IN (SELECT p.id FROM ${table} p INDEXED BY ${table}_unqueued WHERE p.enqueued_at IS NULL
          AND EXISTS (SELECT 1 FROM integration_deliveries x WHERE x.namespace = 'lamp-channels' AND x.id = p.id))`)));
    },
    async suppressUnattributedQueued(now: number) {
      const ineligible = `i.namespace='lamp-channels' AND i.state='queued'
        AND NOT ${beforePublicationPolicy} AND NOT ${operatorChannelDelivery("i")}`;
      // Settle retries too, even before next_at. A put-back can ignore the
      // publication floor but still sees a terminal delivery and its receipt.
      await db.batch([
        db.prepare(`INSERT INTO integration_resolutions(namespace,id,delivery_id,at,outcome)
          SELECT i.namespace,${suppressionId("i")},i.id,?,? FROM integration_deliveries i WHERE ${ineligible}
          ON CONFLICT(namespace,id) DO NOTHING`)
          .bind(now, JSON.stringify({ kind: "rejected", code: "publication_policy" })),
        db.prepare(`UPDATE integration_deliveries AS i SET state='rejected',next_at=?
          WHERE i.namespace='lamp-channels' AND i.state='queued' AND NOT ${beforePublicationPolicy}
            AND ${channelPublicationSuppressed("i")}`).bind(now),
      ]);
    },
    // Earlier Teams alerts saved gateway timeouts as retryable. The attempt
    // belongs to one destination, so only that post needs to stop.
    async holdUnconfirmedAlerts(now: number) {
      await db.prepare(`UPDATE integration_deliveries AS i SET state='uncertain'
        WHERE i.namespace='lamp-channels' AND i.state='queued' AND i.next_at<=? AND i.attempts>0
          AND json_extract(i.envelope,'$.event')='operator.alert'
          AND EXISTS (SELECT 1 FROM integration_attempts a WHERE a.namespace=i.namespace AND a.delivery_id=i.id
            AND json_extract(a.outcome,'$.status') IN (${gatewayStatuses.join(",")}))`).bind(now).run();
    },
    async due(now: number, limit: number) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) throw new Error("Invalid delivery batch limit");
      const rows = await db.prepare(`SELECT i.id FROM integration_deliveries i WHERE i.namespace='lamp-channels'
        AND i.state='queued' AND i.next_at<=? AND i.attempts<i.max_attempts
        AND (${beforePublicationPolicy} OR ${operatorChannelDelivery("i")}) AND ${mayLeave}
        ORDER BY i.next_at,i.id LIMIT ?`).bind(now,limit).all<{id:string}>();
      return rows.results.map(row => row.id);
    },
    /** Asked again right before each send, so turning the switch on stops the rest of a running batch. */
    async mayLeave(id: string) {
      return await db.prepare(`SELECT 1 AS may FROM integration_deliveries i WHERE i.namespace='lamp-channels' AND i.id=? AND ${mayLeave}`).bind(id).first<number>("may") === 1;
    },
    /** Only posts whose durable delivery is not queued yet; sent posts never re-enter the minute scan. */
    async pending(limit: number): Promise<PendingPost[]> {
      return (await db.prepare(`SELECT p.id, p.incident_impact AS incidentImpact, p.destination_id AS destinationId, d.kind, p.incident_update_id AS incidentUpdateId, i.reference, i.title, u.lifecycle, u.customer_impact AS customerImpact, u.affected_audience AS affectedAudience, u.published_at AS publishedAt, u.component_changes_json AS componentChangesJson, u.what_still_works AS whatStillWorks, u.details, u.next_update_at AS nextUpdateAt, settings.timezone
        FROM (SELECT id, incident_update_id, destination_id, queued_at, incident_impact FROM channel_posts INDEXED BY channel_posts_unqueued WHERE enqueued_at IS NULL
          UNION ALL SELECT id, incident_update_id, destination_id, queued_at, incident_impact FROM subscriber_channel_posts INDEXED BY subscriber_channel_posts_unqueued WHERE enqueued_at IS NULL) p
        JOIN delivery_channel_destinations d ON d.id = p.destination_id JOIN incident_updates u ON u.id = p.incident_update_id JOIN incidents i ON i.id = u.incident_id JOIN page_settings settings ON settings.id = 'default'
        WHERE (${beforePublicationPolicy} OR ${operatorEvent("'incident-update'", "p.incident_update_id")}) AND d.removed_at IS NULL AND (d.created_by_operator_id IS NOT NULL OR EXISTS(SELECT 1 FROM subscriber_directory own WHERE own.id=d.id AND own.state='active')) AND NOT EXISTS(SELECT 1 FROM subscriber_directory cs WHERE cs.id=d.id AND cs.state<>'active') AND i.deleted_at IS NULL AND NOT EXISTS (SELECT 1 FROM integration_deliveries x WHERE x.namespace = 'lamp-channels' AND x.id = p.id)
        ORDER BY p.queued_at, p.id LIMIT ?`).bind(limit).all<PendingPost>()).results;
    },
    async log(limit: number) {
      return (await db.prepare(`SELECT p.id, d.name AS channel, d.kind, i.reference, p.queued_at AS queuedAt,
        CASE WHEN ${withheldPostSql} THEN 'not sent' ELSE coalesce(x.state, 'queued') END AS state, x.attempts
        FROM delivery_channel_posts p JOIN delivery_channel_destinations d ON d.id = p.destination_id JOIN incident_updates u ON u.id = p.incident_update_id JOIN incidents i ON i.id = u.incident_id
        LEFT JOIN integration_deliveries x ON x.namespace = 'lamp-channels' AND x.id = p.id ORDER BY p.queued_at DESC LIMIT ?`).bind(limit).all()).results;
    },
  };
}
export type ChannelRepository = ReturnType<typeof createChannelRepository>;
