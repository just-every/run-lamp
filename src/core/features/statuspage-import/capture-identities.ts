import { canonicalJson } from "../../../../modules/import-kit/src/provenance/identity";
import type { SourceRecord } from "../../../../modules/import-kit/src/types";

export interface CaptureOverlap {
  rows: number;
  updates: Set<string>;
}

/** A page's incidents/scheduled and incidents resources can overlap, as can
 * pages of the same list. Only identical copies describe one source record.
 * Keep the originals for custody, and account for the overlap in the review. */
export function captureIdentities(pageId: string) {
  const records = new Map<string, { hash: string; cohort?: string; file: string }>();
  const updates = new Map<string, { owner: string; raw: unknown }>();
  const overlaps = new Map<string, CaptureOverlap>();

  function overlap(key: string) {
    const found = overlaps.get(key) ?? { rows: 0, updates: new Set<string>() };
    overlaps.set(key, found);
    return found;
  }
  function checkPage(row: unknown, file: string) {
    if (row && typeof row === "object" && "page_id" in row && row.page_id != null && row.page_id !== pageId) {
      throw new Error(`${file}: a record belongs to a different Statuspage page. Save every response from the page verified by page.json.`);
    }
  }
  return {
    overlaps,
    include(record: SourceRecord, file: string, cohort?: string) {
      const row = record.payload as Record<string, unknown>;
      checkPage(row, file);
      if (Array.isArray(row.components)) for (const component of row.components) checkPage(component, file);
      const key = `${record.kind}:${record.sourceId}`;
      // Maintenance is an incident in the source API, with one shared ID space.
      const identity = record.kind === "maintenance" ? `incident:${record.sourceId}` : key;
      const prior = records.get(identity);
      if (prior) {
        if (prior.hash !== record.payloadHash || prior.cohort !== cohort) {
          throw new Error(`${file}: conflicting copies of ${record.kind} ${record.sourceId} in ${prior.file} and ${file}. Save a consistent snapshot before importing.`);
        }
        overlap(key).rows++;
        return false;
      }
      records.set(identity, { hash: record.payloadHash, file, cohort });
      return true;
    },
    includeUpdate(update: { id: string; incident_id?: unknown }, raw: unknown, record: SourceRecord, file: string) {
      checkPage(update, file);
      if (update.incident_id != null && update.incident_id !== record.sourceId) {
        throw new Error(`${file}: update ${update.id} belongs to a different incident.`);
      }
      const key = `${record.kind}:${record.sourceId}`;
      const prior = updates.get(update.id);
      if (prior) {
        if (prior.owner !== key || canonicalJson(prior.raw) !== canonicalJson(raw)) {
          throw new Error(`${file}: conflicting copies of update ${update.id}. Save a consistent snapshot before importing.`);
        }
        overlap(key).updates.add(update.id);
        return false;
      }
      updates.set(update.id, { owner: key, raw });
      return true;
    },
  };
}
