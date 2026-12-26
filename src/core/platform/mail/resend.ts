import { mailMayHaveLeft, type MailAttempt, MailPreparationError, MailUnavailableError, type MailMessage, type MailSender, type SentMail } from "./sender";

export const RESEND_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60_000;

interface ResendResponse {
  id?: string;
  message?: string;
  name?: string;
}

/**
 * Resend is the concrete mail.sender.v1 adapter. It uses the public HTTPS API
 * directly so the Worker stays on web-standard fetch instead of a Node SDK.
 */
export class ResendMailSender implements MailSender {
  readonly configured: boolean;

  constructor(private readonly configuration: { apiKey?: string; fromAddress?: string }) {
    this.configured = Boolean(configuration.apiKey && configuration.fromAddress);
  }

  async send(message: MailMessage, attempt?: MailAttempt): Promise<SentMail> {
    if (!this.configuration.apiKey || !this.configuration.fromAddress) throw new MailUnavailableError();

    if (attempt?.reconcileSince !== undefined && Date.now() - attempt.reconcileSince >= RESEND_IDEMPOTENCY_WINDOW_MS) {
      throw Object.assign(new Error("Resend can no longer recognise this earlier attempt."), { retryable: false, uncertain: true });
    }
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let submitted = false;
    let response: Response;
    let result: ResendResponse;
    try {
      const controller = new AbortController();
      const request = new Request("https://api.resend.com/emails", {
        method: "POST", signal: controller.signal,
        headers: { Authorization: `Bearer ${this.configuration.apiKey}`, "Content-Type": "application/json", "User-Agent": "lamp-mail-sender/1.0", "Idempotency-Key": message.idempotencyKey },
        body: JSON.stringify({ from: message.from, to: [message.to], subject: message.subject, text: message.text, ...(message.replyTo ? { reply_to: message.replyTo } : {}), ...(message.html ? { html: message.html } : {}), headers: message.headers }),
      });
      timeout = setTimeout(() => controller.abort(), 20_000);
      submitted = true;
      response = await fetch(request);
      // Keep the same deadline while consuming the body. A response whose
      // headers arrive but whose JSON never does is still a provider timeout.
      result = await response.json().catch(() => ({})) as ResendResponse;
    } catch (error) {
      if (!submitted) throw new MailPreparationError(error);
      throw Object.assign(error as Error, { uncertain: true });
    } finally { clearTimeout(timeout); }
    if (!response.ok || !result.id) {
      // The same key repeats safely here, but another provider does not know it.
      const missingAlertReceipt = response.ok && message.idempotencyKey.startsWith("operator-alert/") && !attempt?.webhookDeactivation;
      const mayHaveLeft = missingAlertReceipt || mailMayHaveLeft(attempt, response.status);
      const error = new Error(mayHaveLeft ? `Resend did not confirm the mail (HTTP ${response.status}). It may have been sent.` : result.message ?? result.name ?? `Resend rejected mail with ${response.status}.`);
      // Resend treats an idempotency key with a changed payload as a permanent
      // 409. Only an in-flight request bearing the same key is retryable.
      if (mayHaveLeft) Object.assign(error, { uncertain: true });
      (error as Error & { failoverSafe?: boolean }).failoverSafe = !mayHaveLeft && (response.status === 408 || response.status === 429 || response.status >= 500);
      (error as Error & { retryable?: boolean }).retryable = missingAlertReceipt || response.status === 408 || response.status === 429 || response.status >= 500 || result.name === "concurrent_idempotent_requests";
      throw error;
    }
    return { providerMessageId: result.id };
  }
}
