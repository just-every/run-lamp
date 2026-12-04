import { RerMailSender } from "./rer";
import type { MailSendRepository } from "./repository";

/** off: the relay takes no subscribers for this Business yet (409 business_mail_subscribers_domain_unproved). */
/** busy: the relay is holding this sign-up back (429 subscriber_confirm_busy) and sent nothing; try again after retryAfterSeconds. */
export type RelayBusy = { answer: "busy"; retryAfterSeconds: number };
export type RelayConfirmAnswer = "accepted" | "check_failed" | "limited" | "unavailable" | "off" | RelayBusy;
export type RelaySubscriberState = "none" | "pending" | "confirmed" | "unsubscribed" | "off";
const states: readonly RelaySubscriberState[] = ["none", "pending", "confirmed", "unsubscribed"];

const DEFAULT_RETRY_AFTER_SECONDS = 3600;
function retryAfterSeconds(header: string | null) {
  const seconds = Number(header);
  return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : DEFAULT_RETRY_AFTER_SECONDS;
}

/** The platform relay's three subscriber calls (platform public/agents/business.md, "Mail to a tool's subscribers"),
 * with the installation's MAIL_API_KEY. The relay sends the confirmation in its own words, hosts the confirm and
 * unsubscribe links, and holds who is confirmed; Lamp keeps addresses only to know whom to send each update to. */
export class RelaySubscriberMail {
  readonly configured: boolean;
  readonly siteKey: string | undefined;
  /** Updates go through Lamp's durable send ledger to the relay's subscriber send door; anyone not confirmed is refused. */
  readonly sender: RerMailSender;
  constructor(private readonly configuration: { apiKey?: string; fromAddress?: string; relayUrl?: string; siteKey?: string }, repository: MailSendRepository) {
    this.siteKey = configuration.siteKey?.trim() || undefined;
    this.sender = new RerMailSender({ apiKey: configuration.apiKey, fromAddress: configuration.fromAddress,
      relayUrl: configuration.relayUrl ? this.url("/api/managed-mail/subscribers/send") : undefined }, repository);
    this.configured = this.sender.configured && Boolean(this.siteKey);
  }

  get fromAddress() { return this.configuration.fromAddress; }

  /** The relay answers every subscriber call with 409 until the Business's owner proves its domain. Read with the
   * installation's own sender address, which no visitor owns. */
  async takesSubscribers() {
    return await this.status(this.configuration.fromAddress!) !== "off";
  }

  private url(path: string) { return new URL(path, this.configuration.relayUrl).href; }

  private post(path: string, body: Record<string, unknown>) {
    return fetch(this.url(path), {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${this.configuration.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  /** The relay verifies the visitor's Turnstile token itself (a token verifies once), so Lamp passes it unverified. */
  async confirm(email: string, turnstileToken: string, remoteIp: string | undefined): Promise<RelayConfirmAnswer> {
    const response = await this.post("/api/managed-mail/subscribers/confirm", { email, turnstileToken, ...(remoteIp ? { remoteIp } : {}) });
    if (response.status === 429) {
      const code = (await response.json<{ code?: string }>().catch(() => null))?.code;
      if (code === "subscriber_confirm_busy") return { answer: "busy", retryAfterSeconds: retryAfterSeconds(response.headers.get("Retry-After")) };
      return "limited";
    }
    await response.body?.cancel();
    if (response.status === 202) return "accepted";
    if (response.status === 403) return "check_failed";
    if (response.status === 503) return "unavailable";
    if (response.status === 409) return "off";
    throw new Error(`The mail relay answered the subscriber confirmation with HTTP ${response.status}.`);
  }

  async status(email: string): Promise<RelaySubscriberState> {
    const response = await this.post("/api/managed-mail/subscribers/status", { email });
    if (response.status === 409) {
      await response.body?.cancel();
      return "off";
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error(`The mail relay answered the subscriber status with HTTP ${response.status}.`);
    }
    const state = (await response.json<{ state?: string }>().catch(() => null))?.state;
    if (!states.includes(state as RelaySubscriberState)) throw new Error("The mail relay answered the subscriber status without a known state.");
    return state as RelaySubscriberState;
  }
}
