import type { ImportPlan } from "../../../../../modules/import-kit/src/d1/index";
import { stableId, type Accounting, type NativeValue } from "../rows";
import type { SorryComponent, SorrySubscriber } from "./schema";
import { exclusions, subscriberChoices, type Exclusion } from "./subscribers";

export interface NativeSubscription {
  id: string;
  destination: string;
  state: string;
  selection_mode: string;
  components: string[];
}

function scopeOf(plan: ImportPlan) {
  const ids = new Map<string, string>();
  const children = new Map<string, string[]>();
  for (const { source, erased } of plan.entries) {
    if (erased || (source.kind !== "component" && source.kind !== "group")) continue;
    const row = (source.payload as { raw?: SorryComponent }).raw;
    if (!row) continue;
    if (source.kind === "component") ids.set(row.id, stableId(`component:${row.id}`, row.created_at, "sorry"));
    if (row.parent_id) children.set(row.parent_id, [...children.get(row.parent_id) ?? [], row.id]);
  }
  const leaves = (id: string): string[] => ids.has(id) ? [id] : (children.get(id) ?? []).flatMap(leaves);
  return { ids, scope: new Map([...ids.keys(), ...children.keys()].map(id => [id, leaves(id)])) };
}

/** One disposition per original row. Never serialize destinations, raw field
 * values or target identifiers into the aggregate. A catch-up can retain an
 * earlier target without emitting an effect in the new job. */
export function subscriberReconciliation(plan: ImportPlan, native?: Map<string, NativeSubscription>, review = !native) {
  if (plan.namespace !== "sorry") return;
  const entries = plan.entries.filter(entry => entry.source.kind === "subscriber");
  if (!entries.length) return;
  const totals = { source: entries.length, mapped: 0, suppressed: 0, unsupported: 0, duplicate: 0, unresolved: 0 };
  const reasons = new Map<Exclusion, number>();
  const selections = new Map<string, number>();
  const { ids, scope } = scopeOf(plan);
  const inputs = entries.map(entry => entry.source.payload as { raw?: SorrySubscriber; accounting?: Accounting[] });
  const choices = new Map(subscriberChoices(inputs.flatMap(item => item.raw ? [item.raw] : []), scope)
    .map(item => [item.row.id, item]));
  const exclude = (code: Exclusion) => {
    totals[exclusions[code][0]]++;
    reasons.set(code, (reasons.get(code) ?? 0) + 1);
  };
  let all = 0;
  for (const [index, entry] of entries.entries()) {
    if (entry.erased) { exclude("erased"); continue; }
    const item = inputs[index].accounting?.[0];
    const choice = choices.get(entry.source.sourceId);
    if (entry.rejection) { exclude(item?.outcome === "rejected" ? "capacity" : "refused"); continue; }
    if (item?.exclusion) { exclude(item.exclusion); continue; }
    if (choice?.exclusion) { exclude(choice.exclusion); continue; }
    if (!choice?.email || item?.outcome === "skipped" || item?.outcome === "rejected") { exclude("refused"); continue; }
    const effect = entry.effects.find(effect => effect.targetKind === "subscriber");
    const tables = (effect?.value as NativeValue | undefined)?.tables;
    const planned = tables?.subscribers?.[0];
    const current = review && effect ? undefined : native?.get(entry.source.sourceId);
    const row = review && effect ? planned : current;
    if (row?.state === "deactivated") { exclude("optedOut"); continue; }
    if (!row || row.state !== "active" || row.destination !== choice.email || (effect && row.id !== effect.targetId)) {
      exclude("missing"); continue;
    }
    const selected = current?.components ?? tables?.subscriber_components?.map(link => link.component_id) ?? [];
    const expected = new Set(choice.components.map(id => ids.get(id)));
    if (row.selection_mode !== (expected.size ? "selected" : "all") ||
        selected.length !== expected.size || !selected.every(id => expected.has(String(id)))) {
      exclude("scope"); continue;
    }
    totals.mapped++;
    if (!expected.size) all++;
    else {
      const key = choice.components.sort().join(", ");
      selections.set(key, (selections.get(key) ?? 0) + 1);
    }
  }
  return {
    ...totals, basis: review ? "review" as const : "native" as const,
    scope: { all, selected: totals.mapped - all, selections: [...selections].map(([componentIds, count]) => ({ componentIds, count })) },
    reasons: [...reasons].map(([code, count]) => ({ code, count, outcome: exclusions[code][0], action: exclusions[code][1] })),
  };
}
export type SubscriberReconciliation = NonNullable<ReturnType<typeof subscriberReconciliation>>;
