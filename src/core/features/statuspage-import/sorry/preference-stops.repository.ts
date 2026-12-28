import { sha256, type D1Sql } from "../../../../../modules/import-kit/src/d1/index";
import { exactRows } from "../../../../../modules/import-kit/src/d1/sets";
import { sql } from "../../../../../modules/import-kit/src/door/store";
import { createImportDoorRepository } from "../door.repository";
import { readStops } from "../stopped-subscribers";
import type { SavedFile } from "../source";
import { parseSorryJson } from "./json";
import { requireEvidence } from "./preference-evidence";
import { activePlanId, inactiveSubscriberSchema, object } from "./schema";
import { withdrawnEmail } from "./subscribers";

/** A previously applied list can show a stop even when no subscriber was
 * written, including after undo. Keep addresses in the original custody. */
export async function previousPreferences(db: D1Database, installation: string, key: string, page: string, guards: D1Sql[]) {
  const withdrawn = new Set((await readStops(db, "sorry", page)).left.keys());
  const activeBatches: string[] = [];
  // Old inactive batches can predate a recognized withdrawal field. Their
  // original suppressed count alone cannot establish that a list is safe.
  const scope = sql("installation=? AND door_key=? AND operation_id IS NOT NULL", installation, key);
  const { results } = await db.prepare(`SELECT id,upload_id,bundle_hash FROM sorry_preference_batches WHERE ${scope.sql}`)
    .bind(...scope.params!).all<{ id: string; upload_id: string; bundle_hash: string }>();
  guards.push(...exactRows("sorry_preference_batches", ["id", "upload_id", "bundle_hash"], results, scope));
  const uploads = createImportDoorRepository(db);
  for (const batch of results) {
    const bytes = await uploads.uploadBytes(key, "sorry", batch.upload_id);
    requireEvidence(bytes && sha256(bytes) === batch.bundle_hash);
    const input = JSON.parse(new TextDecoder().decode(bytes)) as { pageId: string; files: SavedFile[] };
    if (input.pageId !== page) continue;
    if (activePlanId.safeParse(batch.id).success) activeBatches.push(batch.id);
    for (const file of input.files) {
      if (!file.name.startsWith("sorry-subscribers")) continue;
      const rows = object(parseSorryJson(file.text)).response;
      for (const row of inactiveSubscriberSchema.array().parse(rows)) {
        const address = withdrawnEmail(row);
        if (address) withdrawn.add(address);
      }
    }
  }
  return { withdrawn, activeBatches };
}
