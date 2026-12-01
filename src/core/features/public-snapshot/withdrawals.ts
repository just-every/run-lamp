import { hashOpaqueToken } from "../../platform/security/opaque-tokens";

/** Every way a public record or component leaves public view: an incident deleted or made private, maintenance
 * made private, a component made internal or deleted. The digest of those sets is recorded with each generation;
 * the edge's outage copies carry the digest of the generation they came from, and a copy whose digest is not the
 * newest one its location has seen is never served (routes.ts). Additions of new private records also move it,
 * which only retires outage copies early. */
export async function publicWithdrawals(binding: D1Database) {
  const row = await binding.prepare(`SELECT
    (SELECT group_concat(id) FROM (SELECT id FROM incidents WHERE deleted_at IS NOT NULL OR public_hidden=1 ORDER BY id)) AS incidents,
    (SELECT group_concat(id) FROM (SELECT id FROM maintenance WHERE public_hidden=1 ORDER BY id)) AS maintenance,
    (SELECT group_concat(id || ':' || internal) FROM (SELECT id, internal FROM components ORDER BY id)) AS components`)
    .first<{ incidents: string | null; maintenance: string | null; components: string | null }>();
  return hashOpaqueToken(`v1|${row?.incidents ?? ""}|${row?.maintenance ?? ""}|${row?.components ?? ""}`);
}
