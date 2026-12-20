import { ToolRefusal, type ToolContext } from "../../../modules/agent-door/index.ts";
import { blankDraft, draftFromIncident, normalizeResolvedDraft } from "../features/incidents/draft";
import { retainedDraftEdit } from "../features/incidents/draft-retention.repository";
import type { IncidentView } from "../features/incidents/service";
import { evidenceDigest } from "./draft-evidence";
import type { draftInput } from "./incident-inputs";

type DraftInput = ReturnType<typeof draftInput.parse>;

export function draftWording(input: DraftInput, incident: IncidentView | null) {
  const previous = incident ? draftFromIncident(incident) : blankDraft;
  return normalizeResolvedDraft({
    ...previous,
    lifecycle: input.lifecycle ?? previous.lifecycle,
    customerImpact: input.body,
    affectedAudience: input.affected_audience ?? previous.affectedAudience,
    whatStillWorks: input.what_still_works ?? previous.whatStillWorks,
    details: input.details ?? previous.details,
    nextUpdateAt: input.next_update_at === undefined ? previous.nextUpdateAt : input.next_update_at,
  });
}

export async function draftEditEvidence(input: DraftInput, ctx: ToolContext, incident: IncidentView) {
  const wording = draftWording(input, incident);
  const retained = await retainedDraftEdit(ctx.db, incident.id, incident.draft?.id ?? "-", ctx.person.id, wording);
  if (!retained) throw new ToolRefusal("incident_draft_not_editable");
  const digest = await evidenceDigest(JSON.stringify([retained.snapshot, wording]));
  return { wording, digest, guard: retained.guard, soleCopy: retained.soleCopy };
}
