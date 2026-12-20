import { ToolRefusal, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { createApp } from "../app/server";
import { RecoveryCheckError } from "../features/brief/recovery-check";
import { agentPublicationRecipientLimit, AgentPublicationDeliveryError } from "../features/incidents/agent-publication.repository";
import { DraftConflictError } from "../features/incidents/repository";
import { IncidentPublicationAuthorityError, IncidentReviewRequiredError, InvalidIncidentUpdateError } from "../features/incidents/service";
import { allowIncidentOperation, incidentDraftTool, incidentRevision } from "./incident-drafts";
import { incidentResult, publicationInput, readInput, schema } from "./incident-inputs";

import { privateIncidentTools } from "./private-incident";

const publications = [
  { action: "declare", title: "Declare an incident", description: "Publish a saved first incident notice on the public status page." },
  { action: "update", title: "Publish an incident update", description: "Publish the saved non-resolution draft for a public incident." },
  { action: "resolve", title: "Resolve an incident", description: "Publish the saved resolution draft after Lamp's recovery check passes." },
] as const;

export function incidentTools(runtime: ReturnType<typeof createApp>, execution: Pick<ExecutionContext, "waitUntil">): ToolDefinition[] {
  const incidents = runtime.services.incidents;
  return [incidentDraftTool(runtime), ...privateIncidentTools(incidents), ...publications.map(({ action, title, description }): ToolDefinition => {
    async function load(args: Record<string, unknown>, author: string) {
      const input = readInput(publicationInput, args);
      const incident = await incidents.get(input.id);
      if (!incident || incident.draft && incident.draft.authorOperatorId !== author) throw new ToolRefusal("incident_not_found");
      const draft = incident.draft;
      if (!draft) throw new ToolRefusal("incident_draft_required");
      if (incidentRevision(incident) !== input.revision) throw new ToolRefusal("revision_conflict");
      if (draft.scheduledPublishAt) throw new ToolRefusal("incident_schedule_requires_operator");
      const first = incident.updates.length === 0;
      if ((action === "declare") !== first || (action === "resolve") !== (draft.lifecycle === "Resolved")) {
        throw new ToolRefusal("incident_lifecycle_conflict");
      }
      if (incident.pagePaths.some(path => path !== "public") || (!first && incident.publicHidden)) {
        throw new ToolRefusal("native_permission_required");
      }
      return { input, incident, draft };
    }

    // Base reclassifies approved calls under current native authority. The same
    // arguments object then carries that request's snapshot into execution.
    const plans = new WeakMap<Record<string, unknown>, Awaited<ReturnType<typeof load>> & { recipientLimit: number }>();
    return {
      name: `lamp.incidents.${action}`,
      title,
      description,
      scope: "lamp:publish",
      readOnly: false,
      classes: ["external", "live"],
      clauses: ["INCIDENT-001", "UPDATE-007", "UPDATE-008", "AGENT-008", ...(action === "resolve" ? ["AGENT-004"] : [])],
      inputSchema: schema(publicationInput),
      outputSchema: {
        ...incidentResult,
        properties: { ...incidentResult.properties, update_id: incidentResult.properties.id },
        required: [...incidentResult.required, "update_id"],
      },
      async target(args, ctx) {
        allowIncidentOperation(ctx.person, true);
        return { kind: "incident", id: (await load(args, ctx.person.id)).incident.id };
      },
      async classify(args, ctx, completed) {
        allowIncidentOperation(ctx.person, true);
        if (completed) return [...completed];
        const current = await load(args, ctx.person.id);
        const { incident, draft, input } = current;
        const componentIds = new Set([
          ...incident.components.flatMap(component => component.componentId ? [component.componentId] : []),
          ...draft.componentChanges.map(component => component.componentId),
        ]);
        // Native selection still runs in the publication batch. Zero makes
        // an incident follow, component delivery or responder post abort it.
        const recipientLimit = input.channels === "page_only" ? 0 : await agentPublicationRecipientLimit(ctx.db, incident.id, [...componentIds], input.channels ?? []);
        plans.set(args, { ...current, recipientLimit });
        return [
          { class: "external", facts: { measure: 1 + recipientLimit, counterparty: "public" } },
          { class: "live", facts: { measure: 1, service: "status-page" } },
        ];
      },
      async summary(args, ctx) {
        allowIncidentOperation(ctx.person, true);
        const plan = plans.get(args);
        if (!plan) throw new ToolRefusal("approval_evidence_changed");
        const { input, incident, draft } = plan;
        const staged = new Map(draft.componentChanges.map(component => [component.componentId, component]));
        const components = new Set(incident.components.map(component => component.componentId));
        const claims = incident.components.map(component => ({
          componentId: component.componentId,
          attachmentId: component.id,
          componentName: component.componentName,
          state: staged.get(component.componentId ?? "")?.state ?? component.state,
        }));
        claims.push(...draft.componentChanges.filter(component => !components.has(component.componentId)).map(
          component => ({ ...component, attachmentId: "-" }),
        ));
        return {
          target: { id: incident.id, name: incident.title },
          recipients: input.channels === "page_only" ? ["Public status page only"] : ["Public status page", ...(input.channels ?? []).map(channel => `Eligible ${channel} subscribers`), "Native incident and component subscriptions"],
          items: [draft.lifecycle, draft.affectedAudience, draft.customerImpact, draft.whatStillWorks, draft.details,
            draft.nextUpdateAt ?? "", draft.correctsUpdateId ?? "", ...claims.sort((left, right) =>
              (left.componentId ?? "").localeCompare(right.componentId ?? "") || left.attachmentId.localeCompare(right.attachmentId)
            ).map(component => `${component.componentName} (${component.componentId ?? "-"}, ${component.attachmentId}) ${action === "resolve" ? "Operational" : component.state}`),
          ].filter(Boolean),
        };
      },
      async run(args, ctx) {
        allowIncidentOperation(ctx.person, true);
        const plan = plans.get(args);
        if (!plan) throw new ToolRefusal("approval_evidence_changed");
        const { input, incident, draft, recipientLimit } = plan;
        try {
          const committed = await incidents.publishForApp(incident.id, ctx.person.id, {
            channels: input.channels === "page_only" ? [] : [...new Set(input.channels ?? [])],
            expectedVersion: input.revision,
            pagePaths: ["public"],
            agentPublication: {
              draftUpdatedAt: draft.updatedAt,
              reviewedAt: draft.reviewedAt,
              reviewedByOperatorId: draft.reviewedByOperatorId,
              correctsUpdateId: draft.correctsUpdateId,
              components: incident.components,
              updateCount: incident.updates.length,
              recipientLimit,
            },
          });
          if (!committed) throw new ToolRefusal("revision_conflict");
          execution.waitUntil(incidents.finishPublication(committed.update, true, true).catch(() => {
            console.error("Lamp could not finish incident publication. Scheduled work will retry.");
          }));
          return { result: { id: incident.id, update_id: committed.update.id, revision: `-:${incident.updates.length + 1}` } };
        } catch (error) {
          if (error instanceof AgentPublicationDeliveryError) {
            throw new ToolRefusal(input.channels === "page_only" && error.code === "publication_audience_changed"
              ? "publication_delivery_unsupported" : error.code);
          }
          if (error instanceof IncidentPublicationAuthorityError) throw new ToolRefusal("native_permission_required");
          if (error instanceof IncidentReviewRequiredError) throw new ToolRefusal("incident_review_required");
          if (error instanceof DraftConflictError) throw new ToolRefusal("revision_conflict");
          if (error instanceof RecoveryCheckError) throw new ToolRefusal("incident_recovery_required");
          if (error instanceof InvalidIncidentUpdateError) throw new ToolRefusal("incident_draft_incomplete");
          throw error;
        }
      },
    };
  })];
}
