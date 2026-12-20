import { z } from "zod";
import { canonicalJson } from "../../../../../modules/import-kit/src/provenance/identity.ts";
import { sorryId, type ObjectValue } from "./schema.ts";

// A review needs an explicit ID that also fits the import door's pageId.
export const preferencePageId = sorryId.max(64);

type ComponentRow = { kind: string; sourceId: string; payload: unknown };

function index(rows: readonly ComponentRow[]) {
  const byId = new Map<string, ComponentRow>();
  for (const row of rows) {
    if ((row.kind !== "component" && row.kind !== "group") || byId.has(row.sourceId)) throw new Error("INVALID_COMPONENT_SET");
    byId.set(row.sourceId, row);
  }
  return byId;
}

const uptime = z.strictObject({
  timeframe_start: z.iso.date(), timeframe_end: z.iso.date(), url: z.url(),
  percentage_uptime: z.strictObject({ percent: z.number().min(0).max(100), words: z.string() }),
}).nullable();
const navigation = z.strictObject({
  children: z.strictObject({ href: z.string(), count: z.int().nonnegative() }),
});

// Only the public response adds child navigation and the uptime display.
// Compare shared fields in full, including any future or nested metadata.
// Never project the records used for source hashes, custody or review binding.
function matches(published: ComponentRow, management: ComponentRow, children: number) {
  if (published.kind !== management.kind) return false;
  const comparable = { ...published.payload as ObjectValue };
  const incoming = management.payload as ObjectValue;
  if (!Object.hasOwn(incoming, "links")) {
    const links = navigation.safeParse(comparable.links);
    if (links.success && links.data.children.count === children &&
      links.data.children.href === `/api/v1/components?filter[parent_id_eq]=${published.sourceId}`) delete comparable.links;
  }
  if (!Object.hasOwn(incoming, "metrics_summary") && uptime.safeParse(comparable.metrics_summary).success)
    delete comparable.metrics_summary;
  return canonicalJson(comparable) === canonicalJson(incoming);
}

export function compareSorryComponents(retained: readonly ComponentRow[], incoming: readonly ComponentRow[]) {
  const prior = index(retained), current = index(incoming);
  const children = new Map<string, number>();
  for (const { payload } of retained) {
    const parent = (payload as ObjectValue).parent_id;
    if (typeof parent === "string") children.set(parent, (children.get(parent) ?? 0) + 1);
  }
  let unchanged = 0, changed = 0, publicOnly = 0;
  for (const [id, record] of prior) {
    const counterpart = current.get(id);
    if (!counterpart) publicOnly++;
    else if (!matches(record, counterpart, children.get(id) ?? 0)) changed++;
    else unchanged++;
  }
  const managementOnly = current.size - unchanged - changed;
  return {
    matches: !publicOnly && !managementOnly && !changed,
    publicRows: prior.size, managementRows: current.size, publicOnly, managementOnly, changed, unchanged,
  };
}
