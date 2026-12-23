import type { StatuspageUptime } from "../statuspage-import/component-uptime";
import { mostSevereState, type ComponentState } from "../../shared/domain";
import { createUlid, nowIso } from "../../shared/ids";
import type { ComponentGroupInput, ComponentHistoryCorrectionInput, ComponentInput, ComponentUpdateInput, ComponentGroupUpdateInput } from "../../shared/schemas";

import type { HistoryCursor, CorrectionCursor, ComponentClaimEventInput, ComponentHistoryCorrection, ComponentHistoryEntry, ComponentRepository, ComponentStateHistoryInput, StateClaimCause, StoredComponent, StoredComponentGroup } from "./repository";
import type { AgentComponentEdit, StandingClaimPolicy } from "./repository";
import { defaultComponentEvents, type ComponentEvents } from "./events";

export type ComponentView = StoredComponent & {
  groupName: string | null;
  publicState: ComponentState;
  standingClaimState: ComponentState | null;
};

export type ComponentHistoryView = {
  statuspageUptime?: StatuspageUptime[];
  history: ComponentHistoryEntry[];
  corrections: ComponentHistoryCorrection[];
  historyPage: { limit: number; nextCursor: string | null };
  correctionsPage: { limit: number; nextCursor: string | null };
};

export class StandingClaimRevisionConflict extends Error {}

export interface ComponentsService {
  move(kind: "components" | "groups", id: string, direction: "up" | "down", expectedIds: string[], groupId: string | null, scope?: "page"): Promise<void>;
  list(): Promise<ComponentView[]>;
  standingClaimRevisions(componentId?: string): Promise<Map<string, string>>;
  listGroups(): Promise<StoredComponentGroup[]>;
  history(componentId: string, page?: { limit: number; history: HistoryCursor | null; corrections: CorrectionCursor | null }): Promise<ComponentHistoryView | null>;
  get(componentId: string): Promise<ComponentView | null>;
  create(input: ComponentInput, operatorId: string | null): Promise<ComponentView>;
  /** An agent's edit applies only while the component is unchanged since its read and its operator may still make it. */
  update(componentId: string, input: ComponentUpdateInput, agentEdit?: AgentComponentEdit): Promise<ComponentView | null>;
  remove(componentId: string, operatorId: string): Promise<boolean>;
  createGroup(input: ComponentGroupInput): Promise<{ id: string; name: string; displayOrder: number }>;
  updateGroup(groupId: string, input: ComponentGroupUpdateInput): Promise<boolean>;
  removeGroup(groupId: string, operatorId: string): Promise<boolean>;
  setStandingClaim(componentId: string, state: ComponentState | null, operatorId: string, policy?: StandingClaimPolicy): Promise<ComponentView | null>;
  correctHistory(componentId: string, input: ComponentHistoryCorrectionInput, operatorId: string): Promise<void>;
  canReconstructHistoricalState(componentId: string, instant: string): Promise<boolean>;
  incidentClaimStateAt(componentId: string, incidentId: string, instant: string): Promise<ComponentState | null>;
  announceCommittedTransitions(componentIds: string[], incidentId: string, changedAt: string, createdAt: string): Promise<void>;
  prepareHistoricalStateTransitions(input: { componentId: string; cause: StateClaimCause; claimEvent: ComponentClaimEventInput; /** When the same publication also ends the claim. */ endsAt?: string }): Promise<ComponentStateHistoryInput[]>;
  recomputePublicState(componentId: string, cause: StateClaimCause, changedAt?: string): Promise<ComponentState>;
}

async function toView(repository: ComponentRepository, component: StoredComponent & { groupName: string | null }): Promise<ComponentView> {
  const [claims, standingClaimState] = await Promise.all([
    repository.listClaims(component.id),
    repository.findStandingClaimState(component.id),
  ]);
  return { ...component, publicState: mostSevereState(claims), standingClaimState };
}

