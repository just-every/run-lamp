import type { StoredIncidentUpdate } from "./repository";

type Wording = Pick<StoredIncidentUpdate, "affectedAudience" | "customerImpact" | "whatStillWorks" | "details">;

const words = ({ affectedAudience, customerImpact, whatStillWorks, details }: Wording) =>
  JSON.stringify([affectedAudience, customerImpact, whatStillWorks, details].map(text => text.trim().replace(/\s+/g, " ")));

/** The incident already ended, and this publication would only say so again. */
export class RepeatedResolutionError extends Error {
  constructor(readonly resolvedAt: string, sameTextAt?: string) {
    super(`This incident was already resolved${sameTextAt ? ` with this text at ${sameTextAt}` : ` at ${resolvedAt}`}. Nothing was published and nobody was written to again. To send followers another update, change the text. To reopen the incident, publish Investigating.`);
  }
}

/** Followers hear the end of an incident once. The same text never goes out again until the incident is reopened.
 * New text is an update a person knowingly sends; an agent sends one only as a linked correction, or where it writes to nobody.
 * Updates are newest first. */
export function repeatedResolution(incident: { lifecycle: string; resolvedAt: string | null },
  draft: Wording & { lifecycle: string; correctsUpdateId: string | null }, updates: readonly StoredIncidentUpdate[], agentWrites: boolean): RepeatedResolutionError | null {
  if (incident.lifecycle !== "Resolved" || draft.lifecycle !== "Resolved") return null;
  const reopened = updates.findIndex(update => update.lifecycle !== "Resolved");
  const ends = reopened < 0 ? updates : updates.slice(0, reopened);
  if (!ends.length) return null;
  const said = ends.find(update => words(update) === words(draft));
  if (!said && (!agentWrites || draft.correctsUpdateId)) return null;
  return new RepeatedResolutionError(incident.resolvedAt ?? ends[0].publishedAt, said?.publishedAt);
}
