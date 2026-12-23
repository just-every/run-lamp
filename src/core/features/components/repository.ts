import { importedComponentFacts } from "./imported-catalogue.repository";
import type { StatuspageUptime } from "../statuspage-import/component-uptime";
import { beforePublicationPolicy } from "../deliveries/agent-dispatch";
import { componentNotificationStatements } from "../deliveries/component-notifications.repository";
import { activePublishingOperatorSql } from "../operators/roles.repository";
import { currentStateHistoryStatement } from "./state-history-repository";
import { deletionAudit } from "./deletion-audit";
import { and, desc, eq, isNull, lte, ne, sql } from "drizzle-orm";

import { createDatabase } from "../../platform/db/client";
import { createUlid } from "../../shared/ids";
import {
  componentGroups,
  componentClaimEvents,
  componentStandingClaims,
  components,
  componentStateHistory,
  componentStateCorrections,
  incidentComponents,
  incidents,
  maintenance,
  maintenanceComponents,
} from "../../shared/schema";
import type { ComponentState } from "../../shared/domain";
import type { ComponentGroupUpdateInput, ComponentUpdateInput } from "../../shared/schemas";
import { reorderComponentPage, reorderComponents, type ComponentOrderKind } from "./component-order.repository";

export type StoredComponent = typeof components.$inferSelect;
export type CurrentComponentClaim = { componentId: string; state: ComponentState; causeType: "standing-claim" | "incident" | "maintenance" | "vendor" };
export type StateClaimCause = { /** Followers of component changes hear nothing about it. */ silent?: true; publication?: true | { maintenanceNotice: string }; type: "standing-claim" | "incident" | "maintenance" | "correction"; id: string | null; operatorId: string | null };
export type StoredComponentGroup = typeof componentGroups.$inferSelect & { description?: string };
export type ComponentHistoryEntry = Pick<typeof componentStateHistory.$inferSelect, "id" | "previousState" | "newState" | "causeType" | "causeId" | "operatorId" | "changedAt" | "createdAt" | "sourceName" | "sourceUrl">;
export type ComponentHistoryCorrection = Pick<typeof componentStateCorrections.$inferSelect, "id" | "historyId" | "state" | "startsAt" | "endsAt" | "reason" | "operatorId" | "createdAt">;
export type ComponentClaimEvent = Pick<typeof componentClaimEvents.$inferSelect, "id" | "componentId" | "causeType" | "causeId" | "state" | "changedAt" | "createdAt">;
export type ComponentClaimEventInput = typeof componentClaimEvents.$inferInsert;
export type ComponentStateHistoryInput = { id: string; componentId: string; previousState: ComponentState; newState: ComponentState; cause: StateClaimCause; changedAt: string; createdAt: string; updatedAt: string };

export type HistoryCursor = [changedAt: string, createdAt: string, id: string];
export type CorrectionCursor = [createdAt: string, id: string];
export type ComponentReadPage<T> = { limit: number; before: T | null };
export type StandingClaimPolicy = { revision: string; recipientLimit: number };
export type AgentComponentEdit = { revision: string; operatorId: string };
type StateTransition = { previousState: ComponentState; newState: ComponentState };

