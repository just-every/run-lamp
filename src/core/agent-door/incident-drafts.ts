import { ToolRefusal, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { createApp } from "../app/server";
import { blankDraft, draftFromIncident, normalizeResolvedDraft } from "../features/incidents/draft";
import { DraftConflictError } from "../features/incidents/repository";
import type { IncidentView } from "../features/incidents/service";
import { drafts, publishes, type OperatorRole } from "../features/operators/permissions";
import { newDraftPolicy } from "./new-draft-policy";
import type { IncidentRepository } from "../features/incidents/repository";
import { draftInput, incidentResult, readInput, schema } from "./incident-inputs";

export function allowIncidentOperation(person: ToolContext["person"], publish = false) {
  const allowed = publish ? publishes : drafts;
  if (!person.active || !allowed(person.role as OperatorRole)) throw new ToolRefusal("native_permission_required");
}

export function incidentRevision(incident: IncidentView) {
  return `${incident.draft?.id ?? "-"}:${incident.updates.length}`;
}

export function incidentDraftTool(runtime: ReturnType<typeof createApp>): ToolDefinition {
  const { components, incidents } = runtime.services;
  const existing = async (id: string, revision: string) => {
    const incident = await incidents.get(id);
    if (!incident) throw new ToolRefusal("incident_not_found");
    if (incidentRevision(incident) !== revision) throw new ToolRefusal("revision_conflict");
    if (incident.draft?.scheduledPublishAt) throw new ToolRefusal("incident_schedule_requires_operator");
    return incident;
  };

  async function run(args: Record<string, unknown>, ctx: ToolContext, preparation?: Parameters<IncidentRepository["create"]>[5]) {
    allowIncidentOperation(ctx.person);
    const input = readInput(draftInput, args);
    const incident = input.id ? await existing(input.id, input.revision!) : null;
    const previous = incident ? draftFromIncident(incident) : blankDraft;
    const wording = normalizeResolvedDraft({
      ...previous,
      lifecycle: input.lifecycle ?? previous.lifecycle,
      customerImpact: input.body,
      affectedAudience: input.affected_audience ?? previous.affectedAudience,
      whatStillWorks: input.what_still_works ?? previous.whatStillWorks,
      details: input.details ?? previous.details,
      nextUpdateAt: input.next_update_at === undefined ? previous.nextUpdateAt : input.next_update_at,
    });
    try {
      if (incident) {
        const draft = await incidents.saveDraft(incident.id, wording, ctx.person.id, input.revision!, undefined, true);
        if (!draft) throw new ToolRefusal("incident_not_found");
        return { result: { id: incident.id, revision: `${draft.id}:${incident.updates.length}` } };
      }
      const componentIds = input.component_ids!;
      const selected = await Promise.all(componentIds.map(id => components.get(id)));
      if (selected.some(component => !component)) throw new ToolRefusal("component_not_found");
      const created = await incidents.create({
        title: input.title!,
        pagePaths: [],
        components: componentIds.map(componentId => ({ componentId, state: "Operational", relationship: "Primary" })),
        update: wording,
      }, ctx.person.id, true, preparation);
      return { result: { id: created.id, revision: incidentRevision(created) } };
    } catch (error) {
      if (error instanceof DraftConflictError) throw new ToolRefusal("revision_conflict");
      throw error;
    }
  }

  return {
    name: "lamp.incidents.draft",
    title: "Save a private incident draft",
    description: "Prepare the first notice or a later update in the operator console. For an existing incident, supply its ID and current revision. Publishing an active notice requires an affected audience and a next update time.",
    scope: "lamp:draft",
    readOnly: false,
    classes: ["standard"],
    clauses: ["INCIDENT-001", "UPDATE-005", "AGENT-008"],
    inputSchema: {
      ...schema(draftInput),
      oneOf: [
        { required: ["title", "component_ids"], not: { anyOf: [{ required: ["id"] }, { required: ["revision"] }] } },
        { required: ["id", "revision"], not: { anyOf: [{ required: ["title"] }, { required: ["component_ids"] }] } },
      ],
    },
    outputSchema: incidentResult,
    async target(args, ctx) {
      allowIncidentOperation(ctx.person);
      const { id, revision } = readInput(draftInput, args);
      return id ? { kind: "incident", id: (await existing(id, revision!)).id } : null;
    },
    classify(_args, ctx) {
      allowIncidentOperation(ctx.person);
      return [{ class: "standard", facts: { measure: 1 } }];
    },
    async summary(args, ctx) {
      allowIncidentOperation(ctx.person);
      const input = readInput(draftInput, args);
      const incident = input.id ? await existing(input.id, input.revision!) : null;
      return {
        target: { ...(incident ? { id: incident.id } : {}), name: incident?.title ?? input.title! },
        items: [input.body],
      };
    },
    effectPolicy: newDraftPolicy(run, allowIncidentOperation),
    run,
  };
}
