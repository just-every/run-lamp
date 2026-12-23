import type { ToolContext } from "../../../modules/agent-door/index.ts";
import type { IncidentView } from "../features/incidents/service";
import type { ComponentState } from "../shared/domain";
import type { StagedIncidentComponent } from "../shared/incident-component-changes";
import { allowsOperatorRequest, type OperatorRole } from "../features/operators/permissions";

/** The state this incident claims for each component once the draft is published. */
export function incidentClaims(incident: Pick<IncidentView, "components">, draft: { lifecycle: string; componentChanges: StagedIncidentComponent[] }) {
  const staged = new Map(draft.componentChanges.map(change => [change.componentId, change]));
  const attached = new Set(incident.components.map(component => component.componentId));
  const resolved = draft.lifecycle === "Resolved";
  return [
    ...incident.components.map(component => ({
      componentId: component.componentId, attachmentId: component.id, componentName: component.componentName,
      state: resolved ? "Operational" as const : staged.get(component.componentId ?? "")?.state ?? component.state,
    })),
    ...draft.componentChanges.filter(change => !attached.has(change.componentId)).map(change => ({
      componentId: change.componentId, attachmentId: "-", componentName: change.componentName,
      state: resolved ? "Operational" as const : change.state,
    })),
  ].sort((left, right) => (left.componentId ?? "").localeCompare(right.componentId ?? "") || left.attachmentId.localeCompare(right.attachmentId));
}

const lasting = "Each state stays on the public page, and counts in its 90-day uptime figure, until a published update changes it or the incident is resolved. A monitor recovering does not change it. The all-time record counts the incident at its worst state until it is resolved. To change a state, pass components to lamp.incidents.draft.";
const recovered = "These components no longer show as affected by this incident, and their 90-day uptime figures stop falling for it. The all-time record still counts the incident at its worst state until it is resolved, so resolve it once the recovery check passes.";
export const hiddenIncidentNote = "Customers cannot see this incident: every component it affects is hidden. It appears on the public page once one of them is shown with lamp.components.edit. Showing one later notifies nobody.";
export const textCustomersNote = "These text message customers were not told: a text costs money and only a person can send one. Tell your operator now. In Lamp, one button on this incident texts them its latest update.";
const unaffected = "This notice claims every component as Operational, so on its own it leaves them shown as Working. To show one as affected, pass components to lamp.incidents.draft.";

function claimNote(incident: Pick<IncidentView, "impact" | "updates">, lifecycle: string, claims: Array<{ state: ComponentState }>) {
  if (lifecycle === "Resolved" || !claims.length) return {};
  if (claims.some(claim => claim.state !== "Operational")) return { note: lasting };
  if (incident.updates.length && incident.impact && incident.impact !== "Operational") return { note: recovered };
  // Nothing was ever shown as affected. That is right once a problem is over.
  return lifecycle === "Monitoring" ? {} : { note: unaffected };
}

/** Component names and states are lamp:read data, so other grants keep the plain receipt. */
export function claimReceipt(ctx: ToolContext, incident: Pick<IncidentView, "impact" | "updates">, lifecycle: string, claims: ReturnType<typeof incidentClaims>) {
  if (!ctx.scopes.includes("lamp:read") || !allowsOperatorRequest(ctx.person.role as OperatorRole, "GET", "/api/app/components")) return {};
  return {
    components: claims.map(claim => ({ id: claim.componentId, name: claim.componentName, state: claim.state })),
    ...claimNote(incident, lifecycle, claims),
  };
}
