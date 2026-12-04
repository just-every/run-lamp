import { subscriberSenderIdentity } from "../platform/mail/subscriber-sender-identity";
import { scheduledWork } from "./scheduled-work.repository";
import type { AppBindings } from "./types";

export async function runScheduled(bindings: AppBindings, execution: ExecutionContext, scheduledAt = Date.now()) {
  execution.waitUntil((async () => {
    const relayIdentity = bindings.MAIL_RECIPIENTS === "subscribers" ? await subscriberSenderIdentity(bindings) : null;
    const work = await scheduledWork(bindings.DB, scheduledAt, Math.max(scheduledAt, Date.now()), relayIdentity);
    // Only the relay's subscriber mode has pending addresses whose confirmation another service holds.
    if (bindings.MAIL_RECIPIENTS !== "subscribers") work.relaySubscribers = work.relayActive = work.relayReadiness = 0;
    // Hosted Workers hand off the due work before opening any providers or
    // reading snapshot bodies. Local and container schedulers run that same
    // work directly, on runtimes without the hosted Queue consumer.
    if (bindings.LAMP_QUEUE_SCHEDULED === "1") {
      await bindings.JOBS.send({ type: "scheduled-work", at: scheduledAt, work });
    } else {
      const { runScheduledTasks } = await import("./scheduled-tasks");
      await runScheduledTasks(bindings, scheduledAt, work);
    }
  })());
}
