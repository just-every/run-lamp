import { openDoorAtFirstClaim } from "../features/statuspage-import/door-claim";
import { finishInstallerFirstRun } from "../features/setup/installer-first-run";
import { applyBindingSetup } from "../features/setup/binding-setup";
import { createApp } from "./server";
import { notificationOrigin, prepareAppMailBindings } from "./mail";
import { expireHeldSorrySubscribers } from "../features/statuspage-import/held-expiry.repository";
import { pingExternalHeartbeat } from "./external-heartbeat";
import { expireReplayCalls } from "../../../modules/agent-door/erasure.ts";
import type { ScheduledWork } from "./scheduled-work.repository";
import type { AppBindings } from "./types";

export async function runScheduledTasks(bindings: AppBindings, scheduledAt: number, work: ScheduledWork, runtime?: ReturnType<typeof createApp>) {
  runtime ??= createApp(await prepareAppMailBindings(bindings, "background"), "background");
  const { services } = runtime;
  const now = new Date(scheduledAt).toISOString();
  const dueThrough = new Date(Math.max(scheduledAt, Date.now())).toISOString();
  const changes = Promise.allSettled([
    work.missingImportSettings && bindings.RER_IMPORT_DOOR === "on" && openDoorAtFirstClaim(bindings),
    // A claim that could not store an isolated deploy's bound page retries here. Without bound
    // answers this writes nothing, and the first run runs only when one is staged or was just stored.
    (work.pageUnset || work.firstRun) && (async () => {
      const stored = work.pageUnset && await applyBindingSetup(bindings);
      if (work.firstRun || stored) await finishInstallerFirstRun(bindings.DB, services.overview);
    })(),
    work.dependencies && services.dependencies.runDue(scheduledAt),
    work.automation && services.alertRules.processPending(scheduledAt),
    work.metrics && services.metrics.runDue(scheduledAt),
    work.subscriberExpiry && services.subscribers.expirePending(scheduledAt),
    work.relayReadiness && services.subscribers.checkRelayReadiness(),
    work.heldExpiry && expireHeldSorrySubscribers(bindings.DB, scheduledAt),
    new Date(scheduledAt).getUTCMinutes() === 0 && expireReplayCalls({ options: { db: bindings.DB }, now: () => scheduledAt }),
    work.restoreExpiry && services.pageExport.expireHeld(scheduledAt),
    work.incidents && services.incidents.publishDue(dueThrough),
    work.maintenance && services.maintenance.runDue(dueThrough),
    work.updateReminders && services.updateReminders.remindDue(now),
    (work.reports || work.updateReminders) && services.reports.remindDue(now),
  ]);
  const traffic = services.trafficAlerts.run(scheduledAt);
  const changesMayNotify = work.automation || work.dependencies || work.incidents || work.maintenance
    || work.updateReminders || work.reports || work.subscriberExpiry;
  const changesMayPublish = work.metrics || work.incidents || work.maintenance || work.dependencies || work.relayReadiness;
  const deliveries = async () => {
    await changes;
    // A transition or a newly queued operator alert can commit mail after the
    // minute's discovery. Retain the outbox's existing claim and retry rules.
    // Alerts held while mail was off are settled once a sender is bound, even with nothing else due.
    if (work.deliveries || changesMayNotify || (work.heldAlerts && services.deliveries.mailBound)) {
      await services.deliveries.dispatchDue(await notificationOrigin(bindings));
    }
  };
  const build = (work.snapshot || changesMayPublish) ? changes.then(() => services.publicSnapshots.retryPendingBuild()) : undefined;
  // The build writes every page artifact to R2 at once; a relay read started beside it queues behind those writes and
  // fails at its 10 s timeout. The reads start when the build ends, published or failed.
  const afterBuild = <T>(read: () => Promise<T>) => build ? build.then(read, read) : read();
  const settled = await Promise.allSettled([
    deliveries(),
    traffic.then(async queued => {
      if (queued) await Promise.all([services.deliveries.dispatchDue(await notificationOrigin(bindings)), services.channels.dispatchPending()]);
    }),
    build,
    (work.channels || changesMayNotify) && changes.then(() => services.channels.dispatchPending()),
    (work.social || work.incidents || work.maintenance) && changes.then(() => services.social.dispatchPending()),
    (work.sms || work.incidents || work.maintenance) && changes.then(() => services.sms.dispatchPending()),
    // Relay reads run beside this minute's deliveries, never ahead of them, and behind the page build.
    work.relaySubscribers && afterBuild(() => services.subscribers.reconcileRelaySubscribers()),
    work.relayActive && afterBuild(() => services.subscribers.reconcileActiveRelaySubscribers()),
    work.pageCheck && services.overview.live.runChecks(),
    work.sender && services.overview.live.checkSenderIfDue(),
  ]);
  const failures = [...await changes, ...settled].filter((result): result is PromiseRejectedResult => result.status === "rejected").map(result => result.reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length) throw new AggregateError(failures, `Lamp's scheduled run had ${failures.length} failed steps.`);
  await pingExternalHeartbeat(bindings, runtime, scheduledAt);
}
