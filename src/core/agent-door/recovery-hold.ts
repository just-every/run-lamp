import { ToolRefusal, type ToolContext } from "../../../modules/agent-door/index.ts";
import type { RecoveryCheck } from "../features/brief/recovery-check";
import { allowsOperatorRequest, type OperatorRole } from "../features/operators/permissions";
import { incidentUptimeMonitors } from "./uptime-monitors.repository";

const listed = 50;

/** Tell the agent what an operator already sees: the hold, its end and what is still waiting.
 * Source and monitor details need the same access as lamp.alerts.uptime_monitors. */
export async function recoveryRefusal(ctx: ToolContext, incidentId: string, recovery: RecoveryCheck) {
  const hold = recovery.holdMinutes * 60_000;
  const end = (recoveredAt: string | null) => recoveredAt && new Date(Date.parse(recoveredAt) + hold).toISOString();
  const pending = recovery.items.filter(item => item.state !== "recovered");
  const failing = pending.some(item => item.state === "firing");
  const closeAt = failing ? null : pending.map(item => end(item.recoveredAt)!).sort().at(-1) ?? null;
  const details = {
    reason: failing
      ? `An alert on this incident, or on a component it names, still reports a problem. Once every such monitor has recovered, Lamp waits ${recovery.holdMinutes} minutes before the incident can close. If the check itself is wrong, correct it in the monitoring tool so that it passes and reports a recovery. Pausing or removing it reports none.`
      : `Every monitor on this incident and the components it names has recovered. Lamp waits ${recovery.holdMinutes} minutes after the last recovery before the incident can close. Try again at can_close_at. A new failure restarts the wait.`,
    hold_minutes: recovery.holdMinutes, checked_at: recovery.checkedAt, can_close_at: closeAt,
  };
  const role = ctx.person.role as OperatorRole;
  const reads = ctx.scopes.includes("lamp:read") &&
    ["incidents", "intake/sources"].every(path => allowsOperatorRequest(role, "GET", `/api/app/${path}`));
  if (!reads) return new ToolRefusal("incident_recovery_required", undefined, details);
  const monitors = await incidentUptimeMonitors(ctx.db, incidentId);
  return new ToolRefusal("incident_recovery_required", undefined, {
    ...details,
    waiting_total: pending.length,
    waiting: pending.slice(0, listed).map(item => {
      const monitor = item.kind ? undefined : monitors.find(row => row.source === item.source && row.key === item.key);
      return {
        source: item.source, ...(monitor && { source_id: monitor.source_id, monitor_id: monitor.monitor_id }),
        state: item.state, recovered_at: item.recoveredAt, clear_at: end(item.recoveredAt),
      };
    }),
  });
}
