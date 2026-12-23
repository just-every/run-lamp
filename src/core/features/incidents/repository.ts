import { sendTextsForUpdate } from "./agent-publication.repository";
import { rewordPublishedUpdate, type RewordResult } from "./published-update.repository";
import type { PublishedUpdateWording } from "../../shared/schemas";
import { resolvePageSelection } from "../page-settings/status-page.repository";
import { activePublishingOperatorSql, createOperatorRolesRepository } from '../operators/roles.repository';
import { projectIncidentUpdateWording } from "../statuspage-import/imported-update.repository";
import { publishes } from '../operators/permissions';
import { createCommunicationOwnerRepository } from "./communication-owner.repository";
import { knownIncidentStart } from "./incident-start.repository";
import { enteredAsHistorySql } from "./retroactive";
import { createUlid } from "../../shared/ids";
import { createIncidentTemplateRepository } from "./template-repository";
import type { IncidentTemplateRecord, IncidentTemplateComponentRecord } from "./template-repository";
export type { IncidentTemplateRecord, IncidentTemplateComponentRecord } from "./template-repository";
import { assignIncidentPages, publishIncidentDraft } from "./publication-repository";
import { loadRecoverySnapshot, type RecoverySnapshot } from "./recovery-repository";
import type { RecoveryCheck } from "../brief/recovery-check";
import { previewComponentChange } from "./component-change-repository";
import { listIncidentPage, type IncidentPageQuery } from "./page-repository";
import { listIncidentRelations, publishingDraft } from "./list-relations";
import { activeIncidentGuard, attachClaimStatements, writeClaimBatch, type AttachedIncidentComponent } from "./component-claims";
import type { UpdateChannel } from "../../shared/domain";
import { and, desc, eq, isNull } from "drizzle-orm";

import { createDatabase } from "../../platform/db/client";
import type { ComponentState } from "../../shared/domain";
import type { EffectGuard } from "../../../../modules/agent-door/effect-types.ts";
import { requireGuard } from "../../agent-door/draft-evidence";
import { allocateReference, peekReference, referenceAllocationStatements } from "../../shared/references/repository";
import type { ComponentClaimEventInput, ComponentStateHistoryInput } from "../components";
import {
  incidentComponents,
  incidentDrafts,
  incidentInternalNotes,
  incidents,
  incidentUpdates,
} from "../../shared/schema";

export type StoredIncident = typeof incidents.$inferSelect;
export type StoredIncidentComponent = typeof incidentComponents.$inferSelect;
export type StoredIncidentDraft = typeof incidentDrafts.$inferSelect;
export type StoredIncidentUpdate = typeof incidentUpdates.$inferSelect;

export type PublishingDraft = StoredIncidentDraft & {
  agentPreparation?: import("./promise-draft").AgentDraftPreparation | null;
  scheduledPublishAt: string | null;
  scheduledChannels: Array<UpdateChannel>;
  scheduledPagePaths: string[] | null;
  reviewedByOperatorId: string | null;
  reviewedAt: string | null;
  correctsUpdateId: string | null;
};

export interface IncidentPublishRecord {
  agentPublication?: {
    draftUpdatedAt: string;
    reviewedAt: string | null;
    reviewedByOperatorId: string | null;
    correctsUpdateId: string | null;
    components: StoredIncidentComponent[];
    updateCount: number;
    recipientLimit: number;
  };
  automation?: import("../intake/rule-schema").RuleAutomationPublication;
  /** The channels a person chose. Those who follow component changes hear of this one through no other. */
  componentChannels?: UpdateChannel[];
  id: string;
  incidentId: string;
  firstPublication: boolean;
  /** What customers read as the start, once this update is published. */
  openedAt: string;
  publicHidden: boolean;
  pagePaths: string[];
  lifecycle: string;
  affectedAudience: string;
  customerImpact: string;
  whatStillWorks: string;
  details: string;
  nextUpdateAt: string | null;
  publishedAt: string;
  isRetroactive: boolean;
  authorOperatorId: string;
  correctsUpdateId: string | null;
  peakImpact: ComponentState;
  createdAt: string;
  updatedAt: string;
  components: StoredIncidentComponent[];
  baselineComponents: StoredIncidentComponent[];
  stagedChanges: import("../../shared/incident-component-changes").StagedIncidentComponent[];
  componentChanges: import("../../shared/incident-component-changes").PublishedIncidentComponentChange[];
  componentSnapshot: import("../../shared/incident-component-changes").PublishedIncidentComponentChange[];
  claimEventCounts?: Record<string, number>;
  claimEvents: ComponentClaimEventInput[];
  historyEntries: ComponentStateHistoryInput[];
  recovery?: { snapshot: string; result: RecoveryCheck; overrideReason: string | null };
}

