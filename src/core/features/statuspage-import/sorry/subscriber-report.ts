import type { ImportPlan } from "../../../../../modules/import-kit/src/d1/index";
import { sorryIntake } from "../door-plan";
import { inactiveSubscriberId, stableId, type Accounting, type NativeValue } from "../rows";
import type { SorryComponent, SorrySubscriber } from "./schema";
import { exclusions, inactiveReason, subscriberChoices, type Exclusion } from "./subscribers";

export interface NativeSubscription {
  id: string;
  destination: string;
  state: string;
  deactivation_reason: string | null;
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
  const { inactive, pageId } = sorryIntake(plan);
  if (!entries.length && !inactive) return;
  const unresolvedRows: { sourceId: string; code: Exclusion }[] = [];
  const totals = { source: entries.length, mapped: 0, suppressed: 0, unsupported: 0, duplicate: 0, unresolved: 0 };
  const reasons = new Map<Exclusion, number>();
  const selections = new Map<string, number>();
  const { ids, scope } = scopeOf(plan);
  const inputs = entries.map(entry => entry.source.payload as { raw?: SorrySubscriber; accounting?: Accounting[] });
  const choices = new Map(subscriberChoices(inputs.flatMap(item => item.raw ? [item.raw] : []), scope, inactive)
    .map(item => [item.row.id, item]));
  let all = 0, held = 0;
  for (const [index, entry] of entries.entries()) {
    const exclude = (code: Exclusion) => {
      const outcome = exclusions[code][0];
      totals[outcome]++;
      reasons.set(code, (reasons.get(code) ?? 0) + 1);
      if (outcome === "unresolved" && inactive) unresolvedRows.push({ sourceId: entry.source.sourceId, code });
    };
    if (entry.erased) { exclude("erased"); continue; }
    const item = inputs[index].accounting?.[0];
    const choice = choices.get(entry.source.sourceId);
    // A withdrawal in a catch-up can have no replacement effect. Its
    // suppression still wins over the kit's changed-target refusal.
    if (inactive && item?.exclusion) { exclude(item.exclusion); continue; }
    if (entry.rejection) { exclude(item?.outcome === "rejected" ? "capacity" : "refused"); continue; }
    if (item?.exclusion) { exclude(item.exclusion); continue; }
    if (choice?.exclusion) { exclude(choice.exclusion); continue; }
    if (!choice?.email || item?.outcome === "skipped" || item?.outcome === "rejected") { exclude("refused"); continue; }
    const effect = entry.effects.find(effect => effect.targetKind === "subscriber");
    const tables = (effect?.value as NativeValue | undefined)?.tables;
    const planned = tables?.subscribers?.[0];
    const current = review && effect ? undefined : native?.get(entry.source.sourceId);
    const row = review && effect ? planned : current;
    if (row?.state === "deactivated" && (!inactive || row.deactivation_reason !== inactiveReason)) {
      exclude("optedOut"); continue;
    }
    if (!row || row.state !== (inactive ? "deactivated" : "active") || row.destination !== choice.email ||
        (effect && row.id !== effect.targetId) || (inactive && (!pageId || row.id !== inactiveSubscriberId(pageId, entry.source.sourceId)))) {
      exclude(inactive ? "mismatch" : "missing"); continue;
    }
    const selected = current?.components ?? tables?.subscriber_components?.map(link => link.component_id) ?? [];
    const expected = new Set(choice.components.map(id => ids.get(id)));
    if (row.selection_mode !== (expected.size ? "selected" : "all") ||
        selected.length !== expected.size || new Set(selected).size !== expected.size || !selected.every(id => expected.has(String(id)))) {
      exclude("scope"); continue;
    }
    if (inactive) held++;
    else totals.mapped++;
    if (!expected.size) all++;
    else {
      const key = choice.components.sort().join(", ");
      selections.set(key, (selections.get(key) ?? 0) + 1);
    }
  }
  return {
    ...totals, subscriberMode: inactive ? "inactive" as const : "live" as const,
    inactive: held, ...(inactive ? { unresolvedRows } : {}), basis: review ? "review" as const : "native" as const,
    scope: { all, selected: totals.mapped + held - all, selections: [...selections].map(([componentIds, count]) => ({ componentIds, count })) },
    reasons: [...reasons].map(([code, count]) => ({ code, count, outcome: exclusions[code][0], action: exclusions[code][1] })),
  };
}
export type SubscriberReconciliation = NonNullable<ReturnType<typeof subscriberReconciliation>>;
