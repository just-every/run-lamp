import type { IncidentPageQuery } from "./page-repository";
import type { CommunicationOwnership } from "./communication-owner.repository";
import { incidentImpact, type IncidentImpact } from "../../shared/incident-impact";
import { renderNotificationUpdate } from "../../shared/update-renderer";
import { createIncidentTemplateService, type IncidentTemplateService } from "./template-service";
export type { IncidentTemplateInput } from "./template-schema";
import { stageComponentChoices, publicationComponents, componentChangeRecord } from "./component-staging";
import type { IncidentComponentChoice, IncidentClaimState, PublishedIncidentComponentChange } from "../../shared/incident-component-changes";
import type { UpdateChannel } from "../../shared/domain";
import { mostSevereState, type ComponentState } from "../../shared/domain";
import { createUlid, nowIso } from "../../shared/ids";
import type { IncidentDraftInput, IncidentFirstUpdateInput } from "../../shared/schemas";
import type { LampEventDispatcher } from "../../api/extensions";
import type { ComponentClaimEventInput, ComponentsService, ComponentStateHistoryInput } from "../components";
import { renderIncidentUpdate, type IncidentUpdateRenderInput, type RenderedIncidentUpdate } from "./renderer";
import { defaultUpdateDuePolicy, defaultUpdateReviewPolicy, type UpdateDuePolicy, type UpdateReviewPolicy } from "./policies";
import { updateDueState } from "./reminders";
import { DraftConflictError } from "./repository";
import { RepeatedResolutionError, repeatedResolution } from "./repeated-resolution";
import { checkRecovery, RecoveryCheckError, type RecoveryCheck } from "../brief/recovery-check";
import type { DraftDiscardCondition, IncidentPublishRecord, IncidentRepository, PublishingDraft, StoredIncident, StoredIncidentComponent, StoredIncidentDraft, StoredIncidentUpdate } from "./repository";

import type { PublicationTarget } from "./publication-status";
import type { RuleAutomationPublication } from "../intake/rule-schema";

export interface IncidentView extends StoredIncident, CommunicationOwnership {
  pagePaths: string[];
  impact: ComponentState | null;
  derivedImpact: IncidentImpact;
  effectiveImpact: IncidentImpact;
  components: StoredIncidentComponent[];
  updates: StoredIncidentUpdate[];
  draft: PublishingDraft | null;
  internalNotes: Array<{ id: string; body: string; createdAt: string; updatedAt: string; authorOperatorId: string }>;
  /** The committed next-update time once it is within the update-due lead or has passed. */
  updateDueAt: string | null;
  /** Within the lead before the committed time (INCIDENT-010). */
  updateDue: boolean;
  /** The committed time has passed with no newer update (INCIDENT-006). */
  overdue: boolean;
}

export class InvalidIncidentUpdateError extends Error {}
export class IncidentReviewRequiredError extends Error {}
export class IncidentPublicationAuthorityError extends Error {}

export type IncidentComponentChange =
  | { action: "attach"; componentId: string; state: ComponentState; relationship: "Primary" | "Dependent" }
  | { action: "detach"; componentId: string };

export interface IncidentComponentChangePreview {
  published: boolean;
  componentName: string;
  internal: boolean;
  previousState: ComponentState;
  nextState: ComponentState;
  emailRecipients: number;
  webhookRecipients: number;
}

interface PublishInput {
  agentPublication?: IncidentPublishRecord["agentPublication"];
  channels: UpdateChannel[];
  publishedAt?: string;
  componentStates?: Record<string, IncidentClaimState>;
  expectedVersion: string;
  overrideReason?: string;
  automation?: RuleAutomationPublication;
  pagePaths?: string[];
}