export interface ComponentRepository {
  listComponents(): Promise<Array<StoredComponent & { groupName: string | null }>>;
  listCurrentClaims(componentIds: string[]): Promise<CurrentComponentClaim[]>;
  reorder(kind: ComponentOrderKind, expectedIds: string[], orderedIds: string[], groupId: string | null): Promise<void>;
  reorderPage(kind: ComponentOrderKind, id: string, expectedIds: string[], orderedIds: string[]): Promise<void>;
  listGroups(): Promise<StoredComponentGroup[]>;
  statuspageUptime(componentId: string): Promise<StatuspageUptime[]>;
  findComponent(componentId: string): Promise<StoredComponent | null>;
  findStandingClaimState(componentId: string): Promise<ComponentState | null>;
  standingClaimRevisions(componentId?: string): Promise<Map<string, string>>;
  listClaims(componentId: string): Promise<ComponentState[]>;
  listClaimEventsAt(componentId: string, instant: string): Promise<ComponentClaimEvent[]>;
  listClaimEventTimes(componentId: string, startsAt: string, endsAt: string): Promise<string[]>;
  listHistoryBetween(componentId: string, startsAt: string, endsAt: string): Promise<ComponentHistoryEntry[]>;
  findStateBefore(componentId: string, instant: string): Promise<ComponentState | null>;
  hasUnprovenClaimHistorySince(componentId: string, instant: string): Promise<boolean>;
  appendStateHistory(input: ComponentStateHistoryInput): Promise<void>;
  appendCurrentStateHistory(input: Omit<ComponentStateHistoryInput, "previousState" | "newState">): Promise<{ previousState: ComponentState; newState: ComponentState } | null>;
  findStateAt(componentId: string, instant: string): Promise<ComponentState | null>;
  listHistory(componentId: string, page?: ComponentReadPage<HistoryCursor>): Promise<ComponentHistoryEntry[]>;
  listCorrections(componentId: string, page?: ComponentReadPage<CorrectionCursor>): Promise<ComponentHistoryCorrection[]>;
  appendCorrection(input: typeof componentStateCorrections.$inferInsert): Promise<void>;
  appendCorrectionAudit(input: { id: string; historyId: string; operatorId: string; reason: string; payloadJson: string; createdAt: string; updatedAt: string }): Promise<void>;
  replaceStandingClaim(input: { id: string; componentId: string; state: ComponentState | null; operatorId: string; createdAt: string; updatedAt: string; event: ComponentClaimEventInput; policy?: StandingClaimPolicy }): Promise<{ changed: boolean; transition: StateTransition | null }>;
  insertGroup(input: typeof componentGroups.$inferInsert): Promise<void>;
  updateGroup(groupId: string, input: ComponentGroupUpdateInput & { updatedAt: string }): Promise<boolean>;
  deleteGroup(groupId: string, operatorId: string): Promise<boolean>;
  insertComponent(input: typeof components.$inferInsert, initialState: { event: ComponentClaimEventInput; history: ComponentStateHistoryInput }): Promise<void>;
  updateComponent(componentId: string, input: ComponentUpdateInput & { updatedAt: string }, agentEdit?: AgentComponentEdit): Promise<boolean>;
  deleteComponent(componentId: string, operatorId: string): Promise<boolean>;
}

// Metadata changes can change whether a claim is public. Include them along
// with the append-only standing-claim ledger in the same native revision.
const standingClaimRevision = `json_array(c.updated_at, c.internal, c.name, (
  SELECT count(*) FROM component_claim_events e WHERE e.component_id = c.id AND e.cause_type = 'standing-claim'
))`;

