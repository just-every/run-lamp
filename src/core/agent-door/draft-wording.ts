import { blankDraft, draftFromIncident, normalizeResolvedDraft } from "../features/incidents/draft";
import type { IncidentView } from "../features/incidents/service";
import type { draftInput } from "./incident-inputs";
import { refusal } from "./refusals";

type DraftInput = ReturnType<typeof draftInput.parse>;

export function draftWording(input: DraftInput, incident: IncidentView | null) {
  const previous = incident ? draftFromIncident(incident) : blankDraft;
  const lifecycle = input.lifecycle ?? previous.lifecycle;
  if (lifecycle === "Resolved" && input.components?.some(component => component.state !== "Operational")) {
    throw refusal("invalid_arguments", { reason: "Resolving returns every component to Operational. Use another lifecycle while a component is still affected." });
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
