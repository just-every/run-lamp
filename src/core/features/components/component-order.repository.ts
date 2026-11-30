import { componentPageEntries } from "../../shared/component-order";

export type ComponentOrderKind = "components" | "groups";

async function applyOrder(binding: D1Database, statements: D1PreparedStatement[]) {
  try {
    await binding.batch(statements);
  } catch (cause) {
    if (cause instanceof Error && cause.message.includes("malformed JSON")) {
      throw new Error("Ordering changed in another tab. Refresh and try again.");
    }
    throw cause;
  }
}

export async function reorderComponents(binding: D1Database, kind: ComponentOrderKind, expectedIds: string[], orderedIds: string[], groupId: string | null) {
  const timestamp = new Date().toISOString();
  if (kind === "groups") {
    const hasMixedOrder = "EXISTS (SELECT 1 FROM components WHERE group_id IS NULL AND page_order IS NOT NULL)";
    const { results } = await binding.prepare(`
      SELECT display_order AS position, ${hasMixedOrder} AS mixed FROM component_groups ORDER BY display_order
    `).all<{ position: number; mixed: number }>();
    const mixed = results[0]?.mixed === 1;
    const previous = expectedIds.map((id, index) => [id, results[index]?.position]);
    await applyOrder(binding, [
      binding.prepare(`SELECT CASE WHEN (
        SELECT json_group_array(json_array(id, display_order)) FROM (SELECT id, display_order FROM component_groups ORDER BY display_order)
      ) = ? AND ${hasMixedOrder} = ? THEN 1 ELSE json('Ordering changed.') END`).bind(JSON.stringify(previous), Number(mixed)),
      binding.prepare("UPDATE component_groups SET display_order = -rowid - 1"),
      ...orderedIds.map((id, index) => binding.prepare("UPDATE component_groups SET display_order = ?, updated_at = ? WHERE id = ?")
        .bind(mixed ? results[index]?.position ?? null : index, timestamp, id)),
    ]);
    return;
  }

  await applyOrder(binding, [
    binding.prepare(`SELECT CASE WHEN (
      SELECT json_group_array(id) FROM (SELECT id FROM components WHERE group_id IS ? ORDER BY display_order, id)
    ) = ? THEN 1 ELSE json('Ordering changed.') END`).bind(groupId, JSON.stringify(expectedIds)),
    ...orderedIds.map((id, index) => binding.prepare("UPDATE components SET display_order = ?, updated_at = ? WHERE id = ?").bind(index, timestamp, id)),
  ]);
}

export async function reorderComponentPage(binding: D1Database, kind: ComponentOrderKind, id: string, expectedIds: string[], orderedIds: string[]) {
  type OrderedRow = { id: string; name: string; displayOrder: number };
  type StandaloneRow = OrderedRow & { groupId: null; pageOrder: number | null };

  const [groups, components] = await binding.batch([
    binding.prepare("SELECT id, name, display_order AS displayOrder FROM component_groups ORDER BY id"),
    binding.prepare("SELECT id, name, group_id AS groupId, display_order AS displayOrder, page_order AS pageOrder FROM components WHERE group_id IS NULL ORDER BY id"),
  ]);
  const groupRows = groups.results as OrderedRow[];
  const componentRows = components.results as StandaloneRow[];
  const entries = componentPageEntries(groupRows, componentRows);
  if (entries.length !== expectedIds.length || entries.some((entry, index) => entry.item.id !== expectedIds[index])) {
    throw new Error("Ordering changed in another tab. Refresh and try again.");
  }
  const entryKinds = new Map(entries.map(entry => [entry.item.id, entry.kind]));
  if (entryKinds.get(id) !== (kind === "groups" ? "group" : "component")) throw new Error("Choose a group or an ungrouped component on this page.");

  const groupOrder: Array<[string, number]> = [];
  const componentOrder: Array<[string, number]> = [];
  for (const [position, entryId] of orderedIds.entries()) {
    (entryKinds.get(entryId) === "group" ? groupOrder : componentOrder).push([entryId, position]);
  }
  const timestamp = new Date().toISOString();
  // Compare only the catalogue facts that determine the page order.
  await applyOrder(binding, [
    binding.prepare(`SELECT CASE WHEN (
      SELECT json_group_array(json_array(id, name, display_order))
      FROM (SELECT id, name, display_order FROM component_groups ORDER BY id)
    ) = ? AND (
      SELECT json_group_array(json_array(id, name, display_order, page_order))
      FROM (SELECT id, name, display_order, page_order FROM components WHERE group_id IS NULL ORDER BY id)
    ) = ? THEN 1 ELSE json('Ordering changed.') END`).bind(
      JSON.stringify(groupRows.map(row => [row.id, row.name, row.displayOrder])),
      JSON.stringify(componentRows.map(row => [row.id, row.name, row.displayOrder, row.pageOrder])),
    ),
    binding.prepare("UPDATE component_groups SET display_order = -rowid - 1"),
    binding.prepare(`UPDATE component_groups SET display_order = json_extract(ordered.value, '$[1]'), updated_at = ?
      FROM json_each(?) AS ordered WHERE component_groups.id = json_extract(ordered.value, '$[0]')`).bind(timestamp, JSON.stringify(groupOrder)),
    binding.prepare(`UPDATE components SET page_order = json_extract(ordered.value, '$[1]'), updated_at = ?
      FROM json_each(?) AS ordered WHERE components.id = json_extract(ordered.value, '$[0]')`).bind(timestamp, JSON.stringify(componentOrder)),
  ]);
}
