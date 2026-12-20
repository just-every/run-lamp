import { packGuards } from "../../../../../modules/import-kit/src/d1/budget";
import { guard } from "../../../../../modules/import-kit/src/d1/guards";
import { sql } from "../../../../../modules/import-kit/src/door/store";
import type { AppBindings } from "../../../app/types";
import { ownerClaimConfig } from "../../../platform/auth/claim";
import type { reasons } from "./preflight-reasons";
import { EvidenceError, requireEvidence } from "./preference-evidence";
import { storedMapping } from "./preference-mapping.repository";

export type SorryPreflight = { parity: "unknown" } & (
  | { status: "ready_for_input"; groups: number; components: number }
  | { status: "blocked" | "unknown"; reason: keyof typeof reasons }
);

const settings = `SELECT s.installation_id, b.destination, n.head_id, n.pending_id
  FROM ik_door_settings s LEFT JOIN ik_door_scopes b ON b.installation_id=s.installation_id AND b.namespace='sorry'
  LEFT JOIN ik_door_namespaces n ON n.installation_id=s.installation_id AND n.namespace='sorry'
  ORDER BY s.rowid LIMIT 1`;

/** The claim installation can postdate the permanent door key. Never infer
 * that key from bindings, create settings or recover pending work here. */
export async function sorryPreflight(bindings: AppBindings): Promise<SorryPreflight> {
  const db = bindings.DB;
  try {
    requireEvidence(ownerClaimConfig(bindings)?.installationId, "installation");
    const owner = await db.prepare("SELECT id FROM lamp_sign_in_owner").first<{ id: string }>();
    requireEvidence(owner, "installation");
    const state = await db.prepare(settings).first<{
      installation_id: string; destination: string | null; head_id: string | null; pending_id: string | null;
    }>();
    requireEvidence(state?.installation_id, "settings");
    requireEvidence(state.pending_id === null, "pending");
    requireEvidence(state.head_id, "head");
    requireEvidence(state.destination === "lamp", "binding");
    const key = state.installation_id;
    const guards = [guard(sql(`EXISTS(SELECT 1 FROM (${settings}) WHERE installation_id=? AND destination='lamp'
      AND head_id=? AND pending_id IS NULL) AND EXISTS(SELECT 1 FROM lamp_sign_in_owner WHERE id=?)`,
      key, state.head_id, owner.id))];
    const { head, rows, components } = await storedMapping(db, key, guards);
    requireEvidence(head.id === state.head_id, "unavailable");
    // Check the review's exact predicates in one read snapshot. Read-only
    // packing emits only SELECTs and refuses any non-predicate statement.
    const reads = packGuards(guards, true);
    const checks = await db.batch<{ ok: number }>(reads.map(q => db.prepare(q.sql).bind(...q.params ?? [])));
    requireEvidence(checks.length === reads.length && checks.every(r => r.success && r.results[0]?.ok === 1), "unavailable");
    return { status: "ready_for_input", groups: rows.length - components.size, components: components.size, parity: "unknown" };
  } catch (error) {
    const reason = error instanceof EvidenceError ? error.reason : "unavailable";
    return { status: reason === "unavailable" ? "unknown" : "blocked", reason, parity: "unknown" };
  }
}