export interface IncidentsService extends IncidentTemplateService {
  communicationOwners: IncidentRepository["communicationOwners"];
  previewComponentChange(incidentId: string, change: IncidentComponentChange): Promise<IncidentComponentChangePreview>;
  attachComponent(incidentId: string, claim: { componentId: string; state: ComponentState; relationship: "Primary" | "Dependent" }, operatorId: string): Promise<void>;
  detachComponent(incidentId: string, componentId: string, operatorId: string): Promise<void>;
  list(): Promise<IncidentView[]>;
  listPage(query: IncidentPageQuery): Promise<{ incidents: IncidentView[]; total: number; activeTotal: number; resolvedTotal: number; limit: number; nextCursor: string | null }>;
  get(incidentId: string): Promise<IncidentView | null>;
  findPrivateDraft: IncidentRepository["findPrivateDraft"];
  knownStart: IncidentRepository["knownStart"];
  recoveryCheck(incidentId: string): Promise<RecoveryCheck | null>;
  saveDraft(incidentId: string, input: IncidentDraftInput, operatorId: string, expectedVersion: string, requestedId?: string, agentDraft?: Parameters<IncidentRepository["upsertDraft"]>[2], agentChoices?: { title?: string; correctsUpdateId?: string | null }): Promise<StoredIncidentDraft | null>;
  /** A resolution given a past time names the state other problems left then. */
  preview(incidentId: string, input: IncidentDraftInput, publishedAt?: string): Promise<RenderedIncidentUpdate | null>;
  /** The first update of an incident that is not created yet, as it would publish. */
  previewNew(input: { title: string; components: Array<{ componentId: string; state: IncidentClaimState }>; update: IncidentFirstUpdateInput }): Promise<RenderedIncidentUpdate>;
  create(input: { title: string; openedAt?: string; components: Array<{ componentId: string; state: ComponentState; relationship: "Primary" | "Dependent" }>; update?: IncidentFirstUpdateInput; pagePaths?: string[] }, operatorId: string, agentDraft?: boolean): Promise<IncidentView>;
  publish(incidentId: string, operatorId: string, input: PublishInput): Promise<StoredIncidentUpdate | null>;
  rewordUpdate: IncidentRepository["rewordUpdate"];
  /** A person texts the latest update to the customers an agent could not text. False once it was done or a newer update exists. */
  textLatestUpdate(incidentId: string, updateId: string, operatorId: string): Promise<boolean>;
  finishReword(): Promise<void>;
  publishForApp(incidentId: string, operatorId: string, input: PublishInput): Promise<{ update: StoredIncidentUpdate; reference: string; targets: PublicationTarget[] } | null>;
  schedule(incidentId: string, operatorId: string, publishAt: string, channels: Array<UpdateChannel>, expectedVersion: string, pagePaths?: string[]): Promise<PublishingDraft | null>;
  review(incidentId: string, operatorId: string, expectedVersion: string): Promise<boolean>;
  markCorrection(incidentId: string, updateId: string, expectedVersion: string): Promise<boolean>;
  addInternalNote(incidentId: string, body: string, operatorId: string): Promise<boolean>;
  publishDue(now?: string): Promise<{ published: string[]; heldForReview: string[]; heldForRecovery: string[] }>;
  delete(incidentId: string, reason: string, operatorId: string, discard?: DraftDiscardCondition): Promise<string | null>;
  finishPublication(update: StoredIncidentUpdate, publicEvent?: boolean, agentPublication?: boolean): Promise<void>;
  finishDeletion(incidentId: string, operatorId: string, deletedAt: string): Promise<void>;
}

export interface IncidentPublicationStatements {
  forAttachedComponents(input: { incidentId: string; attachmentIds: string[]; queuedAt: string }): Promise<D1PreparedStatement[]>;
  textIncidentUpdate(input: { updateId: string; componentIds: string[]; queuedAt: string }): D1PreparedStatement[];
  forIncidentUpdate(input: { updateId: string; incidentId: string; componentIds: string[]; channels: Array<UpdateChannel>; queuedAt: string }): Promise<D1PreparedStatement[]>;
}

export interface IncidentRuntimeHooks {
  selectedGeneration?: (path: string) => Promise<number | null>;
  trafficRecovery?: (check: RecoveryCheck) => Promise<RecoveryCheck>;
  events?: Pick<LampEventDispatcher, "incidentOpened" | "incidentUpdatePublished" | "incidentResolved">;
  /** After publication: dispatch its durable subscriber and channel notifications. */
  afterPublished?: (update: StoredIncidentUpdate, agentPublication: boolean) => Promise<void>;
  formatPreviewEmail?: (email: RenderedIncidentUpdate["email"], displayBody: string) => Promise<RenderedIncidentUpdate["email"]>;
  formatPreviewTimestamp?: (timestamp: string) => Promise<{ offset: string; name: string }>;
  /** A dry run replays past times through these same rules. */
  clock?: () => string;
}

export interface ScheduledReviewAlertEvent {
  incidentId: string;
  draftId: string;
  scheduledPublishAt: string;
}

async function toIncidentView(repository: IncidentRepository, incident: StoredIncident, leadMinutes: number): Promise<IncidentView> {
  const [components, updates, draft, internalNotes, peakImpact, ownership, additionalPaths] = await Promise.all([
    repository.listComponents(incident.id),
    repository.listUpdates(incident.id),
    repository.findPublishingDraft(incident.id),
    repository.listInternalNotes(incident.id),
    repository.findPeakImpact(incident.id),
    repository.communicationOwners.get(incident.id),
    repository.listPagePaths(incident.id),
  ]);
  const impact = peakImpact ?? (components.length === 0 ? null : mostSevereState(components.map((component) => component.state)));
  return { ...incident, ...ownership, pagePaths: incidentPagePaths(incident.publicHidden, additionalPaths), impact, ...incidentImpact(impact, incident.impactOverride), components, updates, draft, internalNotes, ...updateDueState({ lifecycle: incident.lifecycle, nextUpdateAt: updates[0]?.nextUpdateAt ?? null, leadMinutes, now: Date.now() }) };
}

function assertPublishableDraft(draft: PublishingDraft, components: StoredIncidentComponent[]) {
  if (!components.length) throw new InvalidIncidentUpdateError("Attach at least one component before publishing.");
  if (!draft.affectedAudience.trim() || !draft.customerImpact.trim()) throw new InvalidIncidentUpdateError("Who is affected and customer impact are required.");
  if (draft.lifecycle !== "Resolved" && (!draft.nextUpdateAt || !Number.isFinite(Date.parse(draft.nextUpdateAt)))) throw new InvalidIncidentUpdateError("Active updates require a valid next update time.");
  if (draft.affectedAudience.length > 250 || draft.customerImpact.length > 250 || draft.whatStillWorks.length > 250 || draft.details.length > 500) throw new InvalidIncidentUpdateError("The update exceeds its template limits.");
}

