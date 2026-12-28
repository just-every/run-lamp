import { ulidSchema } from "../../../shared/ids";
import { z } from "zod";
import { inactiveSubscriberId, mapSubscriber, stableId, type Row } from "../rows";
import { sealedDefaults } from "../native-tables";
import type { ReadSource } from "../source";
import { exclusions, type Exclusion } from "./subscribers";
import { canonicalJson, sha256 } from "../../../../../modules/import-kit/src/d1/index";

export const batchInput = z.strictObject({ batch_id: z.uuid() });
export const stageInput = batchInput.extend({ reviewed_fingerprint: z.string().regex(/^[a-f0-9]{64}$/) });
export type StageInput = z.infer<typeof stageInput>;
const count = z.number().int().nonnegative();
export const originalSchema = z.strictObject({
  source: count, inactive: count, suppressed: count, unresolved: count, duplicate: count, unsupported: count,
  all: count, selected: count,
  selections: z.array(z.strictObject({ components: z.array(ulidSchema), count })),
  reasons: z.array(z.strictObject({
    code: z.enum(Object.keys(exclusions) as Exclusion[]),
    outcome: z.enum(["suppressed", "duplicate", "unsupported", "unresolved"]), count
  })),
});
// Disjoint receipts keep inactive grants and previously saved batches inactive.
export const activeOriginalSchema = originalSchema.extend({ active: count, inactive: z.literal(0) });
export const receiptSchema = stageInput.extend({ staged: count });
export const reportSchema = stageInput.extend({
  original: originalSchema, evidence: z.enum(["retained", "expired"]), mapping: z.enum(["verified", "changed", "unavailable"]),
  inactive: count, reversible: count, changed_or_missing: count, reversed: count, undo_complete: z.boolean(),
});
export type ActiveOriginal = z.infer<typeof activeOriginalSchema>;
export type ActiveReconciliation = Omit<z.infer<typeof reportSchema>, keyof StageInput | "inactive" | "original"> &
  { original: ActiveOriginal; active: number };

export function memberHash(row: Row, links: Row[]) {
  return sha256(canonicalJson([{ ...sealedDefaults.subscribers, ...row },
    [...links].sort((a, b) => String(a.id).localeCompare(String(b.id)))]));
}

/** Both choices use the private reader's stricter consent and leaf selections.
 * Only an explicit carry uses the whole-source active subscriber mapper. */
export function preferences(source: ReadSource, components: Map<string, { id: string }>, existing: Row[], at: string,
  carry?: { withdrawn: ReadonlySet<string> }) {
  const page = source.data.inactiveSorryPage;
  if (!page) throw new Error("INVALID_PREFERENCE");
  const occupied = new Set(existing.map(row => row.id));
  const destinations = new Map<string, null>(), countedDestinations = new Set<string>();
  for (const row of existing) {
    const address = String(row.destination).trim().toLowerCase();
    destinations.set(address, null);
    if (row.state !== "deactivated") countedDestinations.add(address);
  }
  for (const row of existing) if (row.state === "deactivated") countedDestinations.delete(String(row.destination).trim().toLowerCase());
  const summary: z.infer<typeof originalSchema> = {
    source: 0, inactive: 0, suppressed: 0, unresolved: 0,
    duplicate: 0, unsupported: 0, all: 0, selected: 0, selections: [], reasons: []
  };
  const rows: Row[] = [], links: Row[] = [];
  const hashes = new Map<string, string>();
  const choices = new Map<string, number>();
  const candidates = new Map(source.data.subscribers.map(s => [s.id, s]));
  const identify = (key: string, since: string) => stableId(key, since, "sorry");
  for (const item of source.accounting ?? []) {
    if (item.kind !== "subscriber") continue;
    summary.source++;
    const candidate = candidates.get(item.sourceId);
    const mapped = candidate && mapSubscriber(candidate, components, { destinations, countedDestinations }, at, identify, "sorry", carry ? undefined : page);
    const code = item.exclusion ?? mapped?.accounting[0].exclusion ??
      (carry && candidate?.email && carry.withdrawn.has(candidate.email.trim().toLowerCase()) ? "withdrawn" : undefined) ??
      (occupied.has(mapped?.value?.tables.subscribers[0]?.id ?? null) ||
        carry && occupied.has(inactiveSubscriberId(page, item.sourceId)) ? "mismatch" : undefined);
    if (code) {
      const outcome = exclusions[code][0];
      summary[outcome]++;
      const reason = summary.reasons.find(r => r.code === code);
      if (reason) reason.count++;
      else summary.reasons.push({ code, outcome, count: 1 });
      continue;
    }
    const tables = mapped?.value?.tables;
    if (!tables || tables.subscribers[0].state !== (carry ? "active" : "deactivated")) throw new Error("INVALID_PREFERENCE");
    const [row] = tables.subscribers, selected = tables.subscriber_components;
    rows.push(row);
    links.push(...selected);
    hashes.set(String(row.id), memberHash(row, selected));
    if (!carry) summary.inactive++;
    if (!selected.length) summary.all++;
    else {
      summary.selected++;
      const key = selected.map(link => link.component_id).sort().join(",");
      choices.set(key, (choices.get(key) ?? 0) + 1);
    }
  }
  summary.selections = [...choices].map(([key, count]) => ({ components: key.split(","), count }));
  return { summary: carry ? { ...summary, active: rows.length } : summary, rows, links, hashes };
}
