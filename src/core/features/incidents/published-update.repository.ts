import { and, eq, isNull } from "drizzle-orm";
import { createDatabase } from "../../platform/db/client";
import { createUlid, nowIso } from "../../shared/ids";
import { incidents, incidentUpdates } from "../../shared/schema";
import type { PublishedUpdateWording } from "../../shared/schemas";
import { projectIncidentUpdateWording } from "../statuspage-import/imported-update.repository";
import type { StoredIncidentUpdate } from "./repository";

export type RewordResult =
  | { status: "saved"; update: StoredIncidentUpdate; changed: boolean }
  | { status: "missing" }
  | { status: "stale" };

export async function rewordPublishedUpdate(
  db: D1Database, incidentId: string, updateId: string, expectedVersion: string,
  wording: PublishedUpdateWording, operatorId: string,
): Promise<RewordResult> {
  const row = await createDatabase(db).select({ update: incidentUpdates }).from(incidentUpdates)
    .innerJoin(incidents, eq(incidents.id, incidentUpdates.incidentId))
    .where(and(eq(incidentUpdates.id, updateId), eq(incidents.id, incidentId), isNull(incidents.deletedAt))).get();
  if (!row) return { status: "missing" };
  if (row.update.updatedAt !== expectedVersion) return { status: "stale" };

  const [current] = await projectIncidentUpdateWording(db, [row.update]);
  const { affectedAudience, customerImpact, whatStillWorks, details } = current;
  const previous = { affectedAudience, customerImpact, whatStillWorks, details };
  const next = { ...previous, ...wording };
  if (Object.entries(next).every(([field, value]) => previous[field as keyof typeof previous] === value)) {
    return { status: "saved", update: current, changed: false };
  }

  const at = nowIso();
  // A second edit in the same millisecond must still invalidate the earlier revision.
  const updatedAt = new Date(Math.max(Date.parse(at), Date.parse(current.updatedAt) + 1)).toISOString();
  // The native column stays within its historical limit. The revision
  // carries the full public wording when it does not fit in that column.
  const boundedImpact = Array.from(next.customerImpact).slice(0, 250).join("");
  const fullCustomerImpact = boundedImpact === next.customerImpact ? null : next.customerImpact;
  const change = db.prepare(`UPDATE incident_updates SET affected_audience = ?, customer_impact = ?, what_still_works = ?, details = ?, updated_at = ?
    WHERE id = ? AND incident_id = ? AND updated_at = ?
    AND EXISTS (SELECT 1 FROM incidents WHERE id = ? AND deleted_at IS NULL) RETURNING id`)
    .bind(next.affectedAudience, boundedImpact, next.whatStillWorks, next.details, updatedAt, updateId, incidentId, expectedVersion, incidentId);
  const audit = db.prepare(`INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, payload_json, created_at, updated_at)
    SELECT ?, 'incident-update', ?, 'reworded', ?, ?, ?, ? WHERE changes() = 1`)
    .bind(createUlid(), updateId, operatorId, JSON.stringify({ incidentId, publishedAt: current.publishedAt, previous, revision: updatedAt, fullCustomerImpact }), at, at);

  // D1 commits both statements together. The audit guards the public projection
  // of imported wording and records the exact text replaced by this revision.
  const [result] = await db.batch([change, audit]);
  if (result.results.length !== 1) return { status: "stale" };
  // The new revision supersedes the source wording and its historical edit clock.
  const [saved] = await projectIncidentUpdateWording(db, [{ ...row.update, ...next, updatedAt }]);
  return { status: "saved", update: saved, changed: true };
}
