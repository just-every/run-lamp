import type { SorrySubscriber } from "./schema.ts";

// Kept separate from the expiring cutover holds on older installations.
export const inactiveReason = "inactive Sorry import";

export const exclusions = {
  consent: ["unresolved", "Email preference or consent is unknown. Check the source before reviewing again."],
  mismatch: ["unresolved", "This record no longer matches the inactive import. Review local changes."],
  withdrawn: ["suppressed", "The source withdrew or suppressed email. Keep this address excluded."],
  disabled: ["suppressed", "Email disabled. Keep this preference off."],
  inactive: ["suppressed", "Unconfirmed, unsubscribed or inactive. Preserve the source exclusion."],
  blocked: ["suppressed", "Another source row excludes this address. Keep it suppressed."],
  optedOut: ["suppressed", "Deactivated in Lamp. Keep the local opt-out."],
  erased: ["suppressed", "Erased in Lamp. Leave out of future captures."],
  unsupported: ["unsupported", "No email subscription. Review other channels separately."],
  duplicate: ["duplicate", "Repeated address and choices. Keep one source row."],
  existing: ["duplicate", "Already in Lamp. Check local consent and component choices before proceeding."],
  conflicting: ["unresolved", "Repeated address with conflicting choices. Resolve at the source."],
  preferences: ["unresolved", "Missing or conflicting component choices. Check the component export and review again."],
  invalid: ["unresolved", "Missing or invalid email. Correct the source and review again."],
  capacity: ["unresolved", "Subscriber limit reached. Review capacity before importing."],
  refused: ["unresolved", "Mapping refused. Review the conflict before another import."],
  missing: ["unresolved", "No matching active Lamp record. Check the saved import and local changes."],
  scope: ["unresolved", "Component choices differ. Review the local selection before switching."],
} as const;
export type Exclusion = keyof typeof exclusions;

function consent(row: SorrySubscriber, inactive: boolean): Exclusion | undefined {
  if (inactive) {
    const withdrawal = ["unsubscribed", "suppressed", "opted_out", "deleted", "deactivated", "quarantined", "bounced", "complained", "withdrawn"];
    const enabled = ["subscribed", "active", "consent"];
    const confirmation = ["confirmed", "verified", "email_verified"];
    // A channel preference can still be on after the person has left.
    // A contradictory or unknown subscription status cannot give permission.
    const states = ["status", "state"].filter(key => key in row)
      .map(key => typeof row[key] === "string" ? row[key].trim().toLowerCase().replace(/[ -]/gu, "_") : "");
    if (withdrawal.some(key => row[key] === true || row[key + "_at"]) ||
        enabled.some(key => row[key] === false) || states.some(state => withdrawal.includes(state))) return "withdrawn";
    if (row.notify_by_email === false) return row.email ? "disabled" : "unsupported";
    if (confirmation.some(key => row[key] === false) ||
        states.some(state => ["inactive", "disabled", "pending", "unconfirmed", "unverified"].includes(state))) return "inactive";
    if (row.notify_by_email !== true || states.some(state => !["subscribed", "active", "confirmed", "verified", "enabled"].includes(state)) ||
        [...confirmation, ...enabled, ...withdrawal]
      .some(key => key in row && typeof row[key] !== "boolean")) return "consent";
    return row.email ? undefined : "invalid";
  }
  if (row.confirmed === false || row.verified === false || row.email_verified === false ||
    row.unsubscribed === true || row.unsubscribed_at || row.deleted_at || row.deactivated_at) return "inactive";
  if (!row.notify_by_email) return row.email ? "disabled" : "unsupported";
  if (!row.email) return "invalid";
}

export function withdrawnEmail(row: SorrySubscriber) {
  const reason = consent(row, true);
  return reason && exclusions[reason][0] === "suppressed" ? row.email?.trim().toLowerCase() : undefined;
}

/** Resolve a parent's leaf choices before comparing duplicate addresses.
 * An exclusion wins regardless of the order of the supplied pages. */
export function subscriberChoices(rows: SorrySubscriber[], scope: Map<string, string[]>, inactive = false) {
  const blocked = new Set<string>(), choices = new Map<string, string>(), conflicts = new Set<string>();
  const decisions = rows.map<{ row: SorrySubscriber; email?: string; components: string[]; exclusion?: Exclusion }>(row => {
    const email = row.email?.trim().toLowerCase();
    const ids = row.components?.map(component => component.id) ?? row.component_ids;
    let exclusion: Exclusion | undefined = consent(row, inactive);
    if (email && exclusion && exclusion !== "consent") blocked.add(email);
    if (!ids || ids.some(id => !scope.has(id)) || (row.components && row.component_ids &&
      JSON.stringify([...ids].sort()) !== JSON.stringify([...row.component_ids].sort()))) exclusion ??= "preferences";
    if (inactive && email && (exclusion === "preferences" || exclusion === "consent")) conflicts.add(email);
    // A parent beside a narrower explicit choice gives context. Do not add
    // siblings to a selected child. Only an explicit empty list means all.
    const selections = ids?.map(id => scope.get(id) ?? []) ?? [];
    const narrowest = new Map<string, number>();
    if (inactive) for (const leaves of selections) for (const leaf of leaves) {
      narrowest.set(leaf, Math.min(leaves.length, narrowest.get(leaf) ?? Infinity));
    }
    const components = [...new Set(selections.flatMap(leaves =>
      inactive && leaves.some(leaf => narrowest.get(leaf)! < leaves.length) ? [] : leaves))];
    if (email && !exclusion) {
      const key = JSON.stringify([...components].sort());
      if (choices.has(email)) {
        if (choices.get(email) !== key) conflicts.add(email);
        else exclusion = "duplicate";
      }
      choices.set(email, key);
    }
    return { row, email, components, exclusion };
  });
  for (const item of decisions) {
    if (!item.email) continue;
    if (inactive && blocked.has(item.email) && item.exclusion && exclusions[item.exclusion][0] === "unresolved") item.exclusion = "blocked";
    if (item.exclusion && item.exclusion !== "duplicate") continue;
    if (blocked.has(item.email)) item.exclusion = "blocked";
    else if (conflicts.has(item.email)) item.exclusion = "conflicting";
  }
  return decisions;
}
