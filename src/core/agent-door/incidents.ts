import { ToolRefusal, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { createApp } from "../app/server";
import { RecoveryCheckError } from "../features/brief/recovery-check";
import { agentPublicationRecipientLimit, hasPaidIncidentFollower, textCustomersLeftOut, AgentPublicationDeliveryError } from "../features/incidents/agent-publication.repository";
import { DraftConflictError } from "../features/incidents/repository";
import { RepeatedResolutionError, repeatedResolution } from "../features/incidents/repeated-resolution";
import { IncidentPublicationAuthorityError, IncidentReviewRequiredError, InvalidIncidentUpdateError } from "../features/incidents/service";
import { audienceCeiling, audienceSummary } from "./audience.repository";
import { allowIncidentOperation, correctionSummary, incidentDraftTool, incidentRevision, untouchedPreparation } from "./incident-drafts";
import { claimReceipt, incidentClaims, hiddenIncidentNote, textCustomersNote } from "./incident-claims";
import { recoveryRefusal } from "./recovery-hold";
import { publicationInput, publicationResult, readInput, schema } from "./incident-inputs";
import { pageClock } from "./page-clock";
import { componentStateLabel } from "../shared/component-state-label";

import { privateIncidentTools } from "./private-incident";

const publications = [
  { action: "declare", title: "Declare an incident", description: "Publish a saved first incident notice, with its component states, on the public status page. The answer says so if every component is hidden and customers cannot see it." },
  { action: "update", title: "Publish an incident update", description: "Publish the saved non-resolution draft and its component states for a public incident. A published state lasts until an update changes it or the incident is resolved, even after a linked monitor recovers." },
  { action: "resolve", title: "Resolve an incident", description: "Publish the saved resolution draft after Lamp's recovery check passes. Every linked monitor must have been recovered for five minutes. Until then the refusal gives can_close_at." },
] as const;

/** Followers hear the end once. The agent learns that, and which act fits what it wants to say. */
const alreadyResolved = (repeated: RepeatedResolutionError) => new ToolRefusal("incident_already_resolved", undefined, {
  reason: "This incident has already ended, and followers hear that once. Nothing was published and nobody was written to again. To put a published update right, save new wording with corrects_update_id. To add new wording to the page alone, publish it with channels page_only. If the problem is back, publish Investigating, and its next end does reach followers. Any other message to them after the end is a person's to send.",
  resolved_at: repeated.resolvedAt,
});

export function incidentTools(runtime: ReturnType<typeof createApp>, execution: Pick<ExecutionContext, "waitUntil">): ToolDefinition[] {
  const incidents = runtime.services.incidents;
  return [incidentDraftTool(runtime), ...privateIncidentTools(incidents), ...publications.map(({ action, title, description }): ToolDefinition => {
    async function load(args: Record<string, unknown>, author: string) {
      const input = readInput(publicationInput, args);
      const incident = await incidents.get(input.id);
      if (incident && untouchedPreparation(incident.draft)) throw new ToolRefusal("incident_draft_required");
      if (!incident || incident.draft && incident.draft.authorOperatorId !== author) throw new ToolRefusal("incident_not_found");
      const draft = incident.draft;
      if (!draft) throw new ToolRefusal("incident_draft_required");
      if (draft.agentPreparation || incidentRevision(incident) !== input.revision) throw new ToolRefusal("revision_conflict");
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
    const plans = new WeakMap<Record<string, unknown>, Awaited<ReturnType<typeof load>> & { recipientLimit: number; start: string | null; hidden: boolean }>();
    return {
      name: `lamp.incidents.${action}`,
      title,
      description,
      scope: "lamp:publish",
      readOnly: false,
      classes: ["external", "live"],
      clauses: ["INCIDENT-001", "UPDATE-007", "UPDATE-008", "AGENT-008", ...(action === "resolve" ? ["AGENT-004"] : [])],
      inputSchema: schema(publicationInput),
      outputSchema: publicationResult,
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
        // The publisher refuses these after approval; the answer is already known here.
        if (await hasPaidIncidentFollower(ctx.db, incident.id)) throw new ToolRefusal("paid_notification_requires_operator");
        if (!draft.affectedAudience.trim() || !draft.customerImpact.trim()) throw new ToolRefusal("incident_draft_incomplete");
        // Native selection still runs in the publication batch. Zero makes
        // an incident follow, component delivery or responder post abort it.
        const recipientLimit = input.channels === "page_only" ? 0
          : audienceCeiling(await agentPublicationRecipientLimit(ctx.db, incident.id, [...componentIds], input.channels ?? []));
        const repeated = repeatedResolution(incident, draft, incident.updates, recipientLimit > 0);
        if (repeated) throw alreadyResolved(repeated);
        const [start, visibility] = await Promise.all([
          incident.updates.length ? null : incidents.knownStart(incident.id),
          Promise.all([...componentIds].map(async id => (await runtime.services.components.get(id))?.internal ?? false)),
        ]);
        // A deleted component keeps its name on the page, so only a known hidden one counts.
        const hidden = visibility.length > 0 && visibility.every(Boolean) && incident.components.every(component => component.componentId);
        plans.set(args, { ...current, recipientLimit, start, hidden });
        return [
          { class: "external", facts: { measure: 1 + recipientLimit, counterparty: "public" } },
          { class: "live", facts: { measure: 1, service: "status-page" } },
        ];
      },
      async summary(args, ctx) {
        allowIncidentOperation(ctx.person, true);
        const plan = plans.get(args);
        if (!plan) throw new ToolRefusal("approval_evidence_changed");
        const { input, incident, draft, recipientLimit, start, hidden } = plan;
        const claims = incidentClaims(incident, draft);
        const time = await pageClock(runtime.services.pageSettings);
        return {
          target: { id: incident.id, name: incident.title },
          recipients: hidden ? ["Nobody yet: every affected component is hidden from the public page"] : input.channels === "page_only" ? ["Public status page only"] : ["Public status page", ...(input.channels ?? []).map(channel => `Eligible ${channel} subscribers`), "People who follow this incident or its components", audienceSummary(recipientLimit, "notices in all"), "No text messages: a person sends those from Lamp"],
          items: [draft.lifecycle, start ? `Began ${time(start)}` : "", draft.affectedAudience, draft.customerImpact, draft.whatStillWorks, draft.details,
            draft.nextUpdateAt ? `Next update by ${time(draft.nextUpdateAt)}` : "", draft.correctsUpdateId ? correctionSummary(incident, draft.correctsUpdateId, time) : "",
            ...claims.map(component => `${component.componentName} shows as ${componentStateLabel(component.state)} (${component.componentId ?? "-"}, ${component.attachmentId}) ${component.state}`),
          ].filter(Boolean),
        };
      },
      async run(args, ctx) {
        allowIncidentOperation(ctx.person, true);
        const plan = plans.get(args);
        if (!plan) throw new ToolRefusal("approval_evidence_changed");
        const { input, incident, draft, recipientLimit, hidden } = plan;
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
          const textCustomers = input.channels === "page_only" ? 0 : await textCustomersLeftOut(ctx.db, committed.update.id);
          return { result: { id: incident.id, update_id: committed.update.id, revision: `-:${incident.updates.length + 1}`,
            ...claimReceipt(ctx, incident, draft.lifecycle, incidentClaims(incident, draft)),
            ...(hidden ? { note: hiddenIncidentNote } : {}),
            ...(textCustomers ? { text_customers_not_told: textCustomers, text_customers_note: textCustomersNote } : {}) } };
        } catch (error) {
          if (error instanceof AgentPublicationDeliveryError) {
            throw new ToolRefusal(input.channels === "page_only" && error.code === "publication_audience_changed"
              ? "publication_delivery_unsupported" : error.code);
          }
          if (error instanceof IncidentPublicationAuthorityError) throw new ToolRefusal("native_permission_required");
          if (error instanceof IncidentReviewRequiredError) throw new ToolRefusal("incident_review_required");
          if (error instanceof RepeatedResolutionError) throw alreadyResolved(error);
          if (error instanceof DraftConflictError) throw new ToolRefusal("revision_conflict");
          if (error instanceof RecoveryCheckError) throw await recoveryRefusal(ctx, incident.id, error.recovery);
          if (error instanceof InvalidIncidentUpdateError) throw new ToolRefusal("incident_draft_incomplete");
          throw error;
        }
      },
    };
  })];
}