export function createComponentRepository(binding: D1Database): ComponentRepository {
  const database = createDatabase(binding);

  return {
    async listComponents() {
      return database
        .select({
          id: components.id,
          groupId: components.groupId,
          name: components.name,
          description: components.description,
          region: components.region,
          internal: components.internal,
          onlyShowIfDegraded: components.onlyShowIfDegraded,
          uptimeStartDate: components.uptimeStartDate,
          displayOrder: components.displayOrder,
          pageOrder: components.pageOrder,
          note: components.note,
          createdAt: components.createdAt,
          updatedAt: components.updatedAt,
          groupName: componentGroups.name,
        })
        .from(components)
        .leftJoin(componentGroups, eq(components.groupId, componentGroups.id))
        .orderBy(componentGroups.displayOrder, components.displayOrder, components.id)
        .all();
    },
    async listCurrentClaims(componentIds) {
      if (!componentIds.length) return [];
      // Start with live parents through their existing lifecycle/state indexes.
      // Resolved attachments must not be scanned to derive the current state.
      const ids = JSON.stringify(componentIds);
      const result = await binding.prepare(`
        SELECT component_id AS componentId, state, 'standing-claim' AS causeType
        FROM component_standing_claims WHERE component_id IN (SELECT value FROM json_each(?))
        UNION ALL
        SELECT component_id AS componentId, state, 'vendor' AS causeType
        FROM vendor_dependencies WHERE state IS NOT NULL AND component_id IN (SELECT value FROM json_each(?))
        UNION ALL
        SELECT attached.component_id AS componentId, attached.state, 'incident' AS causeType
        FROM incidents AS incident CROSS JOIN incident_components AS attached
        ON attached.incident_id = incident.id
        WHERE incident.lifecycle IN ('Investigating', 'Identified', 'Monitoring') AND incident.deleted_at IS NULL AND incident.public_hidden = 0
          AND attached.published_at IS NOT NULL AND attached.component_id IN (SELECT value FROM json_each(?))
        UNION ALL
        SELECT attached.component_id AS componentId, attached.state, 'maintenance' AS causeType
        FROM maintenance AS window CROSS JOIN maintenance_components AS attached
        ON attached.maintenance_id = window.id
        WHERE window.state = 'In progress' AND window.public_hidden = 0 AND attached.component_id IN (SELECT value FROM json_each(?))
      `).bind(ids, ids, ids, ids).all<CurrentComponentClaim>();
      return result.results;
    },
    reorder: (kind, expectedIds, orderedIds, groupId) => reorderComponents(binding, kind, expectedIds, orderedIds, groupId),
    reorderPage: (kind, id, expectedIds, orderedIds) => reorderComponentPage(binding, kind, id, expectedIds, orderedIds),
    async listGroups() {
      const groups = await database.select().from(componentGroups).orderBy(componentGroups.displayOrder, componentGroups.id).all();
      const { descriptions } = await importedComponentFacts(binding, [], groups.map(group => group.id));
      return groups.map(group => descriptions.get(group.id) ? { ...group, description: descriptions.get(group.id)! } : group);
    },
    async statuspageUptime(componentId) {
      const { components } = await importedComponentFacts(binding, [componentId], []);
      return components.get(componentId)?.ranges ?? [];
    },
    async findComponent(componentId) {
      const component = await database.select().from(components).where(eq(components.id, componentId)).get();
      return component ?? null;
    },
    async findStandingClaimState(componentId) {
      const claim = await database
        .select({ state: componentStandingClaims.state })
        .from(componentStandingClaims)
        .where(eq(componentStandingClaims.componentId, componentId))
        .get();
      return claim?.state ?? null;
    },
    async standingClaimRevisions(componentId) {
      const query = binding.prepare(`SELECT c.id, ${standingClaimRevision} AS revision FROM components c${componentId === undefined ? "" : " WHERE c.id = ?"}`);
      const { results } = await (componentId === undefined ? query : query.bind(componentId)).all<{ id: string; revision: string }>();
      return new Map(results.map(({ id, revision }) => [id, revision]));
    },
    async listClaims(componentId) {
      const [standing, incident, scheduledMaintenance] = await Promise.all([
        database.select({ state: componentStandingClaims.state }).from(componentStandingClaims).where(eq(componentStandingClaims.componentId, componentId)).all(),
        database
          .select({ state: incidentComponents.state })
          .from(incidentComponents)
          .innerJoin(incidents, eq(incidentComponents.incidentId, incidents.id))
          .where(and(eq(incidentComponents.componentId, componentId), isNull(incidents.deletedAt), ne(incidents.lifecycle, "Resolved"), sql`incident_components.published_at IS NOT NULL`))
          .all(),
        database
          .select({ state: maintenanceComponents.state })
          .from(maintenanceComponents)
          .innerJoin(maintenance, eq(maintenanceComponents.maintenanceId, maintenance.id))
          .where(and(eq(maintenanceComponents.componentId, componentId), eq(maintenance.state, "In progress")))
          .all(),
      ]);

      const vendor = await binding.prepare("SELECT state FROM vendor_dependencies WHERE component_id=? AND state IS NOT NULL").bind(componentId).all<{state:ComponentState}>();
      return [...standing, ...incident, ...scheduledMaintenance, ...vendor.results].map((claim) => claim.state);
    },
    async listClaimEventsAt(componentId, instant) {
      const events = await binding.prepare(`
        SELECT id, component_id AS componentId, cause_type AS causeType, cause_id AS causeId, state, changed_at AS changedAt, created_at AS createdAt
        FROM (
          SELECT id, component_id, cause_type, cause_id, state, changed_at, created_at,
            ROW_NUMBER() OVER (
              PARTITION BY cause_type, COALESCE(cause_id, '')
              ORDER BY changed_at DESC, created_at DESC, id DESC
            ) AS position
          FROM component_claim_events
          WHERE component_id = ? AND changed_at <= ?
        ) AS latest
        WHERE position = 1
      `).bind(componentId, instant).all<ComponentClaimEvent>();
      return events.results;
    },
    async listClaimEventTimes(componentId, startsAt, endsAt) {
      const result = await binding.prepare(`SELECT DISTINCT changed_at AS changedAt FROM component_claim_events WHERE component_id = ? AND changed_at >= ? AND changed_at <= ? ORDER BY changed_at ASC`)
        .bind(componentId, startsAt, endsAt).all<{ changedAt: string }>();
      return result.results.map((entry) => entry.changedAt);
    },
    async listHistoryBetween(componentId, startsAt, endsAt) {
      return database
        .select({
          id: componentStateHistory.id,
          sourceName: componentStateHistory.sourceName,
          sourceUrl: componentStateHistory.sourceUrl,
          previousState: componentStateHistory.previousState,
          newState: componentStateHistory.newState,
          causeType: componentStateHistory.causeType,
          causeId: componentStateHistory.causeId,
          operatorId: componentStateHistory.operatorId,
          changedAt: componentStateHistory.changedAt,
          createdAt: componentStateHistory.createdAt,
        })
        .from(componentStateHistory)
        .where(and(eq(componentStateHistory.componentId, componentId), sql`${componentStateHistory.changedAt} >= ${startsAt}`, lte(componentStateHistory.changedAt, endsAt)))
        .orderBy(componentStateHistory.changedAt, componentStateHistory.createdAt, componentStateHistory.id)
        .all();
    },
    async findStateBefore(componentId, instant) {
      const state = await database
        .select({ state: componentStateHistory.newState })
        .from(componentStateHistory)
        .where(and(eq(componentStateHistory.componentId, componentId), sql`${componentStateHistory.changedAt} < ${instant}`))
        .orderBy(desc(componentStateHistory.changedAt), desc(componentStateHistory.createdAt), desc(componentStateHistory.id))
        .get();
      return state?.state ?? null;
    },
    async hasUnprovenClaimHistorySince(componentId, instant) {
      const result = await binding.prepare(`
        SELECT EXISTS(
          SELECT 1
          FROM component_state_history AS history
          WHERE history.component_id = ?
            AND history.cause_type <> 'correction'
            AND (
              (
                history.changed_at >= ?
                AND NOT (history.previous_state = 'Operational' AND history.new_state = 'Operational')
              )
              OR (
                history.id = (
                  SELECT baseline.id
                  FROM component_state_history AS baseline
                  WHERE baseline.component_id = history.component_id
                    AND baseline.cause_type <> 'correction'
                    AND baseline.changed_at <= ?
                  ORDER BY baseline.changed_at DESC, baseline.created_at DESC, baseline.id DESC
                  LIMIT 1
                )
                AND history.new_state <> 'Operational'
              )
            )
            AND NOT EXISTS (
              SELECT 1
              FROM component_claim_events AS event
              WHERE event.component_id = history.component_id
                AND event.cause_type = history.cause_type
                AND event.cause_id IS history.cause_id
                AND (
                  event.changed_at = history.changed_at
                  OR (
                    event.state IS NOT NULL
                    AND event.changed_at < history.changed_at
                    AND NOT EXISTS (
                      SELECT 1
                      FROM component_claim_events AS later_event
                      WHERE later_event.component_id = event.component_id
                        AND later_event.cause_type = event.cause_type
                        AND later_event.cause_id IS event.cause_id
                        AND later_event.changed_at > event.changed_at
                        AND later_event.changed_at <= history.changed_at
                    )
                  )
                )
            )
        ) AS hasUnprovenHistory
      `).bind(componentId, instant, instant).first<{ hasUnprovenHistory: number }>();
      return result?.hasUnprovenHistory === 1;
    },
    async appendStateHistory(input) {
      await database.insert(componentStateHistory).values({
        id: input.id,
        componentId: input.componentId,
        previousState: input.previousState,
        newState: input.newState,
        causeType: input.cause.type,
        causeId: input.cause.id,
        operatorId: input.cause.operatorId,
        changedAt: input.changedAt,
        createdAt: input.createdAt,
        updatedAt: input.updatedAt,
      });
    },
    async appendCurrentStateHistory(input) {
      const [history] = await binding.batch<{ previousState: ComponentState; newState: ComponentState }>([
        currentStateHistoryStatement(binding, input),
        ...(input.cause.silent ? [] : componentNotificationStatements(binding, input.id, input.createdAt, input.cause.publication)),
      ]);
      return history.results[0] ?? null;
    },
    async findStateAt(componentId, instant) {
      const state = await database
        .select({ state: componentStateHistory.newState })
        .from(componentStateHistory)
        .where(and(eq(componentStateHistory.componentId, componentId), lte(componentStateHistory.changedAt, instant)))
        .orderBy(desc(componentStateHistory.changedAt), desc(componentStateHistory.createdAt), desc(componentStateHistory.id))
        .get();
      return state?.state ?? null;
    },
    async listHistory(componentId, page) {
      return database
        .select({
          id: componentStateHistory.id,
          sourceName: componentStateHistory.sourceName,
          sourceUrl: componentStateHistory.sourceUrl,
          previousState: componentStateHistory.previousState,
          newState: componentStateHistory.newState,
          causeType: componentStateHistory.causeType,
          causeId: componentStateHistory.causeId,
          operatorId: componentStateHistory.operatorId,
          changedAt: componentStateHistory.changedAt,
          createdAt: componentStateHistory.createdAt,
        })
        .from(componentStateHistory)
        .where(and(eq(componentStateHistory.componentId, componentId), page?.before
          ? sql`(${componentStateHistory.changedAt}, ${componentStateHistory.createdAt}, ${componentStateHistory.id}) < (${page.before[0]}, ${page.before[1]}, ${page.before[2]})`
          : undefined))
        .orderBy(desc(componentStateHistory.changedAt), desc(componentStateHistory.createdAt), desc(componentStateHistory.id))
        .limit(page ? page.limit + 1 : -1)
        .all();
    },
    async listCorrections(componentId, page) {
      return database
        .select({
          id: componentStateCorrections.id,
          historyId: componentStateCorrections.historyId,
          state: componentStateCorrections.state,
          startsAt: componentStateCorrections.startsAt,
          endsAt: componentStateCorrections.endsAt,
          reason: componentStateCorrections.reason,
          operatorId: componentStateCorrections.operatorId,
          createdAt: componentStateCorrections.createdAt,
        })
        .from(componentStateCorrections)
        .where(and(eq(componentStateCorrections.componentId, componentId), page?.before
          ? sql`(${componentStateCorrections.createdAt}, ${componentStateCorrections.id}) < (${page.before[0]}, ${page.before[1]})`
          : undefined))
        .orderBy(desc(componentStateCorrections.createdAt), desc(componentStateCorrections.id))
        .limit(page ? page.limit + 1 : -1)
        .all();
    },
    async appendCorrection(input) {
      await database.insert(componentStateCorrections).values(input);
    },
    async appendCorrectionAudit(input) {
      await binding.prepare(`INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, reason, payload_json, created_at, updated_at) VALUES (?, 'component-state-history', ?, 'corrected', ?, ?, ?, ?, ?)`)
        .bind(input.id, input.historyId, input.operatorId, input.reason, input.payloadJson, input.createdAt, input.updatedAt).run();
    },
    async replaceStandingClaim(input) {
      const expected = input.policy?.revision;
      const guard = expected === undefined ? "" : ` AND ${standingClaimRevision} = ? AND ${activePublishingOperatorSql} AND NOT EXISTS(SELECT 1 FROM lamp_publication_policy_floor WHERE id=1)`;
      const event = binding.prepare(`INSERT INTO component_claim_events (id, component_id, cause_type, cause_id, state, changed_at, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? FROM components c WHERE c.id = ?${guard} RETURNING id`)
        .bind(input.event.id, input.event.componentId, input.event.causeType, input.event.causeId, input.event.state,
          input.event.changedAt, input.event.createdAt, input.event.updatedAt, input.componentId, ...(expected === undefined ? [] : [expected, input.operatorId]));
      const accepted = "EXISTS (SELECT 1 FROM component_claim_events WHERE id = ?)";
      const audit = input.state === null
        ? binding.prepare(`INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, payload_json, created_at, updated_at)
            SELECT ?, 'component-standing-claim', component_id, 'deleted', ?, json_object('state', state), ?, ?
            FROM component_standing_claims WHERE component_id = ? AND ${accepted}`)
          .bind(createUlid(), input.operatorId, input.updatedAt, input.updatedAt, input.componentId, input.event.id)
        : null;
      const claim = input.state
        ? binding.prepare(`INSERT INTO component_standing_claims (id, component_id, state, operator_id, created_at, updated_at)
            SELECT ?, ?, ?, ?, ?, ? WHERE ${accepted}
            ON CONFLICT(component_id) DO UPDATE SET state = excluded.state, operator_id = excluded.operator_id, updated_at = excluded.updated_at`)
          .bind(input.id, input.componentId, input.state, input.operatorId, input.createdAt, input.updatedAt, input.event.id)
        : binding.prepare(`DELETE FROM component_standing_claims WHERE component_id = ? AND ${accepted}`).bind(input.componentId, input.event.id);
      const history = createUlid();
      const transition = currentStateHistoryStatement(binding, {
        id: history, componentId: input.componentId, cause: { type: "standing-claim", id: null, operatorId: input.operatorId },
        changedAt: input.updatedAt, createdAt: input.createdAt, updatedAt: input.updatedAt,
      }, input.event.id);
      const ceiling = input.policy ? [binding.prepare(`SELECT CASE WHEN (
        (SELECT count(*) FROM notification_delivery_records WHERE component_event_id = ?)
        + (SELECT count(*) FROM channel_subscriber_events WHERE event_id = ? AND kind = 'component')
      ) <= ? THEN 1 ELSE json('Agent recipient scope changed') END`).bind(history, history, input.policy.recipientLimit)] : [];
      const claimStatements = [event, ...(audit ? [audit] : []), claim];
      const results = await binding.batch<StateTransition>([
        ...claimStatements, transition,
        ...componentNotificationStatements(binding, history, input.updatedAt, !input.policy), ...ceiling,
      ]);
      return { changed: results[0].results.length === 1, transition: results[claimStatements.length].results[0] ?? null };
    },
    async insertGroup(input) {
      await database.insert(componentGroups).values(input);
    },
    async updateGroup(groupId, input) {
      // A name edit must not read and rewrite a position that can move meanwhile.
      if (input.displayOrder === undefined) {
        const result = await database.update(componentGroups).set({ name: input.name, updatedAt: input.updatedAt }).where(eq(componentGroups.id, groupId)).returning({ id: componentGroups.id });
        return result.length > 0;
      }
      const current = await database.select().from(componentGroups).where(eq(componentGroups.id, groupId)).get();
      if (!current) return false;
      const displaced = current.displayOrder === input.displayOrder
        ? null
        : await database.select().from(componentGroups).where(eq(componentGroups.displayOrder, input.displayOrder)).get();
      if (!displaced) {
        const result = await database.update(componentGroups).set(input).where(eq(componentGroups.id, groupId)).returning({ id: componentGroups.id });
        return result.length > 0;
      }

      // `display_order` is unique. Free the target's old position before
      // moving the occupied position into it, so an operator can set a group
      // order to any currently visible value without a transient constraint
      // failure. D1 executes its batch atomically.
      await binding.batch([
        binding.prepare("UPDATE component_groups SET display_order = ?, updated_at = ? WHERE id = ?").bind(-1, input.updatedAt, current.id),
        binding.prepare("UPDATE component_groups SET display_order = ?, updated_at = ? WHERE id = ?").bind(current.displayOrder, input.updatedAt, displaced.id),
        binding.prepare("UPDATE component_groups SET name = ?, display_order = ?, updated_at = ? WHERE id = ?").bind(input.name, input.displayOrder, input.updatedAt, current.id),
      ]);
      return true;
    },
    async deleteGroup(groupId, operatorId) {
      const [, deleted] = await binding.batch<{ id: string }>([
        deletionAudit(binding, "component-group", groupId, operatorId, new Date().toISOString()),
        binding.prepare("DELETE FROM component_groups WHERE id = ? RETURNING id").bind(groupId),
      ]);
      return deleted.results.length > 0;
    },
    async insertComponent(input, initialState) {
      await binding.batch([
        binding.prepare(`INSERT INTO components (id,group_id,name,description,region,internal,only_show_if_degraded,uptime_start_date,display_order,page_order,note,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .bind(input.id, input.groupId, input.name, input.description, input.region ?? null, input.internal ? 1 : 0, input.onlyShowIfDegraded ? 1 : 0, input.uptimeStartDate ?? null, input.displayOrder, input.groupId === null ? input.pageOrder ?? null : null, input.note, input.createdAt, input.updatedAt),
        binding.prepare(`INSERT INTO component_claim_events (id,component_id,cause_type,cause_id,state,changed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`)
          .bind(initialState.event.id, initialState.event.componentId, initialState.event.causeType, initialState.event.causeId, initialState.event.state, initialState.event.changedAt, initialState.event.createdAt, initialState.event.updatedAt),
        binding.prepare(`INSERT INTO component_state_history (id,component_id,previous_state,new_state,cause_type,cause_id,operator_id,changed_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)`)
          .bind(initialState.history.id, initialState.history.componentId, initialState.history.previousState, initialState.history.newState, initialState.history.cause.type, initialState.history.cause.id, initialState.history.cause.operatorId, initialState.history.changedAt, initialState.history.createdAt, initialState.history.updatedAt),
      ]);
    },
    async updateComponent(componentId, input, agentEdit) {
      // Drizzle omits undefined fields: an edit without an explicit order leaves
      // display_order untouched in the UPDATE itself, even across concurrent moves.
      const result = await database.update(components).set({ ...input, pageOrder: input.groupId === null ? input.pageOrder : null }).where(and(
        eq(components.id, componentId),
        // Customers see every edit but one that leaves a hidden component hidden, so the rest need the current publication policy.
        agentEdit === undefined ? undefined : sql`${components.id} IN (SELECT c.id FROM components c WHERE c.id = ${componentId} AND ${sql.raw(standingClaimRevision)} = ${agentEdit.revision}
          AND ((c.internal = 1 AND ${Number(input.internal)} = 1) OR ${sql.raw(beforePublicationPolicy)}))
          AND EXISTS (SELECT 1 FROM oa_operators WHERE id = ${agentEdit.operatorId} AND status = 'active' AND role IN ('owner', 'admin'))`,
      )).returning({ id: components.id });
      return result.length > 0;
    },
    async deleteComponent(componentId, operatorId) {
      const [, deleted] = await binding.batch<{ id: string }>([
        deletionAudit(binding, "component", componentId, operatorId, new Date().toISOString()),
        binding.prepare("DELETE FROM components WHERE id = ? RETURNING id").bind(componentId),
      ]);
      return deleted.results.length > 0;
    },
  };
}
