import { ToolRefusal, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { createApp } from "../app/server";
import { draftWording } from "./edit-draft-policy";
import { DraftConflictError } from "../features/incidents/repository";
import type { IncidentView } from "../features/incidents/service";
import { drafts, publishes, type OperatorRole } from "../features/operators/permissions";
import { incidentDraftPolicy, type DraftCommit } from "./new-draft-policy";
import { draftInput, incidentResult, newComponents, readInput, schema } from "./incident-inputs";
import { pageClock, type PageClock } from "./page-clock";
import { componentStateLabel } from "../shared/component-state-label";

export function allowIncidentOperation(person: ToolContext["person"], publish = false) {
  const allowed = publish ? publishes : drafts;
  if (!person.active || !allowed(person.role as OperatorRole)) throw new ToolRefusal("native_permission_required");
}

/** Lamp prepares a private reminder draft ten minutes before a promised update. Until a person
 * touches it, it is nobody's work: it neither takes the public revision nor can be published here. */
export function untouchedPreparation(draft: IncidentView["draft"]) {
  return Boolean(draft?.agentPreparation && draft.updatedAt === draft.createdAt && !draft.scheduledPublishAt);
}

/** An incident to edit. Lamp's untouched preparation is left out of the wording but still fenced by its ID. */
export type EditableIncident = IncidentView & { storedDraftId: string };

export function incidentRevision(incident: IncidentView) {
  return `${incident.draft?.id ?? "-"}:${incident.updates.length}`;
}

function correctedUpdate(incident: IncidentView | null, id: string) {
  return incident?.updates.find(update => update.id === id);
}

/** Name the notice being corrected by its time and words, because an ID tells an approver nothing. */
export function correctionSummary(incident: IncidentView, id: string, time: PageClock) {
  const update = correctedUpdate(incident, id);
  return update ? `Corrects the update of ${time(update.publishedAt)}: ${update.customerImpact}` : `Corrects update ${id}`;
}

export function incidentDraftTool(runtime: ReturnType<typeof createApp>): ToolDefinition {
  const { components, incidents } = runtime.services;
  const existing = async (id: string, revision: string, author: string): Promise<EditableIncident> => {
    const stored = await incidents.get(id);
    const incident = stored && {
      ...stored, storedDraftId: stored.draft?.id ?? "-", draft: untouchedPreparation(stored.draft) ? null : stored.draft,
    };
    if (!incident || incident.draft && incident.draft.authorOperatorId !== author) throw new ToolRefusal("incident_not_found");
    // A person has reviewed or scheduled Lamp's words, so only a person takes them further.
    if (incident.draft?.agentPreparation || incidentRevision(incident) !== revision) throw new ToolRefusal("revision_conflict");
    if (incident.draft?.scheduledPublishAt) throw new ToolRefusal("incident_schedule_requires_operator");
    return incident;
  };
  /** Check what the caller chose against the live catalogue and the incident before anything is saved. */
  const choices = async (input: ReturnType<typeof draftInput.parse>, incident: IncidentView | null) => {
    if (incident && input.title !== undefined && incident.updates.length) {
      throw new ToolRefusal("incident_title_published", undefined, { reason: "This title is already public. Only an incident that has never been published can be renamed here." });
    }
    if (input.opened_at && Date.parse(input.opened_at) > Date.now()) {
      throw new ToolRefusal("invalid_arguments", undefined, { reason: "opened_at is in the future. Give the time the problem began, or leave it out." });
    }
    if (input.corrects_update_id && !correctedUpdate(incident, input.corrects_update_id)) {
      throw new ToolRefusal("corrected_update_not_found", undefined, { reason: "corrects_update_id must be a published update of this incident. lamp.incidents.list gives their IDs." });
    }
    const chosen = incident ? input.components ?? [] : newComponents(input);
    return Promise.all(chosen.map(async ({ id, state }) => {
      const component = await components.get(id);
      if (!component) throw new ToolRefusal("component_not_found");
      return { id, name: component.name, state };
    }));
  };

  async function run(args: Record<string, unknown>, ctx: ToolContext, commit?: DraftCommit) {
    allowIncidentOperation(ctx.person);
    const input = readInput(draftInput, args);
    const incident = input.id ? await existing(input.id, input.revision!, ctx.person.id) : null;
    const wording = commit && "edit" in commit ? commit.wording : draftWording(input, incident);
    const chosen = await choices(input, incident);
    try {
      if (incident) {
        if (commit && !("edit" in commit)) throw new ToolRefusal("approval_evidence_changed");
        const draft = await incidents.saveDraft(incident.id, wording, ctx.person.id, `${incident.storedDraftId}:${incident.updates.length}`, undefined, commit?.edit ?? true,
          { title: input.title, correctsUpdateId: input.corrects_update_id === undefined ? incident.draft?.correctsUpdateId : input.corrects_update_id });
        if (!draft) throw new ToolRefusal("incident_not_found");
        return { result: { id: incident.id, revision: `${draft.id}:${incident.updates.length}` } };
      }
      if (commit && !("create" in commit)) throw new ToolRefusal("approval_evidence_changed");
      // The states are the new incident's own claims, not changes staged against earlier ones.
      const { componentChanges: _claims, ...update } = wording;
      const created = await incidents.create({
        title: input.title!,
        openedAt: input.opened_at,
        pagePaths: [],
        components: chosen.map(({ id, state }) => ({ componentId: id, state, relationship: "Primary" })),
        update,
      }, ctx.person.id, true, commit?.create);
      return { result: { id: created.id, revision: incidentRevision(created) } };
    } catch (error) {
      if (error instanceof DraftConflictError) throw new ToolRefusal("revision_conflict");
      throw error;
    }
  }

  return {
    name: "lamp.incidents.draft",
    title: "Save a private incident draft",
    description: "Prepare the first notice or a later update in the operator console. For an existing incident, supply its ID and current revision. Set components to say how bad each one is, or that it is back. States are published with the notice and last until another update changes them or the incident is resolved. Set opened_at on a new incident when you know when the problem began. A title replaces the public title of an incident that was never published, including one an alert opened. To correct a published update, set corrects_update_id. Publishing an active notice requires an affected audience and a next update time.",
    scope: "lamp:draft",
    readOnly: false,
    classes: ["standard"],
    clauses: ["INCIDENT-001", "UPDATE-005", "AGENT-008"],
    inputSchema: {
      ...schema(draftInput),
      oneOf: [
        { required: ["title"], anyOf: [{ required: ["component_ids"] }, { required: ["components"] }], not: { anyOf: [{ required: ["id"] }, { required: ["revision"] }, { required: ["corrects_update_id"] }] } },
        { required: ["id", "revision"], not: { anyOf: [{ required: ["component_ids"] }, { required: ["opened_at"] }] } },
      ],
    },
    outputSchema: incidentResult,
    async target(args, ctx) {
      allowIncidentOperation(ctx.person);
      const { id, revision } = readInput(draftInput, args);
      return id ? { kind: "incident", id: (await existing(id, revision!, ctx.person.id)).id } : null;
    },
    classify(_args, ctx) {
      allowIncidentOperation(ctx.person);
      return [{ class: "standard", facts: { measure: 1 } }];
    },
    async summary(args, ctx) {
      allowIncidentOperation(ctx.person);
      const input = readInput(draftInput, args);
      const incident = input.id ? await existing(input.id, input.revision!, ctx.person.id) : null;
      const [chosen, time] = await Promise.all([choices(input, incident), pageClock(runtime.services.pageSettings)]);
      return {
        target: { ...(incident ? { id: incident.id } : {}), name: incident?.title ?? input.title! },
        items: [
          ...(incident && input.title !== undefined ? [`New public title: ${input.title}`] : []),
          ...(incident && input.corrects_update_id ? [correctionSummary(incident, input.corrects_update_id, time)] : []), input.body,
          ...(input.opened_at ? [`Began ${time(input.opened_at)}`] : []),
          ...(input.components ? chosen.map(({ id, name, state }) => `${name} shows as ${componentStateLabel(state)} (${id}) ${state}`) : []),
        ],
      };
    },
    effectPolicy: incidentDraftPolicy(run, allowIncidentOperation, existing),
    run,
  };
}
