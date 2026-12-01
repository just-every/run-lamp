import type { IncidentLifecycle } from "../../../shared/domain";
import type { IncidentFirstUpdateInput } from "../../../shared/schemas";
import { chosenIn, typedInto } from "../../../app/client/ui/typed-before-hydration";
import { fromPageDateTime, toPageDateTime } from "../../../app/client/ui/timezone";

type UpdateFields = Pick<IncidentFirstUpdateInput, "lifecycle" | "affectedAudience" | "customerImpact" | "whatStillWorks" | "details" | "nextUpdateAt">;
const TEXT = ["customerImpact", "affectedAudience", "whatStillWorks", "details"] as const;

/** What the owner typed or chose in an update composer's fields (named for the update's own fields) before the screen
 * took them over, against what it rendered (typed-before-hydration.ts). A time that does not resolve in the page time
 * zone becomes no time with its message, as the field itself does. */
export function typedUpdate(form: HTMLFormElement | null, rendered: UpdateFields, timezone: string): { typed: Partial<UpdateFields>; timeError: string | null } {
  const typed: Partial<UpdateFields> = {};
  let timeError: string | null = null;
  if (!form) return { typed, timeError };
  for (const name of TEXT) {
    const value = typedInto(form.elements.namedItem(name), rendered[name]);
    if (value !== undefined) typed[name] = value;
  }
  const lifecycle = chosenIn(form.elements.namedItem("lifecycle"), rendered.lifecycle);
  if (lifecycle) typed.lifecycle = lifecycle as IncidentLifecycle;
  const time = (typed.lifecycle ?? rendered.lifecycle) === "Resolved" ? undefined : typedInto(form.elements.namedItem("nextUpdateAt"), toPageDateTime(rendered.nextUpdateAt, timezone));
  if (time !== undefined) {
    try { typed.nextUpdateAt = fromPageDateTime(time, timezone); }
    catch (cause) { typed.nextUpdateAt = null; timeError = (cause as Error).message; }
  }
  if (typed.lifecycle === "Resolved") typed.nextUpdateAt = null;
  return { typed, timeError };
}
