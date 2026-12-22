import { ToolRefusal, type ToolContext } from "../../../modules/agent-door/index.ts";
import { blankDraft, draftFromIncident, normalizeResolvedDraft } from "../features/incidents/draft";
import { retainedDraftEdit } from "../features/incidents/draft-retention.repository";
import type { IncidentView } from "../features/incidents/service";
import type { EditableIncident } from "./incident-drafts";
import { evidenceDigest, withGuard } from "./draft-evidence";
import type { draftInput } from "./incident-inputs";

type DraftInput = ReturnType<typeof draftInput.parse>;

export function draftWording(input: DraftInput, incident: IncidentView | null) {
  const previous = incident ? draftFromIncident(incident) : blankDraft;
  const lifecycle = input.lifecycle ?? previous.lifecycle;
  if (lifecycle === "Resolved" && input.components?.some(component => component.state !== "Operational")) {
    throw new ToolRefusal("invalid_arguments", undefined, { reason: "Resolving returns every component to Operational. Use another lifecycle while a component is still affected." });
  }
  const chosen = new Set(input.components?.map(component => component.id));
  const kept = previous.componentChanges ?? [];
  return normalizeResolvedDraft({
    ...previous,
    lifecycle,
    componentChanges: [
      ...kept.filter(change => !chosen.has(change.componentId)),
      ...(input.components ?? []).map(({ id, state }) => ({ ...kept.find(change => change.componentId === id), componentId: id, state })),
    ],
    customerImpact: input.body,
    affectedAudience: input.affected_audience ?? previous.affectedAudience,
    whatStillWorks: input.what_still_works ?? previous.whatStillWorks,
    details: input.details ?? previous.details,
    nextUpdateAt: input.next_update_at === undefined ? previous.nextUpdateAt : input.next_update_at,
  });
}

export async function draftEditEvidence(input: DraftInput, ctx: ToolContext, incident: EditableIncident) {
  const wording = draftWording(input, incident);
  // A saved state is kept nowhere else, so the second catalogue may add one but not replace it.
  if (incident.draft?.componentChanges.some(change => input.components?.some(next => next.id === change.componentId && next.state !== change.state))) {
    throw new ToolRefusal("incident_draft_last_copy_requires_operator");
  }
  const retained = await retainedDraftEdit(ctx.db, incident.id, incident.storedDraftId, ctx.person.id, wording);
  if (!retained) throw new ToolRefusal("incident_draft_last_copy_requires_operator");
  const digest = await evidenceDigest(JSON.stringify([retained.snapshot, wording, input.title === undefined ? null : [incident.title, input.title],
    ...(input.corrects_update_id === undefined ? [] : [input.corrects_update_id])]));
  // The title changes only if it is still the one this plan saw.
  const guard = input.title === undefined ? retained.guard
    : withGuard(retained.guard, { sql: "EXISTS(SELECT 1 FROM incidents WHERE id=? AND title=?)", values: [incident.id, incident.title] });
  return { wording, digest, guard };
}
