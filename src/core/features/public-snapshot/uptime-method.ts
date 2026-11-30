import { componentStateLabel } from "../../shared/component-state-label";
import { COMPONENT_STATES } from "../../shared/domain";
import type { PublicSnapshotPolicies } from "./policies";

function share(weight: number) {
  return weight === 0 ? "up" : weight === 1 ? "lost" : weight === 0.5 ? "half lost" : `${Math.round(weight * 100)}% lost`;
}

/** The stated uptime method (UPTIME-005) in the same words beside the figures of every public layout: the reporting
 *  window and the selected policy's weight for each state, named as the page names states. Plain text; the caller
 *  escapes it. */
export function uptimeMethod(historyDays: number, policies: PublicSnapshotPolicies) {
  const weights = COMPONENT_STATES.map((state) => `${componentStateLabel(state)} counts as ${share(policies.uptimeDowntimeWeight(state))}`);
  return `Each component's figure covers the last ${historyDays} days. Time a service spent ${weights.join("; ")}.`;
}