export interface PrivateIncidentDraft {
  incidentId: string;
  title: string;
  id: string;
  updatedAt: string;
  customerImpact: string;
  lifecycle: StoredIncidentDraft["lifecycle"];
  nextUpdateAt: string | null;
}

export interface DraftDiscardCondition {
  effectGuard?: EffectGuard;
  id: string;
  updatedAt: string;
}

export interface IncidentRepository {
  canPublish(operator: string): Promise<boolean>;
  communicationOwners: ReturnType<typeof createCommunicationOwnerRepository>;
  previewComponentChange(incidentId: string, componentId: string): Promise<{ remainingStates: ComponentState[]; emailRecipients: number; webhookRecipients: number }>;
  attachComponent(claim: AttachedIncidentComponent, recipients: D1PreparedStatement[]): Promise<void>;
  detachComponent(incidentId: string, componentId: string, timestamp: string, eventId: string, operatorId: string): Promise<void>;
  listIncidents(): Promise<StoredIncident[]>;
  listPage(query: IncidentPageQuery): ReturnType<typeof listIncidentPage>;
  listRelations(incidentIds?: string[]): ReturnType<typeof listIncidentRelations>;
  findIncident(incidentId: string): Promise<StoredIncident | null>;
  isPublic(incidentId: string): Promise<boolean>;
  hasPublished(incidentId: string): Promise<boolean>;
  knownStart(incidentId: string): Promise<string | null>;
  validatePagePaths(pagePaths: string[]): Promise<void>;
  listPagePaths(incidentId: string): Promise<string[]>;
  privateClaimStateAt(incidentId: string, componentId: string, publishedAt: string): Promise<ComponentState | null>;
  loadRecoverySnapshot(incidentId: string): Promise<RecoverySnapshot | null>;
  listComponents(incidentId: string): Promise<StoredIncidentComponent[]>;
  committedUpdate(incidentId: string, updateId: string): Promise<StoredIncidentUpdate | null>;
  textLatestUpdate(input: Parameters<typeof sendTextsForUpdate>[1], texts: D1PreparedStatement[]): Promise<boolean>;
  rewordUpdate(incidentId: string, updateId: string, expectedVersion: string, wording: PublishedUpdateWording, operatorId: string): Promise<RewordResult>;
  listUpdates(incidentId: string): Promise<StoredIncidentUpdate[]>;
  findPublishingDraft(incidentId: string): Promise<PublishingDraft | null>;
  claimEventCounts(componentIds: string[]): Promise<Record<string, number>>;
  findPeakImpact(incidentId: string): Promise<ComponentState | null>;
  enteredAsHistory(incidentId: string): Promise<boolean>;
  listInternalNotes(incidentId: string): Promise<Array<typeof incidentInternalNotes.$inferSelect>>;
  addInternalNote(input: typeof incidentInternalNotes.$inferInsert): Promise<void>;
  create(input: Omit<typeof incidents.$inferInsert, "reference">, components: Array<typeof incidentComponents.$inferInsert>, draft: typeof incidentDrafts.$inferInsert, pagePaths: string[], agentDraft?: boolean, preparation?: {reference:string;guard:EffectGuard;componentSnapshot:string}): Promise<string>;
  nextReference(): Promise<string>;
  upsertDraft(input: typeof incidentDrafts.$inferInsert & { correctsUpdateId?: string | null }, expectedVersion: string, agentDraft?: boolean | EffectGuard, title?: string): Promise<void>;
  scheduleDraft(incidentId: string, scheduledPublishAt: string | null, channels: Array<UpdateChannel>, updatedAt: string, expectedVersion: string, replacementDraftId: string, pagePaths: string[]): Promise<boolean>;
  reviewDraft(incidentId: string, reviewerOperatorId: string, reviewedAt: string, expectedVersion: string): Promise<boolean>;
  setDraftCorrection(incidentId: string, correctsUpdateId: string, updatedAt: string, expectedVersion: string): Promise<boolean>;
  listDueScheduledDrafts(now: string): Promise<PublishingDraft[]>;
  publishDraft(input: IncidentPublishRecord, recipientStatements: D1PreparedStatement[], observeGeneration: boolean): Promise<number | null>;
  findPrivateDraft(incidentId: string, operatorId: string, guard?: EffectGuard): Promise<PrivateIncidentDraft | null>;
  softDelete(incidentId: string, reason: string, operatorId: string, deletedAt: string, auditId: string, claimEvents: ComponentClaimEventInput[], discard?: DraftDiscardCondition): Promise<boolean>;
  listTemplates(): Promise<Array<IncidentTemplateRecord & { components: IncidentTemplateComponentRecord[] }>>;
  saveTemplate(input: IncidentTemplateRecord, components: IncidentTemplateComponentRecord[]): Promise<void>;
  updateTemplate(input: IncidentTemplateRecord, components: IncidentTemplateComponentRecord[] | undefined, operatorId: string): Promise<void>;
  findTemplate(templateId: string): Promise<(IncidentTemplateRecord & { components: IncidentTemplateComponentRecord[] }) | null>;
  applyTemplate(incidentId: string, draft: StoredIncidentDraft, expectedVersion: string): Promise<void>;
}