function incidentPagePaths(publicHidden: boolean, additionalPaths: string[]) {
  return publicHidden ? additionalPaths : ["public", ...additionalPaths];
}

export function createIncidentsService(
  repository: IncidentRepository,
  componentsService: ComponentsService,
  onPublicDataChanged: () => Promise<void>,
  publicationStatements: IncidentPublicationStatements | null = null,
  reviewPolicy: UpdateReviewPolicy = defaultUpdateReviewPolicy,
  onScheduledReviewHeld: (event: ScheduledReviewAlertEvent) => Promise<void>,
  updateDuePolicy: UpdateDuePolicy = defaultUpdateDuePolicy,
  runtime: IncidentRuntimeHooks = {},
): IncidentsService {
  const { clock = nowIso } = runtime;
  const publicationSelection = async (incident: StoredIncident, draft: PublishingDraft, requestedPaths?: string[]) => {
    const [hasPublished, additionalPaths] = await Promise.all([repository.hasPublished(incident.id), repository.listPagePaths(incident.id)]);
    const current = incidentPagePaths(incident.publicHidden, additionalPaths);
    const pagePaths = requestedPaths ?? draft.scheduledPagePaths ?? current;
    if (hasPublished && (pagePaths.length !== current.length || pagePaths.some(path => !current.includes(path)))) {
      throw new DraftConflictError("The pages selected by this incident's first publication are fixed.");
    }
    await repository.validatePagePaths(pagePaths);
    return { pagePaths, firstPublication: !hasPublished, publicHidden: !pagePaths.includes("public") };
  };

  /** What still holds the component once this incident lets go: now, or at the past time a late resolution names. */
  const remainingStateAfter = async (incidentId: string, componentId: string, endedAt: string | null) => endedAt
    ? repository.remainingStateAt({ incidentId, componentId, at: endedAt })
    : mostSevereState((await repository.previewComponentChange(incidentId, componentId)).remainingStates);

  const finishPublication = async (update: StoredIncidentUpdate, publicEvent?: boolean, agentPublication = false) => {
    publicEvent ??= await repository.isPublic(update.incidentId);
    if (publicEvent && !update.isRetroactive) await componentsService.announceCommittedTransitions(update.componentSnapshot.flatMap(component => component.componentId ? [component.componentId] : []), update.incidentId, update.publishedAt, update.createdAt);
    await onPublicDataChanged();
    if (publicEvent) await runtime.afterPublished?.(update, agentPublication);
  };

  const finishDeletion = async (incidentId: string, operatorId: string, deletedAt: string) => {
    if (await repository.isPublic(incidentId)) {
      const components = await repository.listComponents(incidentId);
      await Promise.all(components.flatMap((component) => component.componentId ? [componentsService.recomputePublicState(component.componentId, { type: "incident", id: incidentId, operatorId, publication: true }, deletedAt)] : []));
    }
    await onPublicDataChanged();
  };
  // History and private incidents write to nobody, so only a live public end can repeat.
  const refuseRepeatedResolution = async (incident: StoredIncident, draft: PublishingDraft, agentWrites = false) => {
    if (incident.lifecycle !== "Resolved" || draft.lifecycle !== "Resolved" || await repository.enteredAsHistory(incident.id)) return;
    const repeated = repeatedResolution(incident, draft, await repository.listUpdates(incident.id), agentWrites);
    if (repeated) throw repeated;
  };
  const commitPublication = async (incidentId: string, operatorId: string, input: PublishInput, scheduled: boolean, observeGeneration: boolean) => {
    if (!input.automation && !await repository.canPublish(operatorId)) throw new IncidentPublicationAuthorityError("Your role does not permit publication.");
    const [incident, draft, baselineComponents] = await Promise.all([repository.findIncident(incidentId), repository.findPublishingDraft(incidentId), repository.listComponents(incidentId)]);
    if (!incident || !draft) return null;
    if (input.expectedVersion.split(":")[0] !== draft.id) throw new DraftConflictError();
    if (input.agentPublication && input.agentPublication.draftUpdatedAt !== draft.updatedAt) throw new DraftConflictError();
    const selection = await publicationSelection(incident, draft, input.pagePaths);
    const requestedChoices = new Map<string, IncidentComponentChoice>(draft.componentChanges.map(change => [change.componentId, change]));
    for (const [componentId, state] of Object.entries(input.componentStates ?? {})) requestedChoices.set(componentId, { ...requestedChoices.get(componentId), componentId, state });
    const stagedChanges = input.componentStates ? await stageComponentChoices([...requestedChoices.values()], draft.componentChanges, baselineComponents, componentsService) : draft.componentChanges;
    const components = publicationComponents(incidentId, baselineComponents, stagedChanges, clock());
    assertPublishableDraft(draft, components);
    const requiresReview = reviewPolicy.requiresReview({ authorOperatorId: draft.authorOperatorId, draft: { ...draft, componentChanges: stagedChanges } });
    if (requiresReview && JSON.stringify(stagedChanges) !== JSON.stringify(draft.componentChanges)) throw new DraftConflictError("Save and review these component states before publishing.");
    if (requiresReview && !draft.reviewedAt) throw new IncidentReviewRequiredError("This update requires review by another operator.");
    if (!publicationStatements) throw new Error("Incident publication requires the notification transaction wiring.");
    const timestamp = clock();
    const publishedAt = input.publishedAt ?? timestamp;
    const isRetroactive = !scheduled && Boolean(input.publishedAt && new Date(input.publishedAt).getTime() < new Date(timestamp).getTime());
    if (!isRetroactive && !selection.publicHidden) await refuseRepeatedResolution(incident, draft, Boolean(input.agentPublication?.recipientLimit));
    let recovery: IncidentPublishRecord["recovery"];
    if (draft.lifecycle === "Resolved") {
      const evidence = await repository.loadRecoverySnapshot(incidentId);
      if (!evidence) return null;
      const monitorCheck = checkRecovery(evidence.evidence, timestamp);
      const result = runtime.trafficRecovery ? await runtime.trafficRecovery(monitorCheck) : monitorCheck;
      const reason = input.overrideReason?.trim();
      if (reason && reason.length > 1_000) throw new InvalidIncidentUpdateError("An override reason must contain at most 1,000 characters.");
      // Scheduling never grants a future override. Cron evaluates the evidence
      // at execution, using the same authoritative path as an immediate publish.
      if (!result.passed && (scheduled || !reason)) throw new RecoveryCheckError(result);
      recovery = { snapshot: evidence.snapshot, result, overrideReason: !result.passed ? reason! : null };
    }
    if (isRetroactive && !selection.publicHidden) {
      const reconstructable = await Promise.all(components.flatMap((component) => component.componentId ? [componentsService.canReconstructHistoricalState(component.componentId, publishedAt)] : []));
      if (reconstructable.some((allowed) => !allowed)) throw new Error("A retroactive update cannot reconstruct a component's state history before claim provenance was recorded.");
    }
    const [historicalImpact, enteredAsHistory] = await Promise.all([
      repository.findPeakImpact(incidentId),
      repository.enteredAsHistory(incidentId),
    ]);
    const peakImpact = mostSevereState([historicalImpact ?? "Operational", ...components.map((component) => component.state)]);
    // Customers read a known start, or else the first publication. Nothing published can precede it.
    const start = selection.firstPublication ? await repository.knownStart(incidentId) : incident.openedAt;
    const openedAt = start && Date.parse(start) < Date.parse(publishedAt) ? start : selection.firstPublication || isRetroactive ? publishedAt : incident.openedAt;
    // The first claims hold from that same start, so every uptime figure counts the time before the notice.
    // Without provenance that far back (UPTIME-004 corrects it), they hold from publication.
    const startsEarlier = selection.firstPublication && !selection.publicHidden && openedAt !== publishedAt;
    const claimedEarlier = new Set(startsEarlier ? (await Promise.all(components.map(async ({ componentId, state, publishedAt: claimed }) =>
      componentId && !claimed && state !== "Operational" && await componentsService.canReconstructHistoricalState(componentId, openedAt) ? [componentId] : []))).flat() : []);
    const rewritesHistory = !selection.publicHidden && (isRetroactive || claimedEarlier.size > 0);
    const claimEventCounts = rewritesHistory ? await repository.claimEventCounts(components.flatMap(component => component.componentId ? [component.componentId] : [])) : undefined;
    const componentSnapshot: PublishedIncidentComponentChange[] = await Promise.all(components.map(async component => {
      const current = baselineComponents.find(row => row.id === component.id);
      const metadata = component.componentId ? await componentsService.get(component.componentId) : null;
      // Resolution releases the claim but retains its attachment for history.
      // A reopening starts from what readers see now, not that retained claim.
      const previousState = isRetroactive && component.componentId
        ? (selection.publicHidden
          ? await repository.privateClaimStateAt(incidentId, component.componentId, publishedAt)
          : await componentsService.incidentClaimStateAt(component.componentId, incidentId, publishedAt)) ?? "Operational"
        : incident.lifecycle === "Resolved" && draft.lifecycle !== "Resolved"
          ? (selection.publicHidden ? "Operational" : metadata?.publicState ?? "Operational")
          : current?.publishedAt ? current.state : "Operational";
      const desired = isRetroactive && current?.publishedAt && !stagedChanges.some(change => change.componentId === component.componentId) ? previousState : component.state;
      const remainingState = draft.lifecycle === "Resolved" && !selection.publicHidden && component.componentId
        ? await remainingStateAfter(incidentId, component.componentId, isRetroactive ? publishedAt : null) : undefined;
      return { componentId: component.componentId, name: component.componentName, previousState, newState: draft.lifecycle === "Resolved" ? "Operational" : desired, ...(remainingState && (isRetroactive || remainingState !== "Operational") ? { remainingState } : {}), internal: metadata?.internal ?? true };
    }));
    const componentChanges = componentSnapshot.filter(change => change.previousState !== change.newState);
    const claimEvents: ComponentClaimEventInput[] = selection.publicHidden ? [] : components.flatMap((component) => {
      const { componentId } = component;
      if (!componentId) return [];
      const claim = (state: ComponentState | null, changedAt: string): ComponentClaimEventInput => ({ id: createUlid(), componentId, causeType: "incident", causeId: incidentId, state, changedAt, createdAt: timestamp, updatedAt: timestamp });
      // A first notice of a problem that is already over claims the time it lasted.
      if (draft.lifecycle === "Resolved" && claimedEarlier.has(componentId)) return [claim(component.state, openedAt), claim(null, publishedAt)];
      const { newState } = componentSnapshot.find(change => change.componentId === componentId)!;
      return [claim(newState === "Operational" ? null : newState, claimedEarlier.has(componentId) ? openedAt : publishedAt)];
    });
    const historyEntries: ComponentStateHistoryInput[] = rewritesHistory
      ? (await Promise.all(claimEvents.filter(event => claimedEarlier.has(event.componentId) ? event.changedAt === openedAt : isRetroactive).map((claimEvent) => componentsService.prepareHistoricalStateTransitions({ componentId: claimEvent.componentId, cause: { type: "incident", id: incidentId, operatorId }, claimEvent, endsAt: draft.lifecycle === "Resolved" && claimEvent.state ? publishedAt : undefined })))).flat()
      : [];
    const channels = isRetroactive || enteredAsHistory ? [] : input.channels;
    const componentChannels = input.agentPublication || input.automation ? undefined : channels;
    const record: IncidentPublishRecord = { id: draft.id, incidentId, ...selection, openedAt, lifecycle: draft.lifecycle, affectedAudience: draft.affectedAudience, customerImpact: draft.customerImpact, whatStillWorks: draft.whatStillWorks, details: draft.details, nextUpdateAt: draft.lifecycle === "Resolved" ? null : draft.nextUpdateAt, publishedAt, isRetroactive, authorOperatorId: operatorId, correctsUpdateId: draft.correctsUpdateId, peakImpact, createdAt: timestamp, updatedAt: timestamp, components, baselineComponents, stagedChanges, componentChanges, componentSnapshot, claimEventCounts, claimEvents, historyEntries, recovery, automation: input.automation, componentChannels, agentPublication: input.agentPublication };
    const recipientStatements = selection.publicHidden ? [] : await publicationStatements.forIncidentUpdate({ updateId: record.id, incidentId, componentIds: components.flatMap((component) => component.componentId ? [component.componentId] : []), channels, queuedAt: publishedAt });
    // The object store can outlive a restored or reset D1 generation counter.
    // Fence off each already-selected generation as well as the D1 reservations.
    const pages = observeGeneration ? await Promise.all(selection.pagePaths.map(async path => ({
      path, generation: await runtime.selectedGeneration?.(path).catch(() => null) ?? null,
    }))) : [];
    const reservedGeneration = await repository.publishDraft(record, recipientStatements, observeGeneration);
    const update = observeGeneration ? await repository.committedUpdate(incidentId, record.id)
      : (await repository.listUpdates(incidentId)).find(candidate => candidate.id === record.id);
    if (!update) return null;
    if (!selection.publicHidden) {
      await runtime.events?.incidentUpdatePublished({ incidentId, updateId: update.id, lifecycle: update.lifecycle, publishedAt: update.publishedAt });
      if (update.lifecycle === "Resolved") await runtime.events?.incidentResolved({ incidentId, updateId: update.id,
        resolvedAt: (update.correctsUpdateId && incident.lifecycle === "Resolved" && incident.resolvedAt) || update.publishedAt });
    }
    return { update, reference: incident.reference,
      targets: pages.map(({ path, generation }) => ({
        path, afterGeneration: generation === null || reservedGeneration === null ? null : Math.max(generation, reservedGeneration),
      })),
    };
  };

  const publish = async (incidentId: string, operatorId: string, input: PublishInput, scheduled = false) =>
    (await commitPublication(incidentId, operatorId, input, scheduled, false))?.update ?? null;

  const previewEmail = async (input: IncidentUpdateRenderInput & { incidentImpact: IncidentImpact }, displayTime?: string) => {
    const { email } = renderNotificationUpdate(input);
    if (!runtime.formatPreviewEmail) return email;
    const displayBody = displayTime ? renderNotificationUpdate({ ...input, nextUpdateDisplay: displayTime }).email.plainText : email.plainText;
    return runtime.formatPreviewEmail(email, displayBody);
  };

  return {
    communicationOwners: repository.communicationOwners,
    async recoveryCheck(incidentId) {
      const snapshot = await repository.loadRecoverySnapshot(incidentId);
      if (!snapshot) return null;
      const check = checkRecovery(snapshot.evidence, clock());
      return runtime.trafficRecovery ? runtime.trafficRecovery(check) : check;
    },
    async previewComponentChange(incidentId, change) {
      const [incident, component, attached, updates] = await Promise.all([
        repository.findIncident(incidentId), componentsService.get(change.componentId),
        repository.listComponents(incidentId), repository.listUpdates(incidentId),
      ]);
      if (!incident || incident.lifecycle === "Resolved") throw new Error("Only an unresolved incident can change its affected components.");
      if (!component) throw new Error("Component not found.");
      const exists = attached.some((claim) => claim.componentId === component.id);
      if (change.action === "attach" ? exists : !exists) throw new Error(change.action === "attach" ? "Component is already attached." : "Component is not attached.");
      const published = updates.length > 0;
      const preview = await repository.previewComponentChange(incidentId, component.id);
      return {
        published, componentName: component.name, internal: component.internal,
        previousState: component.publicState,
        nextState: !published || incident.publicHidden ? component.publicState : change.action === "attach"
          ? mostSevereState([component.publicState, change.state]) : mostSevereState(preview.remainingStates),
        emailRecipients: change.action === "attach" && published && !incident.publicHidden ? preview.emailRecipients : 0,
        webhookRecipients: change.action === "attach" && published && !incident.publicHidden ? preview.webhookRecipients : 0,
      };
    },
    async attachComponent(incidentId, claim, operatorId) {
      const [incident, component] = await Promise.all([repository.findIncident(incidentId), componentsService.get(claim.componentId)]);
      if (!incident || incident.lifecycle === "Resolved") throw new Error("Only an unresolved incident can change its affected components.");
      if (!component) throw new Error("Component not found.");
      const timestamp = clock();
      const attached = { id: createUlid(), incidentId, componentId: component.id, componentName: component.name, state: claim.state, relationship: claim.relationship, createdAt: timestamp, updatedAt: timestamp };
      if (!publicationStatements) throw new Error("Incident notification capture is unavailable.");
      // The in-transaction recipient query checks committed visibility even
      // when the first publication and attachment are racing.
      const recipients = await publicationStatements.forAttachedComponents({ incidentId, attachmentIds: [attached.id], queuedAt: timestamp });
      await repository.attachComponent(attached, recipients);
      if (await repository.isPublic(incidentId)) await componentsService.recomputePublicState(component.id, { type: "incident", id: incidentId, operatorId, publication: true });
      await onPublicDataChanged();
    },
    async detachComponent(incidentId, componentId, operatorId) {
      await repository.detachComponent(incidentId, componentId, clock(), createUlid(), operatorId);
      if (await repository.isPublic(incidentId)) await componentsService.recomputePublicState(componentId, { type: "incident", id: incidentId, operatorId, publication: true });
      await onPublicDataChanged();
    },
    // Reading incidents never sends mail: reminders come from the scheduled trigger.
    async list() {
      const [incidents, relations, owners] = await Promise.all([repository.listIncidents(), repository.listRelations(), repository.communicationOwners.list()]);
      const leadMinutes = updateDuePolicy.leadMinutes();
      return incidents.map(incident => {
        const components = relations.components.get(incident.id) ?? [];
        const updates = relations.updates.get(incident.id) ?? [];
        const impact = relations.impacts.get(incident.id) ?? (components.length ? mostSevereState(components.map(component => component.state)) : null);
        return { ...incident, ...owners.get(incident.id)!, pagePaths: incidentPagePaths(incident.publicHidden, relations.pages.get(incident.id)?.map(page => page.path) ?? []), impact, ...incidentImpact(impact, incident.impactOverride), components, updates, draft: relations.drafts.get(incident.id) ?? null, internalNotes: relations.notes.get(incident.id) ?? [], ...updateDueState({ lifecycle: incident.lifecycle, nextUpdateAt: updates[0]?.nextUpdateAt ?? null, leadMinutes, now: Date.now() }) };
      });
    },
    async listPage(query) {
      const page = await repository.listPage(query);
      const ids = page.incidents.map(incident => incident.id);
      const [relations, owners] = await Promise.all([repository.listRelations(ids), repository.communicationOwners.list(ids)]);
      const leadMinutes = updateDuePolicy.leadMinutes();
      return { ...page, incidents: page.incidents.map(incident => {
        const components = relations.components.get(incident.id) ?? [];
        const updates = relations.updates.get(incident.id) ?? [];
        const impact = relations.impacts.get(incident.id) ?? (components.length ? mostSevereState(components.map(component => component.state)) : null);
        return { ...incident, ...owners.get(incident.id)!, pagePaths: incidentPagePaths(incident.publicHidden, relations.pages.get(incident.id)?.map(page => page.path) ?? []), impact, ...incidentImpact(impact, incident.impactOverride), components, updates, draft: relations.drafts.get(incident.id) ?? null, internalNotes: relations.notes.get(incident.id) ?? [], ...updateDueState({ lifecycle: incident.lifecycle, nextUpdateAt: updates[0]?.nextUpdateAt ?? null, leadMinutes, now: Date.now() }) };
      }) };
    },
    findPrivateDraft: repository.findPrivateDraft,
    knownStart: repository.knownStart,
    async get(incidentId) {
      const incident = await repository.findIncident(incidentId);
      return incident ? toIncidentView(repository, incident, updateDuePolicy.leadMinutes()) : null;
    },
    async saveDraft(incidentId, input, operatorId, expectedVersion, requestedId, agentDraft, agentChoices) {
      const [incident, currentDraft, currentComponents] = await Promise.all([repository.findIncident(incidentId), repository.findPublishingDraft(incidentId), repository.listComponents(incidentId)]);
      if (!incident) return null;
      const stored = currentDraft?.componentChanges ?? [];
      const componentChanges = await stageComponentChoices(input.componentChanges ?? stored, stored, currentComponents, componentsService);
      const timestamp = clock();
      const draft: StoredIncidentDraft = {
        id: requestedId ?? createUlid(),
        incidentId,
        ...input,
        componentChanges,
        authorOperatorId: operatorId,
        pagePaths: currentDraft?.pagePaths ?? null,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await repository.upsertDraft({ ...draft, correctsUpdateId: agentChoices?.correctsUpdateId ?? null }, expectedVersion, agentDraft, agentChoices?.title);
      return draft;
    },
    async preview(incidentId, input, publishedAt) {
      const [incident, currentDraft, attached] = await Promise.all([repository.findIncident(incidentId), repository.findPublishingDraft(incidentId), repository.listComponents(incidentId)]);
      if (!incident) return null;
      const staged = await stageComponentChoices(input.componentChanges ?? currentDraft?.componentChanges ?? [], currentDraft?.componentChanges ?? [], attached, componentsService);
      const proposed = publicationComponents(incidentId, attached, staged, clock());
      const endedAt = publishedAt && input.lifecycle === "Resolved" && Date.parse(publishedAt) < Date.parse(clock()) ? publishedAt : null;
      const componentChanges = (await Promise.all(proposed.map(async component => {
        const current = attached.find(row => row.id === component.id);
        const metadata = component.componentId ? await componentsService.get(component.componentId) : null;
        const previousState = incident.lifecycle === "Resolved" && input.lifecycle !== "Resolved"
          ? metadata?.publicState ?? "Operational"
          : endedAt && !incident.publicHidden && component.componentId
            ? await componentsService.incidentClaimStateAt(component.componentId, incidentId, endedAt) ?? "Operational"
            : current?.publishedAt ? current.state : "Operational";
        const change = componentChangeRecord(component, previousState, input.lifecycle === "Resolved" ? "Operational" : component.state, metadata?.internal ?? true);
        if (change && input.lifecycle === "Resolved" && !incident.publicHidden && component.componentId) {
          const remainingState = await remainingStateAfter(incidentId, component.componentId, endedAt);
          if (remainingState !== "Operational") change.remainingState = remainingState;
        }
        return change;
      }))).filter((change): change is PublishedIncidentComponentChange => change !== null);
      const time = input.nextUpdateAt ? await runtime.formatPreviewTimestamp?.(input.nextUpdateAt) : null;
      const renderInput = { incidentReference: incident.reference, incidentTitle: incident.title, ...input, componentChanges, nextUpdateDisplay: time?.offset };
      const rendered = renderIncidentUpdate({ ...renderInput, nextUpdateDisplay: time?.name });
      const peak = mostSevereState([await repository.findPeakImpact(incidentId) ?? "Operational", ...proposed.map(component => component.state)]);
      rendered.impactExplanation = incident.impactOverride === null
        ? "Incident impact comes from the most severe component status reported during this incident. You can change it under Impact below."
        : "An operator chose this incident impact. You can change it under Impact below.";
      rendered.email = await previewEmail({ ...renderInput, incidentImpact: incidentImpact(peak, incident.impactOverride).effectiveImpact }, time?.name);
      return rendered;
    },
    async previewNew({ title, components, update }) {
      const matched = await Promise.all(components.map(async (claim) => ({ claim, component: await componentsService.get(claim.componentId) })));
      if (matched.some((item) => !item.component)) throw new Error("One or more attached components no longer exist.");
      // Every attachment is new, so each one changes from Operational unless it is released on publication.
      const componentChanges = matched.map(({ claim, component }) => ({ componentId: component!.id, name: component!.name, previousState: "Operational" as const, newState: update.lifecycle === "Resolved" ? "Operational" as const : claim.state, internal: component!.internal }))
        .filter((change) => change.previousState !== change.newState);
      const time = update.nextUpdateAt ? await runtime.formatPreviewTimestamp?.(update.nextUpdateAt) : null;
      const renderInput = { incidentReference: await repository.nextReference(), incidentTitle: title, ...update, componentChanges, nextUpdateDisplay: time?.offset };
      const rendered = renderIncidentUpdate({ ...renderInput, nextUpdateDisplay: time?.name });
      rendered.impactExplanation = "Incident impact comes from the component statuses you choose.";
      rendered.email = await previewEmail({ ...renderInput, incidentImpact: incidentImpact(null, null, components.map(component => component.state)).effectiveImpact }, time?.name);
      return rendered;
    },
    async create(input, operatorId, agentDraft) {
      if (!input.title.trim() || input.title.length > 250) throw new Error("Incident title is required and must be at most 250 characters.");
      if (!input.components.length) throw new Error("Attach at least one component to an incident.");
      const pagePaths = input.pagePaths ?? ["public"];
      await repository.validatePagePaths(pagePaths);
      const publicHidden = !pagePaths.includes("public");
      const matched = await Promise.all(input.components.map(async (claim) => ({ claim, component: await componentsService.get(claim.componentId) })));
      if (matched.some((item) => !item.component)) throw new Error("One or more attached components no longer exist.");
      const timestamp = clock(); const openedAt = input.openedAt ?? timestamp; const id = createUlid();
      const components = matched.map(({ claim, component }) => ({ id: createUlid(), incidentId: id, componentId: claim.componentId, componentName: component!.name, state: claim.state, relationship: claim.relationship, createdAt: timestamp, updatedAt: timestamp }));
      // The first update written beside the title becomes the incident's saved draft; publication still checks it (UPDATE-001).
      const update = input.update ?? { lifecycle: "Investigating", affectedAudience: "", customerImpact: "", whatStillWorks: "", details: "", nextUpdateAt: null };
      const reference = await repository.create({ id, title: input.title.trim(), lifecycle: "Investigating", openedAt, resolvedAt: null, createdByOperatorId: operatorId, deletedAt: null, deletionReason: null, publicHidden, createdAt: timestamp, updatedAt: timestamp }, components, { id: createUlid(), incidentId: id, ...update, nextUpdateAt: update.lifecycle === "Resolved" ? null : update.nextUpdateAt, authorOperatorId: operatorId, createdAt: timestamp, updatedAt: timestamp }, pagePaths, agentDraft);
      if (!publicHidden) await runtime.events?.incidentOpened({ incidentId: id, reference, openedAt });
      return (await this.get(id))!;
    },
    publish,
    rewordUpdate: repository.rewordUpdate,
    async textLatestUpdate(incidentId, updateId, operatorId) {
      if (!publicationStatements) throw new Error("Incident publication requires the notification transaction wiring.");
      const at = clock(), components = await repository.listComponents(incidentId);
      return repository.textLatestUpdate({ incidentId, updateId, operatorId, at }, publicationStatements.textIncidentUpdate({ updateId, queuedAt: at,
        componentIds: components.flatMap(component => component.componentId ? [component.componentId] : []) }));
    },
    finishReword: onPublicDataChanged,
    publishForApp: (incidentId, operatorId, input) => commitPublication(incidentId, operatorId, input, false, true),
    async schedule(incidentId, operatorId, publishAt, channels, expectedVersion, requestedPaths) {
      const [incident, draft] = await Promise.all([repository.findIncident(incidentId), repository.findPublishingDraft(incidentId)]);
      if (!incident || !draft) return null;
      if (expectedVersion.split(":")[0] !== draft.id) throw new DraftConflictError();
      if (draft.authorOperatorId !== operatorId) throw new Error("Only the draft author can schedule this update.");
      if (new Date(publishAt).getTime() <= Date.now()) throw new Error("Scheduled publish time must be in the future.");
      assertPublishableDraft(draft, publicationComponents(incidentId, await repository.listComponents(incidentId), draft.componentChanges, clock()));
      const replacementId = createUlid(); const updatedAt = clock();
      const { pagePaths, publicHidden } = await publicationSelection(incident, draft, requestedPaths);
      if (!publicHidden) await refuseRepeatedResolution(incident, draft);
      if (!await repository.scheduleDraft(incidentId, publishAt, channels, updatedAt, expectedVersion, replacementId, pagePaths)) throw new DraftConflictError();
      return { ...draft, id: replacementId, scheduledPublishAt: publishAt, scheduledChannels: channels, scheduledPagePaths: pagePaths, updatedAt };
    },
    async review(incidentId, operatorId, expectedVersion) { return repository.reviewDraft(incidentId, operatorId, clock(), expectedVersion); },
    async markCorrection(incidentId, updateId, expectedVersion) { return repository.setDraftCorrection(incidentId, updateId, clock(), expectedVersion); },
    async addInternalNote(incidentId, body, operatorId) {
      if (!(await repository.findIncident(incidentId))) return false;
      if (!body.trim() || body.length > 5_000) throw new Error("Internal note must contain at most 5,000 characters.");
      const timestamp = clock();
      await repository.addInternalNote({ id: createUlid(), incidentId, body: body.trim(), authorOperatorId: operatorId, createdAt: timestamp, updatedAt: timestamp });
      return true;
    },
    async publishDue(now = clock()) {
      const due = await repository.listDueScheduledDrafts(now);
      const published: string[] = []; const heldForReview: string[] = []; const heldForRecovery: string[] = [];
      for (const draft of due) {
        if (!await repository.canPublish(draft.authorOperatorId)) { heldForReview.push(draft.incidentId); continue; }
        if (reviewPolicy.requiresReview({ authorOperatorId: draft.authorOperatorId, draft }) && !draft.reviewedAt) {
          heldForReview.push(draft.incidentId);
          await onScheduledReviewHeld({ incidentId: draft.incidentId, draftId: draft.id, scheduledPublishAt: draft.scheduledPublishAt ?? now });
          continue;
        }
        try {
          const update = await publish(draft.incidentId, draft.authorOperatorId, { channels: draft.scheduledChannels, publishedAt: draft.scheduledPublishAt ?? now, expectedVersion: `${draft.id}:scheduled` }, true);
          if (update) {
            await finishPublication(update);
            published.push(draft.incidentId);
          }
        }
        catch (cause) {
          if (cause instanceof RecoveryCheckError) { heldForRecovery.push(draft.incidentId); continue; }
          // A repeated end keeps its draft, and its overdue schedule stays visible to its author.
          if (cause instanceof DraftConflictError || cause instanceof RepeatedResolutionError) continue;
          throw new Error(`Scheduled update for ${draft.incidentId} could not be published.`);
        }
      }
      return { published, heldForReview, heldForRecovery };
    },
    async delete(incidentId, reason, operatorId, discard) {
      if (!reason.trim()) throw new Error("A deletion reason is required.");
      const deletedAt = clock();
      const components = await repository.listComponents(incidentId);
      const claimEvents: ComponentClaimEventInput[] = components.flatMap((component) => component.componentId && component.publishedAt ? [{
        id: createUlid(),
        componentId: component.componentId,
        causeType: "incident",
        causeId: incidentId,
        state: null,
        changedAt: deletedAt,
        createdAt: deletedAt,
        updatedAt: deletedAt,
      }] : []);
      if (!(await repository.softDelete(incidentId, reason.trim(), operatorId, deletedAt, createUlid(), claimEvents, discard))) return null;
      return deletedAt;
    },
    ...createIncidentTemplateService(repository, componentsService),
    finishPublication,
    finishDeletion,
  };
}
