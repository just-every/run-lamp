import { normalizeEmail, validImportEmail } from "../../subscribers/destination.ts";
import type { ReadSource } from "../source.ts";
import type { SorrySubscriber } from "./schema.ts";

/** Private, in-memory inputs for comparing choices. The reader has already
 * resolved exclusions and parent/child scope, including across pages. */
export function emailDecisions(source: ReadSource) {
  const outcomes = new Map(source.accounting?.filter(item => item.kind === "subscriber").map(item => [item.sourceId, item]));
  const candidates = new Map(source.data.subscribers.map(row => [row.id, row]));
  return source.records.filter(row => row.kind === "subscriber").map(({ sourceId, payload, location }) => {
    const outcome = outcomes.get(sourceId), candidate = candidates.get(sourceId);
    if (!outcome || !outcome.exclusion && !candidate) throw new Error("Incomplete subscriber accounting");
    const email = normalizeEmail((payload as SorrySubscriber).email ?? "");
    return {
      id: sourceId, email, file: location.artifact, components: [...candidate?.components ?? []].sort(),
      exclusion: outcome.exclusion ?? (validImportEmail(email) ? undefined : "invalid" as const),
    };
  });
}
