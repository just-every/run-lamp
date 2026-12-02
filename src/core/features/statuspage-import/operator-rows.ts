import { AuthError, normalizeEmail } from "@runeditrun/rer/modules/operator-auth";
import type { Mapped } from "./rows";
import type { SourceOperator } from "./source";

type ExistingOperator = { id: string; email: string; imported: boolean; erased: boolean; role: string };
export type OperatorSnapshot = ExistingOperator[];

function signInEmail(value: string) {
  try {
    const email = normalizeEmail(value);
    return email.endsWith("@operator.invalid") ? null : email;
  } catch (error) {
    if (error instanceof AuthError && error.code === "invalid_email") return null;
    throw error;
  }
}

/** Admit an operator directly as active. Authentication still requires the
 * same proof as any Lamp account, and no invitation or credential is minted. */
export function mapOperators(operators: SourceOperator[], snapshot: OperatorSnapshot = [], identify: (key: string, at: string) => string): Mapped[] {
  const existingByEmail = new Map(snapshot.map(row => [row.email, row]));
  const existingById = new Map(snapshot.map(row => [row.id, row]));
  const emails = operators.map(operator => signInEmail(operator.email));
  const occurrences = new Map<string, number>();
  for (const email of emails) if (email) occurrences.set(email, (occurrences.get(email) ?? 0) + 1);
  return operators.map((operator, index): Mapped => {
    const { id: sourceId, name, role } = operator;
    const email = emails[index];
    // The account's identity is the source member ID, independent of dates and
    // addresses Better Stack may subsequently correct.
    const id = identify(`operator:${sourceId}`, "1970-01-01T00:00:00.000Z");
    const row = existingById.get(id), ownerOfAddress = email ? existingByEmail.get(email) : undefined;
    const note = row?.erased ? "This membership’s Lamp account was erased and cannot be re-admitted by an import."
      : !email ? "Source email cannot be used to sign in to Lamp."
      : (occurrences.get(email) ?? 0) > 1 ? "More than one source member uses this email; no account was admitted from these rows."
      : ownerOfAddress && (!row?.imported || ownerOfAddress.id !== id) ? "This email already has an account in Lamp; its profile and access were preserved."
      : row && (!row.imported || row.email !== email || row.role !== role) ? "This member's identity or role conflicts with the Lamp account; existing access was preserved."
      : null;
    if (!email || note) return { kind: "operator", sourceId, accounting: [{ kind: "operator", sourceId, name: "Team member", outcome: "skipped", reason: note ?? "Source email cannot be used to sign in to Lamp." }] };
    const created = Date.parse(operator.created_at);
    const displayName = name.trim() || email;
    const value = { tables: {
      oa_operators: [{ id, email, display_name: displayName, role: role === "admin" ? "admin" : "member", status: "active", version: 1, created_at: created }],
      operator_roles: role === "responder" ? [{ operator_id: id, role }] : [],
    } };
    const changedName = displayName !== name;
    return { kind: "operator", sourceId, value, accounting: [{
      kind: "operator", sourceId, name: "Team member", outcome: changedName ? "changed" : "imported",
      reason: changedName ? "Active account admitted without sending an invitation; blank names use the sign-in email and surrounding whitespace is removed." : "Active account admitted without sending an invitation.",
    }] };
  });
}
