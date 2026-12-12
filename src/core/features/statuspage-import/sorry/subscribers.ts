import type { SorrySubscriber } from "./schema.ts";

export const exclusions = {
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

function consent(row: SorrySubscriber) {
  if (row.confirmed === false || row.verified === false || row.email_verified === false ||
    row.unsubscribed === true || row.unsubscribed_at || row.deleted_at || row.deactivated_at) return "inactive";
  if (!row.notify_by_email) return row.email ? "disabled" : "unsupported";
  if (!row.email) return "invalid";
}

/** Resolve a parent's leaf choices before comparing duplicate addresses.
 * An exclusion wins regardless of the order of the supplied pages. */
export function subscriberChoices(rows: SorrySubscriber[], scope: Map<string, string[]>) {
  const blocked = new Set<string>(), choices = new Map<string, string>(), conflicts = new Set<string>();
  const decisions = rows.map<{ row: SorrySubscriber; email?: string; components: string[]; exclusion?: Exclusion }>(row => {
    const email = row.email?.trim().toLowerCase();
    const ids = row.components?.map(component => component.id) ?? row.component_ids;
    let exclusion: Exclusion | undefined = consent(row);
    if (email && exclusion) blocked.add(email);
    if (!ids || ids.some(id => !scope.has(id)) || (row.components && row.component_ids &&
      JSON.stringify([...ids].sort()) !== JSON.stringify([...row.component_ids].sort()))) exclusion ??= "preferences";
    const components = [...new Set(ids?.flatMap(id => scope.get(id) ?? []))];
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
    if (!item.email || (item.exclusion && item.exclusion !== "duplicate")) continue;
    if (blocked.has(item.email)) item.exclusion = "blocked";
    else if (conflicts.has(item.email)) item.exclusion = "conflicting";
  }
  return decisions;
}
