import { z } from "zod";
import type { MailSender } from "../../platform/mail";
import { gatewayStatuses, isUncertain } from "../../shared/lost-answer";
import { HELD_RELEASED_AT, SUBSCRIBER_NOTICE_PREFIX } from "./mail-off";
import type { DeliveryRepository, OutboxJob } from "./repository";

// Older senders deleted the claim on these responses. One version stopped
// at the first failure, another continued and saved only one error. Neither
// recorded which gaps were unattempted. Do not guess from recipient order.
export const legacyGatewayErrors = ["Postmark", "Mailgun", "SES"].flatMap(provider =>
  gatewayStatuses.map(status => `${provider} rejected mail with ${status}.`));
export const UNCONFIRMED_ALERT = "Mail was not confirmed for every operator. Some messages may have arrived. Check the mail log before contacting operators.";

const progressSchema = z.object({
  from: z.string(),
  // Positions in the frozen list, never another copy of the addresses.
  outcomes: z.array(z.union([
    z.enum(["pending", "accepted", "suppressed", "failed", "uncertain", "retry"]),
    z.object({ reconcileSince: z.number(), provider: z.string().optional() }),
  ])),
});
const envelope = z.object({
  from: z.string(), recipients: z.array(z.string()), title: z.string(), text: z.string(),
  [HELD_RELEASED_AT]: z.unknown().optional(), alertProgress: progressSchema.optional(),
});

const terminal = (message: string) => Object.assign(new Error(message), { retryable: false });

export async function dispatchOperatorAlert(job: OutboxJob, lockedAt: string, repository: DeliveryRepository,
  mail: MailSender, configuredFromAddress: () => Promise<string>) {
  let payload;
  try { payload = envelope.parse(JSON.parse(job.payloadJson)); }
  catch { throw terminal("Stored operator alert envelope is invalid."); }

  const { recipients, title, text } = payload;
  const contact = job.aggregateId.startsWith(SUBSCRIBER_NOTICE_PREFIX);
  const from = payload.alertProgress?.from || payload.from || await configuredFromAddress().catch(() => { throw new Error("Lamp has no From address for operator alert email."); });
  const message = (to: string) => ({
    from, to, subject: title, text, headers: { "Auto-Submitted": "auto-generated" },
    idempotencyKey: `operator-alert/${job.id}/${to}`,
  });
  if (contact) {
    for (const to of recipients) await mail.send(message(to), { webhookDeactivation: true });
    return;
  }
  const active = payload[HELD_RELEASED_AT] !== undefined
    ? new Set((await repository.listActiveOperatorEmails()).map(email => email.toLowerCase())) : null;
  // A legacy row has no per-address clock. Bound any keyed replay by
  // the earliest possible attempt without asserting that it took place.
  const progress: z.infer<typeof progressSchema> = payload.alertProgress ?? {
    from,
    outcomes: recipients.map(() => job.attempts || job.lockedAt
      ? { reconcileSince: Date.parse(job.createdAt) } : "pending"),
  };
  const { outcomes } = progress;
  if (outcomes.length !== recipients.length) throw terminal("Stored operator alert progress is invalid.");
  const checkpoint = () => repository.saveAlertProgress(job.id, lockedAt, JSON.stringify(progress));
  let retry = false;
  let mailFailoverAt: string | undefined;
  for (const [index, to] of recipients.entries()) {
    const previous = outcomes[index]!;
    if (previous !== "pending" && previous !== "retry" && typeof previous !== "object") continue;
    if (active && !active.has(to.toLowerCase())) {
      outcomes[index] = "suppressed";
      continue;
    }
    // A crash here leaves reconciliation to the adapter's durable claim or
    // Resend's original key. Never renew that key's lifetime on a retry.
    const prior = typeof previous === "object" ? previous : undefined;
    if (prior?.provider && prior.provider !== repository.mailProvider) {
      outcomes[index] = "uncertain";
      continue;
    }
    outcomes[index] = { reconcileSince: prior?.reconcileSince ?? Date.now(), provider: repository.mailProvider };
    await checkpoint();
    try {
      const result = await mail.send(message(to), { reconcileSince: prior?.reconcileSince });
      outcomes[index] = result.disposition === "suppressed" ? "suppressed" : result.providerMessageId ? "accepted" : "uncertain";
    } catch (error) {
      const failure = error as { retryable?: boolean; mailFailoverAt?: string } | null;
      if (failure?.retryable === false) {
        outcomes[index] = isUncertain(error) ? "uncertain" : "failed";
      } else {
        retry = true;
        if (!isUncertain(error) && !prior) outcomes[index] = "retry";
        if (failure?.mailFailoverAt && (!mailFailoverAt || failure.mailFailoverAt < mailFailoverAt)) mailFailoverAt = failure.mailFailoverAt;
      }
    }
  }
  await checkpoint();
  const unknown = outcomes.some(state => state === "uncertain" || typeof state === "object");
  if (retry) throw Object.assign(new Error(unknown ? UNCONFIRMED_ALERT : "Operator mail is waiting for another attempt."), { mailFailoverAt });
  if (unknown) throw terminal(UNCONFIRMED_ALERT);
  if (outcomes.includes("failed")) throw terminal("Operator mail was refused.");
}
