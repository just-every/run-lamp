import { z } from "zod";
import type { MailSender } from "../../platform/mail";
import { RESEND_IDEMPOTENCY_WINDOW_MS } from "../../platform/mail/resend";
import { answerLost, isUncertain } from "../../shared/lost-answer";
import { HELD_RELEASED_AT, SUBSCRIBER_NOTICE_PREFIX } from "./mail-off";
import type { DeliveryRepository, OutboxJob } from "./repository";

export const UNCONFIRMED_ALERT = "Mail was not confirmed for every operator. Some messages may have arrived. Check the mail log before contacting operators.";

const progressSchema = z.object({
  from: z.string(),
  // Positions in the frozen list, never another copy of the addresses.
  outcomes: z.array(z.union([
    z.enum(["pending", "accepted", "suppressed", "failed", "uncertain", "retry"]),
    z.object({ reconcileSince: z.number(), provider: z.string().optional() }),
  ])),
});
type Outcome = z.infer<typeof progressSchema>["outcomes"][number];

// 1.11.119 stopped on failure. 1.11.120 continued but recorded only the
// first retryable error. Both deleted the same claims on a refusal and on
// a gateway timeout. Neither a gap nor a failover deadline proves refusal.
async function recoverAlert(job: OutboxJob, repository: DeliveryRepository, keys: string[],
  response: { provider: string; status: number } | null): Promise<Outcome[]> {
  const evidence = await repository.alertMailEvidence(keys);
  if (evidence.length !== keys.length) return keys.map(() => "uncertain");
  const refusedBy = response && !answerLost(response.status) ? response.provider : null;
  // A later attempt can obscure an earlier lost answer, even for a sole gap.
  const singleGap = job.attempts === 1 && !job.lockedAt && evidence.filter(item => !item.state).length === 1;
  const changedProvider = evidence.some(item => !item.route && item.ledger && item.ledger !== repository.mailProvider)
    || (response && response.provider !== repository.mailProvider);
  // Direct Resend left no claims. After a provider change, an empty ledger
  // alone cannot establish that SendGrid or Managed mail refused the alert.
  const claimedHere = evidence.some(item => !item.route && item.ledger === repository.mailProvider);
  const rateLimitedHere = (repository.mailProvider === "sendgrid" && job.lastError === "SendGrid rate limit rejected the request.")
    || (repository.mailProvider === "rer" && job.lastError === "Managed mail is rate limited. Lamp has queued another attempt.");
  const reconcileSince = Date.parse(job.createdAt);
  return evidence.map(({ route, state }) => {
    if (state === "accepted") return "accepted";
    if (state === "rejected") return "failed";
    if (state) return "uncertain";
    if (!route && changedProvider) return "uncertain";
    const provider = route ?? repository.mailProvider;
    if (provider === "postmark" || provider === "mailgun" || provider === "ses") {
      return singleGap && refusedBy === provider ? "retry" : "uncertain";
    }
    if (!route && provider !== "resend" && !claimedHere && !rateLimitedHere) return "uncertain";
    // No per-address clock survives. Bound the original Resend key by the
    // earliest possible submission, including an interruption before settlement.
    if (provider === "resend" && (!Number.isFinite(reconcileSince) || Date.now() - reconcileSince >= RESEND_IDEMPOTENCY_WINDOW_MS)) return "uncertain";
    // A restart can occur during the very first replay. Bind every remaining
    // reconciliation to this configuration before contacting any provider.
    return { reconcileSince, provider: repository.mailProvider };
  });
}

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
  // Only the older loop wrote raw provider rejections. After a rollback
  // it could do so without updating a newer Worker's checkpoints.
  const match = /^(Postmark|Mailgun|SES) rejected mail with (429|5[0-9]{2})\.$/.exec(job.lastError ?? "");
  const response = match && { provider: match[1]!.toLowerCase(), status: Number(match[2]) };
  const legacy = response !== null || (!payload.alertProgress && (job.attempts > 0 || job.lockedAt !== null));
  const progress: z.infer<typeof progressSchema> = legacy
    ? { from, outcomes: await recoverAlert(job, repository, recipients.map(to => message(to).idempotencyKey), response) }
    : payload.alertProgress ?? { from, outcomes: recipients.map(() => "pending") };
  const { outcomes } = progress;
  if (outcomes.length !== recipients.length) throw terminal("Stored operator alert progress is invalid.");
  const pending = (state: Outcome) => state === "pending" || state === "retry" || typeof state === "object";
  if (legacy && outcomes.includes("uncertain") && !outcomes.some(pending)) return "unresolved";
  const checkpoint = () => repository.saveAlertProgress(job.id, lockedAt, JSON.stringify(progress));
  let retry = false;
  let mailFailoverAt: string | undefined;
  for (const [index, to] of recipients.entries()) {
    const previous = outcomes[index]!;
    if (!pending(previous)) continue;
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
