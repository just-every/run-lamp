/** Rows under the incident or maintenance window they belong to, in their given order. */
export function byOwner<Row extends { ownerId: string }>(rows: Row[]) {
  const owned = new Map<string, Row[]>();
  for (const row of rows) {
    const list = owned.get(row.ownerId);
    if (list) list.push(row); else owned.set(row.ownerId, [row]);
  }
  return owned;
}