export function createComponentsService(
  repository: ComponentRepository,
  onPublicDataChanged: () => Promise<void>,
  events: ComponentEvents = defaultComponentEvents,
  /** A dry run replays past times through these same rules. */
  clock: () => string = nowIso,
): ComponentsService {
  const recomputePublicState = async (componentId: string, cause: StateClaimCause, changedAt?: string) => {
    const timestamp = clock();
    const transition = await repository.appendCurrentStateHistory({
      id: createUlid(), componentId, cause,
      changedAt: changedAt ?? timestamp, createdAt: timestamp, updatedAt: timestamp,
    });
    if (transition) {
      await events.componentStatusChanged({
        componentId,
        previousState: transition.previousState,
        state: transition.newState,
        changedAt: changedAt ?? timestamp,
        cause: cause.type,
      });
    }
    return transition?.newState ?? mostSevereState(await repository.listClaims(componentId));
  };

  return {
    async move(kind, id, direction, expectedIds, groupId, scope) {
      const index = expectedIds.indexOf(id), next = index + (direction === "up" ? -1 : 1);
      if (index < 0 || next < 0 || next >= expectedIds.length || new Set(expectedIds).size !== expectedIds.length) throw new Error("Choose an adjacent position in the current list.");
      const orderedIds = [...expectedIds];
      [orderedIds[index], orderedIds[next]] = [orderedIds[next], orderedIds[index]];
      if (scope === "page") await repository.reorderPage(kind, id, expectedIds, orderedIds);
      else await repository.reorder(kind, expectedIds, orderedIds, groupId);
      await onPublicDataChanged();
    },
    async list() {
      const components = await repository.listComponents();
      const claims = await repository.listCurrentClaims(components.map(component => component.id));
      const claimsByComponent = new Map<string, ComponentState[]>();
      const standingClaims = new Map<string, ComponentState>();
      for (const claim of claims) {
        const states = claimsByComponent.get(claim.componentId) ?? [];
        states.push(claim.state);
        claimsByComponent.set(claim.componentId, states);
        if (claim.causeType === "standing-claim") standingClaims.set(claim.componentId, claim.state);
      }
      return components.map((component) => ({
        ...component,
        publicState: mostSevereState(claimsByComponent.get(component.id) ?? []),
        standingClaimState: standingClaims.get(component.id) ?? null,
      }));
    },
    async listGroups() {
      return repository.listGroups();
    },
    standingClaimRevisions: (componentId) => repository.standingClaimRevisions(componentId),
    async history(componentId, page = { limit: 50, history: null, corrections: null }) {
      if (!await repository.findComponent(componentId)) return null;
      const [history, corrections, ranges] = await Promise.all([
        repository.listHistory(componentId, { limit: page.limit, before: page.history }),
        repository.listCorrections(componentId, { limit: page.limit, before: page.corrections }),
        repository.statuspageUptime(componentId),
      ]);
      const entries = history.slice(0, page.limit), edits = corrections.slice(0, page.limit);
      const lastEntry = entries.at(-1), lastEdit = edits.at(-1);
      return {
        history: entries, corrections: edits, ...(ranges.length ? { statuspageUptime: ranges } : {}),
        historyPage: { limit: page.limit, nextCursor: history.length > page.limit && lastEntry ? JSON.stringify([lastEntry.changedAt, lastEntry.createdAt, lastEntry.id]) : null },
        correctionsPage: { limit: page.limit, nextCursor: corrections.length > page.limit && lastEdit ? JSON.stringify([lastEdit.createdAt, lastEdit.id]) : null },
      };
    },
    async get(componentId) {
      const component = await repository.findComponent(componentId);
      if (!component) return null;
      return toView(repository, { ...component, groupName: null });
    },
    async create(input, operatorId) {
      const timestamp = clock();
      const id = createUlid();
      const cause = { type: "standing-claim" as const, id: null, operatorId };
      await repository.insertComponent(
        { id, ...input, createdAt: timestamp, updatedAt: timestamp },
        {
          event: { id: createUlid(), componentId: id, causeType: "standing-claim", causeId: null, state: "Operational", changedAt: timestamp, createdAt: timestamp, updatedAt: timestamp },
          history: { id: createUlid(), componentId: id, previousState: "Operational", newState: "Operational", cause, changedAt: timestamp, createdAt: timestamp, updatedAt: timestamp },
        },
      );
      await events.componentStatusChanged({ componentId: id, previousState: "Operational", state: "Operational", changedAt: timestamp, cause: cause.type });
      await onPublicDataChanged();
      const component = await repository.findComponent(id);
      if (!component) throw new Error("Created component could not be read.");
      return toView(repository, { ...component, groupName: null });
    },
    async update(componentId, input, agentEdit) {
      const updated = await repository.updateComponent(componentId, { ...input, updatedAt: clock() }, agentEdit);
      if (!updated) return null;
      await onPublicDataChanged();
      const component = await repository.findComponent(componentId);
      return component ? toView(repository, { ...component, groupName: null }) : null;
    },
    async remove(componentId, operatorId) {
      const removed = await repository.deleteComponent(componentId, operatorId);
      if (removed) await onPublicDataChanged();
      return removed;
    },
    async createGroup(input) {
      const timestamp = clock();
      const group = { id: createUlid(), ...input };
      await repository.insertGroup({ ...group, createdAt: timestamp, updatedAt: timestamp });
      await onPublicDataChanged();
      return group;
    },
    async updateGroup(groupId, input) {
      const updated = await repository.updateGroup(groupId, { ...input, updatedAt: clock() });
      if (updated) await onPublicDataChanged();
      return updated;
    },
    async removeGroup(groupId, operatorId) {
      const removed = await repository.deleteGroup(groupId, operatorId);
      if (removed) await onPublicDataChanged();
      return removed;
    },
    async setStandingClaim(componentId, state, operatorId, policy) {
      const component = await repository.findComponent(componentId);
      if (!component) return null;

      const timestamp = clock();
      const { changed, transition } = await repository.replaceStandingClaim({
        id: createUlid(),
        componentId,
        state,
        operatorId,
        createdAt: timestamp,
        updatedAt: timestamp,
        policy,
        event: { id: createUlid(), componentId, causeType: "standing-claim", causeId: null, state, changedAt: timestamp, createdAt: timestamp, updatedAt: timestamp },
      });
      if (!changed) {
        if (policy) throw new StandingClaimRevisionConflict();
        return null;
      }
      if (transition) await events.componentStatusChanged({ componentId, previousState: transition.previousState, state: transition.newState, changedAt: timestamp, cause: "standing-claim" });
      await onPublicDataChanged();
      return toView(repository, { ...component, groupName: null });
    },
    async correctHistory(componentId, input, operatorId) {
      const component = await repository.findComponent(componentId);
      if (!component) throw new Error("Component not found.");
      if (new Date(input.endsAt).getTime() > Date.now()) throw new Error("A history correction must describe a closed interval.");
      const timestamp = clock();
      const historyId = createUlid();
      const previousState = (await repository.findStateAt(componentId, input.startsAt)) ?? "Operational";
      await repository.appendStateHistory({
        id: historyId,
        componentId,
        previousState,
        newState: input.state,
        cause: { type: "correction", id: null, operatorId },
        changedAt: input.startsAt,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      await repository.appendCorrection({
        id: createUlid(),
        componentId,
        historyId,
        state: input.state,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        reason: input.reason,
        operatorId,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      await repository.appendCorrectionAudit({
        id: createUlid(),
        historyId,
        operatorId,
        reason: input.reason,
        payloadJson: JSON.stringify({ componentId, state: input.state, startsAt: input.startsAt, endsAt: input.endsAt, reason: input.reason }),
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      await onPublicDataChanged();
    },
    async canReconstructHistoricalState(componentId, instant) {
      return !(await repository.hasUnprovenClaimHistorySince(componentId, instant));
    },
    async incidentClaimStateAt(componentId, incidentId, instant) {
      return (await repository.listClaimEventsAt(componentId, instant)).find(event => event.causeType === "incident" && event.causeId === incidentId)?.state ?? null;
    },
    async announceCommittedTransitions(componentIds, incidentId, changedAt, createdAt) {
      for (const componentId of componentIds) {
        const entries = await repository.listHistory(componentId);
        for (const entry of entries.filter(row => row.causeType === "incident" && row.causeId === incidentId && row.changedAt === changedAt && row.createdAt === createdAt)) {
          await events.componentStatusChanged({ componentId, previousState: entry.previousState, state: entry.newState, changedAt, cause: "incident" });
        }
      }
    },
    async prepareHistoricalStateTransitions({ componentId, cause, claimEvent, endsAt }) {
      const startsAt = claimEvent.changedAt;
      const timestamp = clock();
      const [baseline, eventTimes, existingHistory] = await Promise.all([
        repository.findStateBefore(componentId, startsAt),
        repository.listClaimEventTimes(componentId, startsAt, timestamp),
        repository.listHistoryBetween(componentId, startsAt, timestamp),
      ]);
      const times = [...new Set([...eventTimes, claimEvent.changedAt, ...(endsAt ? [endsAt] : [])])].sort();
      const existingBoundaries = new Set(existingHistory.map((entry) => entry.changedAt));
      const entries: ComponentStateHistoryInput[] = [];
      let previous = baseline ?? "Operational";
      for (const changedAt of times) {
        const claims = await repository.listClaimEventsAt(componentId, changedAt);
        const recordedTarget = claims.find((entry) => entry.causeType === claimEvent.causeType && entry.causeId === claimEvent.causeId);
        const selectedTarget = !recordedTarget || claimEvent.changedAt.localeCompare(recordedTarget.changedAt) > 0
          || (claimEvent.changedAt === recordedTarget.changedAt && (claimEvent.createdAt.localeCompare(recordedTarget.createdAt) > 0
            || (claimEvent.createdAt === recordedTarget.createdAt && claimEvent.id.localeCompare(recordedTarget.id) > 0)))
          ? claimEvent
          : recordedTarget;
        const nextClaims = [
          ...claims.filter((entry) => entry.causeType !== claimEvent.causeType || entry.causeId !== claimEvent.causeId).flatMap((entry) => entry.state ? [entry.state] : []),
          ...(selectedTarget.state && !(endsAt && changedAt >= endsAt) ? [selectedTarget.state] : []),
        ];
        const next = mostSevereState(nextClaims);
        if (previous !== next || existingBoundaries.has(changedAt)) {
          entries.push({
            id: createUlid(),
            componentId,
            previousState: previous,
            newState: next,
            cause,
            changedAt,
            createdAt: timestamp,
            updatedAt: timestamp,
          });
        }
        previous = next;
      }
      return entries;
    },
    recomputePublicState,
  };
}