export class DraftConflictError extends Error {
  constructor(message = "This draft changed in another tab. Reload to continue with the saved update.") { super(message); }
}

const activeDrafter = `EXISTS(SELECT 1 FROM oa_operators o LEFT JOIN operator_roles r ON r.operator_id = o.id
  WHERE o.id = ? AND o.status = 'active' AND (o.role IN ('owner', 'admin') OR (o.role = 'member' AND r.role IN ('communicator', 'responder'))))`;

/** A reminder draft still in Lamp's own words. Saving it makes the words a person's. Reviewing or scheduling it does not. */
export const preparationSql = (draft: string) => `EXISTS (SELECT 1 FROM incident_agent_draft_preparations WHERE draft_id=${draft}.id AND active=1)`;
/** Lamp's own reminder draft that nobody has edited, reviewed or scheduled. */
export const untouchedPreparationSql = (draft: string) => `(${draft}.updated_at=${draft}.created_at AND ${draft}.scheduled_publish_at IS NULL
  AND ${preparationSql(draft)})`;

/** Rename a never-published incident with the draft write that reviewed it. The new draft's
 * ID exists only if that write was accepted, and the audit entry keeps the earlier title. */
function retitleDraftStatements(binding: D1Database, draft: typeof incidentDrafts.$inferInsert, title: string) {
  const saved = `id=? AND title<>? AND deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM incident_drafts WHERE id=? AND incident_id=incidents.id)
    AND NOT EXISTS (SELECT 1 FROM incident_updates WHERE incident_id=incidents.id)`;
  const values = [draft.incidentId, title, draft.id];
  return [
    binding.prepare(`INSERT INTO audit_entries (id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at)
      SELECT ?,'incident',id,'retitled',?,json_object('previousTitle',title,'title',?),?,? FROM incidents WHERE ${saved}`)
      .bind(createUlid(), draft.authorOperatorId, title, draft.updatedAt, draft.updatedAt, ...values),
    binding.prepare(`UPDATE incidents SET title=?,updated_at=? WHERE ${saved}`).bind(title, draft.updatedAt, ...values),
  ];
}

