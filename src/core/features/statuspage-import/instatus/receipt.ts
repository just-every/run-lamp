import type { PlanEntry } from "../../../../../modules/import-kit/src/types";
import type { Accounting } from "../rows";

interface Update {
  id: string;
  message?: string;
  messageHtml?: string | null;
}

/** Maintenance list rows can repeat the detail history. Each update is counted
 * once, from the authoritative detail, even if its parent cannot be carried. */
export function instatusUpdateItems(entry: PlanEntry, items: Accounting[]): Accounting[] {
  const kind = entry.source.kind;
  if (entry.erased || (kind !== "incident" && kind !== "maintenance")) return [];
  const { raw } = entry.source.payload as { raw?: { updates?: Update[]; detail?: { updates?: Update[] } } };
  const updates = kind === "maintenance" ? raw?.detail?.updates : raw?.updates;
  const parent = items.find(item => item.kind === kind);
  if (!updates || !parent) return [];
  return updates.map(update => {
    const withheld = parent.outcome === "skipped" || parent.outcome === "rejected";
    const rich = /<(?:a|audio|img|video|iframe|object|embed)\b/iu.test(update.messageHtml ?? "");
    return {
      kind: `${kind}-update`,
      sourceId: `${parent.sourceId}:${update.id}`,
      name: `Instatus ${kind} update`,
      outcome: withheld ? parent.outcome : rich ? "changed" : "imported",
      reason: withheld ? `Its ${kind} was not carried. ${parent.reason}`
        : rich ? "Original message carried. HTML links and embedded media were retained in the source data only."
        : "Original message and publication time carried over without notifications.",
    };
  });
}
