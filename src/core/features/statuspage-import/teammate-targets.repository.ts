import type { D1Sql } from "../../../../modules/import-kit/src/d1/index.ts";
import type { OperatorRole } from "../operators/permissions";
import type { Mapped, Row } from "./rows";
import type { SourceTeammate } from "./source";

export interface TeammateAccount {
  id: string;
  email: string;
  displayName: string;
  role: OperatorRole;
  status: "active" | "invited" | "inactive";
  version: number;
  createdAt: number;
}

export async function readTeammateAccounts(db: D1Database): Promise<Map<string, TeammateAccount>> {
  const { results } = await db.prepare(`SELECT o.id, o.email, o.display_name AS displayName, o.status, o.version, o.created_at AS createdAt,
    CASE WHEN o.role IN ('owner','admin') THEN o.role ELSE COALESCE(r.role,'viewer') END AS role
    FROM oa_operators o LEFT JOIN operator_roles r ON r.operator_id=o.id ORDER BY o.email`).all<TeammateAccount>();
  return new Map(results.map(account => [account.email, account]));
}

export function mapTeammates(teammates: SourceTeammate[], accounts: Map<string, TeammateAccount>, ownerId: string, asOf: string, identify: (key: string, time: string) => string): Mapped[] {
  return teammates.map(teammate => {
    const sourceId = teammate.id, kind = "teammate" as const;
    const name = `Instatus teammate ${sourceId}`;
    const changes = teammate.avatarPresent ? ["The source avatar is retained as a link in the source record. Lamp has no operator avatar field."] : [];
    const skipped = (reason: string): Mapped => ({ kind, sourceId, accounting: [{ kind, sourceId, name, outcome: "skipped", reason }] });
    const existing = accounts.get(teammate.email);
    const id = identify(`teammate:${sourceId}`, "1970-01-01T00:00:00.000Z");
    const role = teammate.lampRole;
    if (role === "owner") {
      if (existing?.id !== ownerId || existing.status !== "active" || existing.role !== role) {
        return skipped("An Instatus Owner can only match the active Lamp Owner running the import.");
      }
      changes.push("This teammate is already the active Lamp Owner. Their existing account and access are kept.");
      return { kind, sourceId, accounting: [{ kind, sourceId, name, outcome: "changed", reason: changes.join(" ") }] };
    }
    if (existing && (existing.status !== "active" || existing.role !== role)) {
      return skipped("Lamp already has an account at this sign-in address with a different role or access state. Move in leaves it as it is.");
    }
    if (existing && existing.id !== id) {
      changes.push("This teammate already has active access under the reviewed Lamp role. Their existing account is kept.");
      return { kind, sourceId, accounting: [{ kind, sourceId, name, outcome: "changed", reason: changes.join(" ") }] };
    }
    const displayName = teammate.displayName ?? "Instatus teammate";
    if (teammate.displayName == null) changes.push("Instatus supplied no name. The operator is shown as Instatus teammate.");
    if (Array.from(displayName).length > 120) changes.push("The operator name is shortened to 120 Unicode characters.");
    const operator: Row = {
      id, email: teammate.email, display_name: Array.from(displayName).slice(0, 120).join(""),
      role: "member", status: "active", version: 1, created_at: existing?.createdAt ?? Date.parse(asOf),
    };
    return { kind, sourceId,
      value: { tables: { oa_operators: [operator], operator_roles: [{ operator_id: id, role }] } },
      accounting: [{ kind, sourceId, name, outcome: "changed",
        reason: [`Instatus ${teammate.sourcePermission} becomes active as Lamp ${role} using the owner's access review. No invitation was sent.`, ...changes].join(" ") }],
    };
  });
}

/** Once a person has used or received credentials for their account, or other
 * records reference it, undo leaves access with the intact existing account. */
export function teammateInUse(id: string): D1Sql {
  const references = [
    ["oa_tokens", "operator_id"], ["oa_tokens", "issuer_id"], ["oa_sessions", "operator_id"],
    ["oa_external_identities", "operator_id"], ["oa_owner_signins", "operator_id"],
    ["oa_step_up_challenges", "operator_id"], ["oa_credentials", "operator_id"],
    ["oa_local_passkeys", "operator_id"], ["oa_local_passkey_challenges", "operator_id"],
    ["oa_owner_email_changes", "operator_id"], ["oa_invitation_cancellations", "operator_id"],
    ["oa_domain_rules", "created_by"], ["sign_in_people", "operator_id"],
    ["audit_entries", "operator_id"], ["vendor_dependencies", "created_by_operator_id"],
    ["component_state_history", "operator_id"],
    ["incidents", "created_by_operator_id"], ["incident_updates", "author_operator_id"],
    ["incident_drafts", "author_operator_id"], ["incident_drafts", "reviewed_by_operator_id"],
    ["incident_reports", "author_operator_id"], ["incident_internal_notes", "author_operator_id"],
    ["maintenance", "created_by_operator_id"], ["maintenance_notices", "author_operator_id"],
    ["incident_templates", "created_by_operator_id"], ["alert_rules", "approved_by_operator_id"],
    ["alert_rule_runs", "undone_by_operator_id"], ["subscribers", "created_by_operator_id"],
  ];
  return {
    sql: `EXISTS(SELECT 1 FROM (SELECT ? AS id) wanted WHERE ${references.map(([table, column]) => `EXISTS(SELECT 1 FROM ${table} WHERE ${table}.${column}=wanted.id)`).join(" OR ")})`,
    params: [id],
  };
}