export function createIncidentRepository(binding: D1Database): IncidentRepository {
  const database = createDatabase(binding);
  const asPublishingDraft = publishingDraft;

  return {
    communicationOwners: createCommunicationOwnerRepository(binding),
    loadRecoverySnapshot: (incidentId) => loadRecoverySnapshot(binding, incidentId),
    listPage: (query) => listIncidentPage(binding, query),
    listRelations: (incidentIds) => listIncidentRelations(binding, incidentIds),
    previewComponentChange: (incidentId, componentId) => previewComponentChange(binding, incidentId, componentId),
    validatePagePaths: (pagePaths) => resolvePageSelection(binding, pagePaths),
    async isPublic(incidentId) {
      return Boolean(await binding.prepare("SELECT 1 FROM incidents WHERE id = ? AND public_hidden = 0").bind(incidentId).first());
    },
    async hasPublished(incidentId) {
      return Boolean(await binding.prepare("SELECT 1 FROM incident_updates WHERE incident_id = ? LIMIT 1").bind(incidentId).first());
    },
    knownStart: (incidentId) => knownIncidentStart(binding, incidentId),
    async listPagePaths(incidentId) {
      const { results } = await binding.prepare("SELECT page_path AS path FROM incident_status_pages WHERE incident_id = ? ORDER BY page_path").bind(incidentId).all<{ path: string }>();
      return results.map(row => row.path);
    },
    async privateClaimStateAt(incidentId, componentId, publishedAt) {
      const row = await binding.prepare("SELECT json_extract(claim.value, '$.newState') AS state FROM incident_updates u, json_each(u.component_snapshot_json) claim WHERE u.incident_id = ? AND u.published_at <= ? AND json_extract(claim.value, '$.componentId') = ? ORDER BY u.published_at DESC, u.created_at DESC, u.id DESC LIMIT 1")
        .bind(incidentId, publishedAt, componentId).first<{ state: ComponentState }>();
      return row?.state ?? null;
    },
    async attachComponent(claim, recipients) {
      await writeClaimBatch(binding, [
        activeIncidentGuard(binding, claim.incidentId),
        ...attachClaimStatements(binding, claim), ...recipients,
      ]);
    },
    async detachComponent(incidentId, componentId, timestamp, eventId, operatorId) {
      await writeClaimBatch(binding, [
        activeIncidentGuard(binding, incidentId),
        binding.prepare(`SELECT CASE WHEN EXISTS (SELECT 1 FROM incident_components WHERE incident_id = ? AND component_id = ?) THEN 1 ELSE json('Component is not attached') END`).bind(incidentId,componentId),
        binding.prepare(`INSERT INTO component_claim_events (id,component_id,cause_type,cause_id,state,changed_at,created_at,updated_at)
          SELECT ?,component_id,'incident',incident_id,NULL,?,?,? FROM incident_components WHERE incident_id = ? AND component_id = ? AND published_at IS NOT NULL AND EXISTS (SELECT 1 FROM incidents WHERE id = incident_components.incident_id AND public_hidden = 0)`).bind(eventId,timestamp,timestamp,timestamp,incidentId,componentId),
        binding.prepare(`INSERT INTO audit_entries (id,entity_type,entity_id,action,operator_id,payload_json,created_at,updated_at)
          SELECT ?, 'incident-component', id, 'deleted', ?, json_object('incidentId', incident_id, 'componentId', component_id), ?, ? FROM incident_components WHERE incident_id = ? AND component_id = ?`)
          .bind(createUlid(), operatorId, timestamp, timestamp, incidentId, componentId),
        binding.prepare(`DELETE FROM incident_components WHERE incident_id = ? AND component_id = ?`).bind(incidentId,componentId),
      ]);
    },
    async listIncidents() {
      return database.select().from(incidents).where(isNull(incidents.deletedAt)).orderBy(desc(incidents.openedAt)).all();
    },
    async findIncident(incidentId) {
      const incident = await database.select().from(incidents).where(and(eq(incidents.id, incidentId), isNull(incidents.deletedAt))).get();
      return incident ?? null;
    },
    async listComponents(incidentId) {
      return database.select().from(incidentComponents).where(eq(incidentComponents.incidentId, incidentId)).all();
    },
    async committedUpdate(incidentId, updateId) {
      return await database.select().from(incidentUpdates).where(and(eq(incidentUpdates.id, updateId), eq(incidentUpdates.incidentId, incidentId))).get() ?? null;
    },
    textLatestUpdate: (input, texts) => sendTextsForUpdate(binding, input, texts),
    rewordUpdate: (...args) => rewordPublishedUpdate(binding, ...args),
    async listUpdates(incidentId) {
      const updates = await database.select().from(incidentUpdates).where(eq(incidentUpdates.incidentId, incidentId)).orderBy(desc(incidentUpdates.publishedAt)).all();
      return projectIncidentUpdateWording(binding, updates);
    },
    async findPublishingDraft(incidentId) {
      const row = await binding.prepare(`SELECT id, incident_id AS incidentId, lifecycle, affected_audience AS affectedAudience, customer_impact AS customerImpact, what_still_works AS whatStillWorks, details, next_update_at AS nextUpdateAt, author_operator_id AS authorOperatorId, created_at AS createdAt, updated_at AS updatedAt, scheduled_publish_at AS scheduledPublishAt, scheduled_channels_json AS scheduledChannelsJson, page_paths AS pagePaths, reviewed_by_operator_id AS reviewedByOperatorId, reviewed_at AS reviewedAt, corrects_update_id AS correctsUpdateId, component_changes_json AS componentChangesJson, (SELECT preparation_json FROM incident_agent_draft_preparations WHERE draft_id=incident_drafts.id AND active=1) AS agentPreparationJson FROM incident_drafts WHERE incident_id = ?`).bind(incidentId).first<import("./list-relations").DraftRow>();
      return asPublishingDraft(row);
    },
    async claimEventCounts(componentIds) {
      const counts = await Promise.all(componentIds.map(async id => [id, (await binding.prepare("SELECT count(*) AS count FROM component_claim_events WHERE component_id = ?").bind(id).first<{ count: number }>())!.count] as const));
      return Object.fromEntries(counts);
    },
    async findPeakImpact(incidentId) {
      const result = await binding.prepare(`SELECT peak_impact AS peakImpact FROM incidents WHERE id = ?`).bind(incidentId).first<{ peakImpact: ComponentState | null }>();
      return result?.peakImpact ?? null;
    },
    async enteredAsHistory(incidentId) {
      // An import marks every carried update retroactive so that history stays silent. The incident itself was
      // announced as it happened, by the page it came from, so its next live update is news here.
      const result = await binding.prepare(`SELECT ${enteredAsHistorySql("?1")}
        AND NOT EXISTS(SELECT 1 FROM statuspage_import_targets WHERE kind = 'incident' AND id = ?1)
        AND NOT EXISTS(SELECT 1 FROM incidents WHERE id = ?1 AND statuspage_id IS NOT NULL) AS enteredAsHistory`).bind(incidentId).first<{ enteredAsHistory: number }>();
      return result?.enteredAsHistory === 1;
    },
    async listInternalNotes(incidentId) {
      return database.select().from(incidentInternalNotes).where(eq(incidentInternalNotes.incidentId, incidentId)).orderBy(desc(incidentInternalNotes.createdAt)).all();
    },
    async addInternalNote(input) {
      await database.insert(incidentInternalNotes).values(input);
    },
    async create(input, attached, draft, pagePaths, agentDraft, preparation) {
      const reference = preparation?.reference ?? await allocateReference(binding, "INC");
      await binding.batch([
        ...(preparation ? [
          requireGuard(binding, preparation.guard),
          ...referenceAllocationStatements(binding, "INC"),
          requireGuard(binding, {sql: "EXISTS(SELECT 1 FROM reference_counters WHERE namespace='INC' AND 'INC-'||last_number=?) AND changes()=1",values:[reference]}),
        ] : []),
        ...(agentDraft ? [binding.prepare(`SELECT CASE WHEN ${activeDrafter} THEN 1 ELSE json('Draft authority changed') END`).bind(draft.authorOperatorId)] : []),
        binding.prepare(`INSERT INTO incidents (id,reference,title,lifecycle,opened_at,resolved_at,created_by_operator_id,deleted_at,deletion_reason,created_at,updated_at,public_hidden) VALUES (?,?,?,'Investigating',?,NULL,?,NULL,NULL,?,?,?)`).bind(input.id, reference, input.title, input.openedAt, input.createdByOperatorId, input.createdAt, input.updatedAt, Number(input.publicHidden ?? false)),
        ...assignIncidentPages(binding, input.id, pagePaths),
        ...attached.map((component) => binding.prepare(`INSERT INTO incident_components (id,incident_id,component_id,component_name,state,relationship,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`).bind(component.id, component.incidentId, component.componentId, component.componentName, component.state, component.relationship, component.createdAt, component.updatedAt)),
        binding.prepare(`INSERT INTO incident_drafts (id,incident_id,lifecycle,affected_audience,customer_impact,what_still_works,details,next_update_at,author_operator_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(draft.id, draft.incidentId, draft.lifecycle, draft.affectedAudience, draft.customerImpact, draft.whatStillWorks, draft.details, draft.nextUpdateAt ?? null, draft.authorOperatorId, draft.createdAt, draft.updatedAt),
      ]);
      return reference;
    },
    nextReference: () => peekReference(binding, "INC"),
    async upsertDraft(input, expectedVersion, agentDraft, title) {
      const [draftId, count] = expectedVersion.split(":");
      const guard = typeof agentDraft === "object" ? agentDraft : undefined;
      const mutation = binding.prepare(`INSERT INTO incident_drafts (id,incident_id,lifecycle,affected_audience,customer_impact,what_still_works,details,next_update_at,author_operator_id,created_at,updated_at,component_changes_json,corrects_update_id)
        SELECT ?,?,?,?,?,?,?,?,?,?,?,?,? WHERE
        COALESCE((SELECT id FROM incident_drafts WHERE incident_id = ?), '-') = ?
        AND (SELECT count(*) FROM incident_updates WHERE incident_id = ?) = ?
        AND EXISTS (SELECT 1 FROM incidents WHERE id = ? AND deleted_at IS NULL)
        ${agentDraft ? `AND ${activeDrafter}
          AND NOT EXISTS (SELECT 1 FROM incident_drafts WHERE incident_id=? AND (scheduled_publish_at IS NOT NULL OR ((author_operator_id IS NOT ? OR ${preparationSql("incident_drafts")}) AND NOT ${untouchedPreparationSql("incident_drafts")})))` : ""}
        ${guard ? `AND (${guard.sql})` : ""}
        ON CONFLICT(incident_id) DO UPDATE SET id=excluded.id,lifecycle=excluded.lifecycle,affected_audience=excluded.affected_audience,customer_impact=excluded.customer_impact,what_still_works=excluded.what_still_works,details=excluded.details,next_update_at=excluded.next_update_at,author_operator_id=excluded.author_operator_id,updated_at=excluded.updated_at,scheduled_publish_at=NULL,scheduled_channels_json=NULL,reviewed_by_operator_id=NULL,reviewed_at=NULL,corrects_update_id=excluded.corrects_update_id,component_changes_json=excluded.component_changes_json RETURNING id`)
        .bind(input.id,input.incidentId,input.lifecycle,input.affectedAudience,input.customerImpact,input.whatStillWorks,input.details,input.nextUpdateAt,input.authorOperatorId,input.createdAt,input.updatedAt,JSON.stringify(input.componentChanges ?? []),input.correctsUpdateId ?? null,input.incidentId,draftId,input.incidentId,Number(count),input.incidentId,...(agentDraft ? [input.authorOperatorId,input.incidentId,input.authorOperatorId] : []),...(guard?.values ?? []));
      const [result] = await binding.batch([
        mutation,
        binding.prepare(`UPDATE incident_agent_draft_preparations SET active=0 WHERE incident_id=? AND changes()=1`).bind(input.incidentId),
        ...(title === undefined ? [] : retitleDraftStatements(binding, input, title)),
      ]);
      if (!result.results.length) throw new DraftConflictError();
    },
    async scheduleDraft(incidentId, scheduledPublishAt, channels, updatedAt, expectedVersion, replacementDraftId, pagePaths) {
      const [draftId, count] = expectedVersion.split(":");
      return Boolean(await binding.prepare(`UPDATE incident_drafts SET id = ?, scheduled_publish_at = ?, scheduled_channels_json = ?, page_paths = ?, updated_at = ?
        WHERE incident_id = ? AND id = ? AND (SELECT count(*) FROM incident_updates WHERE incident_id = ?) = ? RETURNING id`)
        .bind(replacementDraftId, scheduledPublishAt, JSON.stringify(channels), JSON.stringify(pagePaths), updatedAt, incidentId, draftId, incidentId, Number(count)).first());
    },
    async reviewDraft(incidentId, reviewerOperatorId, reviewedAt, expectedVersion) {
      const [draftId, count] = expectedVersion.split(":");
      return Boolean(await binding.prepare(`UPDATE incident_drafts SET reviewed_by_operator_id = ?, reviewed_at = ?, updated_at = ? WHERE incident_id = ? AND id = ? AND (SELECT count(*) FROM incident_updates WHERE incident_id = ?) = ? AND author_operator_id <> ? RETURNING id`)
        .bind(reviewerOperatorId, reviewedAt, reviewedAt, incidentId, draftId, incidentId, Number(count), reviewerOperatorId).first<{ id: string }>());
    },
    async setDraftCorrection(incidentId, correctsUpdateId, updatedAt, expectedVersion) {
      const [draftId, count] = expectedVersion.split(":");
      return Boolean(await binding.prepare(`UPDATE incident_drafts SET corrects_update_id = ?, updated_at = ? WHERE incident_id = ? AND id = ? AND (SELECT count(*) FROM incident_updates WHERE incident_id = ?) = ? AND EXISTS (SELECT 1 FROM incident_updates WHERE id = ? AND incident_id = ?) RETURNING id`)
        .bind(correctsUpdateId, updatedAt, incidentId, draftId, incidentId, Number(count), correctsUpdateId, incidentId).first<{ id: string }>());
    },
    async listDueScheduledDrafts(now) {
      const rows = await binding.prepare(`SELECT id, incident_id AS incidentId, lifecycle, affected_audience AS affectedAudience, customer_impact AS customerImpact, what_still_works AS whatStillWorks, details, next_update_at AS nextUpdateAt, author_operator_id AS authorOperatorId, created_at AS createdAt, updated_at AS updatedAt, scheduled_publish_at AS scheduledPublishAt, scheduled_channels_json AS scheduledChannelsJson, page_paths AS pagePaths, reviewed_by_operator_id AS reviewedByOperatorId, reviewed_at AS reviewedAt, corrects_update_id AS correctsUpdateId, component_changes_json AS componentChangesJson FROM incident_drafts WHERE scheduled_publish_at IS NOT NULL AND scheduled_publish_at <= ?`).bind(now).all<import("./list-relations").DraftRow>();
      return rows.results.flatMap((row) => {
        const draft = asPublishingDraft(row);
        return draft ? [draft] : [];
      });
    },
    async publishDraft(input, recipientStatements, observeGeneration) {
      try { return await publishIncidentDraft(binding, input, recipientStatements, observeGeneration); }
      catch (cause) {
        if (cause instanceof Error && (cause.message.includes("malformed JSON") || /NOT NULL constraint failed: incident_updates.id/.test(cause.message))) throw new DraftConflictError("The draft or affected components changed. Reload and review before publishing.");
        throw cause;
      }
    },
    async findPrivateDraft(incidentId, operatorId, guard) {
      return binding.prepare(`SELECT i.id AS incidentId, i.title, d.id, d.updated_at AS updatedAt,
        d.customer_impact AS customerImpact, d.lifecycle, d.next_update_at AS nextUpdateAt
        FROM incidents i JOIN incident_drafts d ON d.incident_id = i.id
        WHERE i.id = ? AND i.deleted_at IS NULL AND i.public_hidden = 1
          AND i.created_by_operator_id = ? AND d.author_operator_id = ? AND d.scheduled_publish_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM incident_updates WHERE incident_id = i.id)
          AND ${activeDrafter} ${guard ? `AND (${guard.sql})` : ""}`)
        .bind(incidentId, operatorId, operatorId, operatorId, ...(guard?.values ?? [])).first<PrivateIncidentDraft>();
    },
    async softDelete(incidentId, reason, operatorId, deletedAt, auditId, claimEvents, discard) {
      const draftGuard = `AND public_hidden = 1 AND created_by_operator_id = ?
        AND NOT EXISTS (SELECT 1 FROM incident_updates WHERE incident_id = incidents.id)
        AND EXISTS (SELECT 1 FROM incident_drafts WHERE incident_id = incidents.id AND id = ?
          AND updated_at = ? AND author_operator_id = ? AND scheduled_publish_at IS NULL)
        AND ${activePublishingOperatorSql} ${discard?.effectGuard ? `AND (${discard.effectGuard.sql})` : ""}`;
      const mutation = binding.prepare(`UPDATE incidents SET deleted_at = ?, deletion_reason = ?, updated_at = ?
        WHERE id = ? AND deleted_at IS NULL ${discard ? draftGuard : ""}`)
        .bind(deletedAt, reason, deletedAt, incidentId, ...(discard ? [operatorId, discard.id, discard.updatedAt, operatorId, operatorId, ...(discard.effectGuard?.values ?? [])] : []));
      const audit = binding.prepare(`INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, reason, payload_json, created_at, updated_at)
        SELECT ?, 'incident', ?, 'deleted', ?, ?, '{}', ?, ? WHERE changes() = 1`).bind(auditId, incidentId, operatorId, reason, deletedAt, deletedAt);
      const releases = claimEvents.map((event) => binding.prepare(`INSERT INTO component_claim_events (id, component_id, cause_type, cause_id, state, changed_at, created_at, updated_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM audit_entries WHERE id = ?) AND EXISTS (SELECT 1 FROM incidents WHERE id = ? AND public_hidden = 0)`)
        .bind(event.id, event.componentId, event.causeType, event.causeId, event.state, event.changedAt, event.createdAt, event.updatedAt, auditId, incidentId));
      const results = await binding.batch([mutation, audit, ...releases]);
      return results[1]?.meta.changes === 1;
    },
    async canPublish(operator: string) { const role = await createOperatorRolesRepository(binding).role(operator); return role !== null && publishes(role); },
    ...createIncidentTemplateRepository(binding),
    async applyTemplate(incidentId, draft, expectedVersion) {
      if (draft.incidentId !== incidentId) throw new Error("Template draft does not belong to this incident.");
      await this.upsertDraft(draft, expectedVersion);
    },
  };
}
