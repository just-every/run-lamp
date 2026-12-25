import type { SubscriberWriteAuthority } from "./incident-authority";
import { createIncidentSubscriptionService, type IncidentFollowInput } from "./incident.service";
import type { IncidentSubscription } from "./incident.repository";
import { renderEmailDocument } from "../../shared/email-branding";
import { renderUpdateHtml } from "../../shared/update-links";
import { defaultPreferences, storedPreferences, renderPreferenceFields, type SubscriberPreferences } from "./preferences";
import type { SubscriberCapacity } from "./limits";
import { publicMasthead, type PublicBrand } from "../public-snapshot/page-chrome";
import { lampConfig } from "../../../ext/config";
import { MailUnavailableError, type MailMessage, type MailSender, type RelayConfirmAnswer, type RelaySubscriberMail } from "../../platform/mail";
import { createOpaqueToken, hashOpaqueToken } from "../../platform/security/opaque-tokens";
import { createUlid, nowIso } from "../../shared/ids";
import { defaultSubscriberEvents, type SubscriberEvents } from "./events";
import { defaultSubscriberConfirmationPolicy, type SubscriberConfirmationPolicy } from "./policies";
import type { StoredSubscriber, StoredSubscriberComponent, SubscriberRepository, SubscriptionMailKind, SubscriptionMailOutcome } from "./repository";
import { isUncertain } from "../../shared/lost-answer";
import { SubscriberTokenCodec, type SubscriberTokenScope } from "./tokens";
import { confirmationAllowanceKey, hasSafeWebhookDestination, normalizeEmail } from "./destination";
import { createSubscriberIntakeService, type SmsIntake } from "./intake.service";
import { createIntakeConfirmationSender } from "./intake-confirmation";
import type { AddedBy } from "./intake.repository";
import type { WebhookFormat } from "./webhook-format";
import { renderWebhookFormatField } from "./ui/webhook-format-field";

const CONFIRMATION_WINDOW_MS = 24 * 60 * 60 * 1000;
const PENDING_WINDOW_MS = 72 * 60 * 60 * 1000;
/** Each import custody erasure is its own bounded D1 batch; a scheduled run takes a few. */
const CUSTODY_ERASURES_PER_RUN = 3;
/** Relay status reads per scheduled run; the oldest-checked pending addresses go first. */
const RELAY_CHECKS_PER_RUN = 20;
/** Active addresses read per pass (the scheduler starts a pass every five minutes): the relay holds who has unsubscribed. */
const RELAY_ACTIVE_CHECKS_PER_PASS = 20;

export type SubscriberView = StoredSubscriber & { incident: IncidentSubscription | null; componentSelections: StoredSubscriberComponent[]; addedBy: AddedBy | null;webhookFormat:WebhookFormat|null; preferences: SubscriberPreferences };

export interface SubscribersService {
  intake: ReturnType<typeof createSubscriberIntakeService>;
  canSendConfirmationEmail(): Promise<boolean>;
  getPageName(): Promise<string>;
  getPageBrand(): Promise<PublicBrand>;
  getLimits(): Promise<SubscriberCapacity[]>;
  checkLimits(): Promise<void>;
  /** Names of the visible components among these ids, in display order. */
  componentNames(componentIds: string[]): Promise<string[]>;
  list(limit?: number, offset?: number): Promise<SubscriberView[]>;
  listPage(limit: number, offset: number): Promise<{ subscribers: SubscriberView[]; hasMore: boolean }>;
  requestEmailSubscription(email: string, origin: string, componentIds?: string[], preferences?: SubscriberPreferences): Promise<void>;
  /** MAIL_RECIPIENTS=subscribers: the relay confirms the address in its own mail; Lamp keeps the address pending until the relay says confirmed. */
  requestRelaySubscription(email: string, turnstileToken: string, remoteIp: string | undefined, componentIds?: string[], preferences?: SubscriberPreferences): Promise<RelayConfirmAnswer>;
  /** Reads the relay's answer for a few pending relay subscribers: confirmed ones become active. */
  reconcileRelaySubscribers(): Promise<void>;
  /** Reads the relay's answer for the next few active relay subscribers: unsubscribed ones are deactivated, so the count is true without a send. */
  reconcileActiveRelaySubscribers(): Promise<void>;
  /** Records whether the relay takes this Business's subscribers; a change rebuilds the public page. */
  checkRelayReadiness(): Promise<void>;
  relayTakesSubscribers(): Promise<boolean>;
  /** Whether this installation signed the link text for that purpose. Reads nothing and writes nothing. */
  issuedLink(token: string, scope: SubscriberTokenScope): Promise<boolean>;
  /** This page's own unsubscribe token for the link in a mail the company's former Statuspage sent. */
  statuspageUnsubscribeToken(recordId: string): Promise<string | null>;
  confirm(token: string): Promise<boolean>;
  confirmLocally(subscriberId: string): Promise<boolean>;
  getManagedSubscription(token: string): Promise<{ unsubscribeToken: string; subscriber: SubscriberView; components: Array<{ id: string; name: string }> } | null>;
  updateManagedSelection(token: string, componentIds: string[],webhookFormat?:WebhookFormat, preferences?: SubscriberPreferences): Promise<boolean>;
  unsubscribe(token: string): Promise<boolean>;
  createWebhookSubscription(input: { destination: string; contactEmail: string; componentIds: string[];webhookFormat?:WebhookFormat; preferences?: SubscriberPreferences }): Promise<SubscriberView>;
  deleteSubscriber(subscriberId: string, operatorId: string): Promise<boolean>;
  expirePending(scheduledAt?: number): Promise<void>;
  requestIncidentSubscription(input: IncidentFollowInput, origin: string,authority?:SubscriberWriteAuthority,operatorId?:string): Promise<{id:string;reference:string;title:string;subscriberId:string;created:boolean}>;
  removeIncidentSubscription(incidentId:string,subscriberId:string,operatorId:string,authority:SubscriberWriteAuthority):Promise<boolean>;
  getConfirmationIncident(token:string): Promise<IncidentSubscription|null>;
  listIncident(incidentId:string,limit:number,offset:number):Promise<SubscriberView[]>;
  inviteImported(subscriberId: string, origin: string, pageName: string, claimSend: () => Promise<boolean>): Promise<boolean>;
}

const SUBSCRIBER_ICONS = {
  mail: '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="6" y="11" width="36" height="26" rx="4" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="m8 14 16 12 16-12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"/></svg>',
  done: '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="17" fill="none" stroke="currentColor" stroke-width="2.5"/><path d="m16 24.5 5.5 5.5L32.5 19" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
} as const;

/** One branded card under the business's masthead: the subscribe result and every emailed-link page. */
export function renderSubscriberTokenPage(title: string, body: string, brand: PublicBrand, icon?: keyof typeof SUBSCRIBER_ICONS, subscribeOffered = true) {
  const mark = icon ? `<span class="subscriber-icon">${SUBSCRIBER_ICONS[icon]}</span>` : "";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(title)} · ${escapeHtml(brand.pageName)}</title><link rel="icon" href="/assets/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/assets/status-page.css"></head><body><main class="page subscriber-page">${publicMasthead(brand, subscribeOffered ? "subscribe" : undefined, subscribeOffered)}<section class="subscriber-document" aria-labelledby="subscriber-title">${mark}<h1 id="subscriber-title">${escapeHtml(title)}</h1>${body}</section></main></body></html>`;
}

/** The 202 answer never claims mail went out: the relay may hold or refuse a confirmation without saying so. */
export const confirmationTitle = "A confirmation may arrive soon";
export const confirmationMessage = (address: string) => `If ${address} can get updates, a confirmation arrives within a few minutes.`;

/** What a visitor sees right after the subscribe form. The same for new, pending, active and suppressed addresses. */
export function renderSubscribeResult(input: { email: string; components: string[] }, brand: PublicBrand, localMail = false) {
  const email = `<strong class="subscriber-email">${escapeHtml(input.email)}</strong>`;
  const scope = `<div class="subscriber-scope"><p class="subscriber-kicker">You'll hear about</p><p class="subscriber-scope-value">${input.components.length ? input.components.map(escapeHtml).join(", ") : "All components"}</p></div>`;
  const again = `<p><a class="subscriber-again" href="/#subscribe">Wrong address? Subscribe again <span aria-hidden="true">→</span></a></p>`;
  if (localMail) return renderSubscriberTokenPage("Local subscription", `<p>No email was sent on this computer for ${email}.</p>${scope}<p>The local owner can confirm pending subscribers in Subscribers → Delivery log.</p>${again}`, brand, "mail");
  return renderSubscriberTokenPage(confirmationTitle, `<p>${confirmationMessage(email)}</p>${scope}<p>Confirmation links work for 3 days. An address that already asked today gets no second link.</p>${again}`, brand, "mail");
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character] ?? character);
}

export function createSubscribersService(
  repository: SubscriberRepository,
  options: { sms?: SmsIntake & {subscribeIncident:(input:{incidentId:string;phone:string;includeReport?:boolean},origin:string,authority?:SubscriberWriteAuthority,operatorId?:string)=>Promise<{subscriberId:string;created:boolean}>}; onLimitAlert?: (alert:{eventId:string;title:string;text:string})=>Promise<void>; pageBrand?: () => Promise<PublicBrand>; pageTime: (at: string) => Promise<string>; statuspageSubscriber?: (recordId: string) => Promise<string | null>; mail?: MailSender; relay?: RelaySubscriberMail; fromAddress?: string | (() => Promise<string>); tokenSecret?: string; confirmationPolicy?: SubscriberConfirmationPolicy; events?: SubscriberEvents },
): SubscribersService {
  const policy = options.confirmationPolicy ?? defaultSubscriberConfirmationPolicy;
  const tokens = options.tokenSecret ? new SubscriberTokenCodec(options.tokenSecret) : null;
  const events = options.events ?? defaultSubscriberEvents;

  async function emitAfterCommit(callback: () => Promise<void>) {
    try {
      await callback();
    } catch (cause) {
      console.error("Lamp subscriber event listener failed after its fact was committed.", cause);
    }
  }

  function requiredMailAndTokens() {
    if (!options.mail?.configured || !options.fromAddress || !tokens) throw new MailUnavailableError();
    return { mail: options.mail, tokens };
  }

  async function configuredFromAddress() {
    const address = typeof options.fromAddress === "function" ? await options.fromAddress() : options.fromAddress;
    if (!address) throw new MailUnavailableError();
    return address;
  }

  async function ensureConfirmationMail() {
    requiredMailAndTokens();
    await configuredFromAddress();
  }

  async function issuedToken(subscriberId: string, scope: SubscriberTokenScope, expiresAt: string | null) {
    if (!tokens) throw new Error("SUBSCRIBER_TOKEN_SECRET is required for subscriber tokens.");
    const id = createUlid();
    const token = await tokens.encode({ id, scope });
    const issuedId = await repository.ensureToken(subscriberId, scope, { id, tokenHash: await tokens.hash(token), expiresAt }, nowIso());
    return { token: issuedId === id ? token : await tokens.encode({ id: issuedId, scope }) };
  }

  async function fromToken(token: string, scope: SubscriberTokenScope) {
    if (!tokens || !(await tokens.validatesShapeAndSignature(token, scope))) return null;
    return repository.findSubscriberByToken(await tokens.hash(token), scope, nowIso());
  }

  async function visibleSelection(componentIds: string[]) {
    const valid = new Set((await repository.listVisibleComponents()).map((component) => component.id));
    return [...new Set(componentIds)].filter((componentId) => valid.has(componentId));
  }

  // Subscription mail goes straight to the provider, outside notification
  // deliveries; its outcome is recorded so Deliveries can show it.
  async function sendSubscriptionMail(mail: MailSender, subscriberId: string, kind: SubscriptionMailKind, message: MailMessage) {
    let outcome: SubscriptionMailOutcome = "failed";
    try {
      outcome = (await mail.send({ ...message, html: renderEmailDocument(message.subject, `<h1>${escapeHtml(message.subject)}</h1><div style="white-space:pre-wrap;overflow-wrap:anywhere">${renderUpdateHtml(message.text)}</div>`) }))?.disposition === "suppressed" ? "suppressed" : "accepted";
    } catch (cause) {
      if (isUncertain(cause)) outcome = "uncertain";
      throw cause;
    } finally {
      // What became of the mail stays the answer, also when this record cannot be saved.
      await repository.recordSubscriptionMail(subscriberId, kind, outcome, nowIso()).catch(() => console.error("Lamp could not record the outcome of a subscription email."));
    }
  }

  async function view(subscriber: StoredSubscriber): Promise<SubscriberView> {
    const [componentSelections,addedBy,webhookFormat]=await Promise.all([repository.listComponents(subscriber.id),repository.intake.addedBy(subscriber.id),subscriber.channel==="webhook"?repository.formats.get(subscriber.id):Promise.resolve(null)]);
    return { ...subscriber, incident: await repository.incidents.get(subscriber.id), componentSelections, addedBy,webhookFormat, preferences: storedPreferences(subscriber) };
  }

  async function checkLimits() {
    if(options.onLimitAlert) for(const alert of await repository.limits.alerts()) await options.onLimitAlert(alert);
  }

  const pageBrand=async():Promise<PublicBrand>=>options.pageBrand?options.pageBrand():{ pageName: lampConfig.pageName, tagline: "", hasLogo: false };
  const pageName=async()=>(await pageBrand()).pageName;
  const sendIntakeConfirmation=createIntakeConfirmationSender(repository,{
    mail:()=>requiredMailAndTokens().mail,from:configuredFromAddress,pageName,pageTime:options.pageTime,issue:issuedToken,
    send:(mail,subscriberId,message)=>sendSubscriptionMail(mail,subscriberId,"confirmation",message),
  });
  const intake=createSubscriberIntakeService(repository,{sms:options.sms,
    view:async id=>{const row=await repository.findSubscriber(id);if(!row)throw new Error("Subscriber no longer exists.");return view(row);},
    ensureConfigured:ensureConfirmationMail,
    sendConfirmation:sendIntakeConfirmation,
    checkLimits,
  });

  const incidentSubscriptions=createIncidentSubscriptionService(repository,{
    policy,mail:()=>requiredMailAndTokens().mail,from:configuredFromAddress,pageName,issue:issuedToken,
    send:sendSubscriptionMail,sms:options.sms,checkLimits,
  });
  return {
    requestIncidentSubscription:incidentSubscriptions.request,
    async removeIncidentSubscription(incidentId,subscriberId,operatorId,authority) {
      const scope=await repository.incidents.get(subscriberId);
      if(scope?.id!==incidentId)return false;
      await repository.anonymizeAndDeactivate(subscriberId,operatorId,nowIso(),authority);
      return true;
    },
    async issuedLink(token, scope) {
      return Boolean(tokens) && await tokens!.validatesShapeAndSignature(token, scope);
    },
    async statuspageUnsubscribeToken(recordId) {
      const subscriberId = await options.statuspageSubscriber?.(recordId);
      return subscriberId ? (await issuedToken(subscriberId, "unsubscribe", null)).token : null;
    },
    async getConfirmationIncident(token) {
      const matched=await fromToken(token,"confirm");
      return matched?repository.incidents.get(matched.subscriber.id):null;
    },
    async listIncident(incidentId,limit,offset) {
      const rows=await Promise.all((await repository.incidents.listIds(incidentId,limit,offset)).map(id=>repository.findSubscriber(id)));
      return Promise.all(rows.filter((row):row is StoredSubscriber=>Boolean(row)).map(view));
    },
    intake,
    async canSendConfirmationEmail() {
      try {
        await ensureConfirmationMail();
        return true;
      } catch (cause) {
        if (cause instanceof MailUnavailableError) return false;
        throw cause;
      }
    },
    getLimits:()=>repository.limits.report(),
    checkLimits,
    getPageName: pageName,
    getPageBrand: pageBrand,
    async componentNames(componentIds) {
      const wanted = new Set(componentIds);
      return wanted.size ? (await repository.listVisibleComponents()).filter((component) => wanted.has(component.id)).map((component) => component.name) : [];
    },
    async listPage(limit, offset) {
      const rows = await repository.listSubscribers(limit + 1, offset);
      // The extra row answers Next; only displayed rows need selections and
      // incident/operator details. Capacity remains a separate aggregate query.
      return { subscribers: await Promise.all(rows.slice(0, limit).map(view)), hasMore: rows.length > limit };
    },
    async list(limit = 100, offset = 0) {
      return Promise.all((await repository.listSubscribers(limit, offset)).map(view));
    },
    async requestEmailSubscription(rawEmail, origin, componentIds = [], preferences) {
      await repository.limits.assertAvailable("email");
      const { mail } = requiredMailAndTokens();
      const fromAddress = await configuredFromAddress();
      const pageName = await this.getPageName();
      const email = normalizeEmail(rawEmail);
      const timestamp = nowIso();
      const requiresConfirmation = policy.requiresConfirmation();
      // Import custody erasures are left to the scheduled run.
      await repository.deleteExpiredPending(new Date(Date.now() - PENDING_WINDOW_MS).toISOString(), 0);
      let subscriber = await repository.findSubscriberByDestination(email);
      const wasActive = subscriber?.state === "active";
      // Only a new or re-opened subscription takes the form's selection, so a
      // submit for an existing address changes nothing about it (SUB-012).
      const opened = !subscriber || subscriber.state === "deactivated";
      if (!subscriber) {
        const id = createUlid();
        await repository.createPendingSubscriber({
          id, channel: "email", destination: email, contactEmail: null, state: requiresConfirmation ? "pending" : "active", selectionMode: "all",
          tokenHash: await hashOpaqueToken(createOpaqueToken()), deactivationReason: null, deactivatedAt: null, createdAt: timestamp, updatedAt: timestamp,
        });
        // A concurrent submit can win the unique destination insert. Reload by
        // destination so both requests continue with that one subscription.
        subscriber = await repository.findSubscriberByDestination(email);
      } else if (subscriber.state === "deactivated") {
        await repository.createPendingSubscriber({ ...subscriber, state: requiresConfirmation ? "pending" : "active", deactivationReason: null, deactivatedAt: null, createdAt: timestamp, updatedAt: timestamp });
        subscriber = await repository.findSubscriber(subscriber.id);
      }
      if (!subscriber) throw new Error("Subscriber was not stored.");
      if (opened) {
        await repository.updateSelection(subscriber.id, await visibleSelection(componentIds), timestamp);
        await repository.preferences.set(subscriber.id, preferences ?? defaultPreferences("email"));
      }
      await this.checkLimits();
      if (subscriber.state === "pending" && await repository.intake.has(subscriber.id)) {
        // CSV's first invitation belongs to the owner's explicit action. A
        // repeated public request must not bypass that claim. An unsubscribe
        // followed by a fresh public opt-in starts its own new lifetime.
        if (opened) await sendIntakeConfirmation(subscriber.id,origin,null,false);
        return;
      }

      // An established subscriber gets the same neutral form response plus a
      // management-only email. This is not a confirmation message and does
      // not consume the confirmation anti-bomb allowance. It has its own: one
      // per subscription in the same 24 hours, reserved before sending. A
      // re-opened subscription has a new created_at, so it starts a new one.
      if (subscriber.state === "active" && wasActive) {
        const allowed = await repository.recordConfirmationSendIfAllowed(
          await hashOpaqueToken(`management-subscription:${subscriber.id}:${subscriber.createdAt}`),
          new Date(Date.now() - CONFIRMATION_WINDOW_MS).toISOString(),
          timestamp,
        );
        if (!allowed) return;
        const manage = await issuedToken(subscriber.id, "manage", null);
        const manageUrl = new URL(`/manage/${encodeURIComponent(manage.token)}`, origin).toString();
        await sendSubscriptionMail(mail, subscriber.id, "already-subscribed", {
          from: fromAddress, to: email, subject: `You are already subscribed to ${pageName}`,
          text: `You are already subscribed to ${pageName}. Manage this subscription: ${manageUrl}`,
          headers: { "Auto-Submitted": "auto-generated" }, idempotencyKey: `already-subscribed/${subscriber.id}/${timestamp}`,
        });
        return;
      }

      // The conditional upsert is the anti-bomb gate: concurrent submits let
      // exactly one sender reserve the 24-hour confirmation slot.
      const allowed = await repository.recordConfirmationSendIfAllowed(
        await hashOpaqueToken(confirmationAllowanceKey(email)),
        new Date(Date.now() - CONFIRMATION_WINDOW_MS).toISOString(),
        timestamp,
      );
      if (!allowed) return;

      const manage = await issuedToken(subscriber.id, "manage", null);
      const unsubscribe = await issuedToken(subscriber.id, "unsubscribe", null);
      if (subscriber.state === "active") {
        const manageUrl = new URL(`/manage/${encodeURIComponent(manage.token)}`, origin).toString();
        await sendSubscriptionMail(mail, subscriber.id, "subscribed", { from: fromAddress, to: email, subject: `${pageName} subscription`, text: `You are subscribed to ${pageName}. Manage this subscription: ${manageUrl}`, headers: { "Auto-Submitted": "auto-generated" }, idempotencyKey: `subscriber-active/${subscriber.id}` });
        return;
      }
      const confirm = await issuedToken(subscriber.id, "confirm", new Date(Date.parse(subscriber.createdAt) + PENDING_WINDOW_MS).toISOString());
      const confirmationUrl = new URL(`/confirm-subscription/${encodeURIComponent(confirm.token)}`, origin).toString();
      const unsubscribeUrl = new URL(`/unsubscribe/${encodeURIComponent(unsubscribe.token)}`, origin).toString();
      await sendSubscriptionMail(mail, subscriber.id, "confirmation", {
        from: fromAddress, to: email, subject: `Confirm your ${pageName} subscription`,
        text: `${pageName}\n\nConfirm this subscription: ${confirmationUrl}\n\nIf this was not you, you can ignore this email. Unsubscribe: ${unsubscribeUrl}\nReturn to status: ${new URL("/", origin).href}`,
        headers: { "Auto-Submitted": "auto-generated" }, idempotencyKey: `subscriber-confirmation/${subscriber.id}/${subscriber.createdAt}`,
      });
    },
    async requestRelaySubscription(rawEmail, turnstileToken, remoteIp, componentIds = [], preferences) {
      if (!options.relay?.configured) throw new MailUnavailableError();
      await repository.limits.assertAvailable("email");
      const email = normalizeEmail(rawEmail);
      const answer = await options.relay.confirm(email, turnstileToken, remoteIp);
      if (answer !== "accepted") return answer;
      // The relay holds consent. Lamp keeps the address (to know whom to send to) and the form's selection,
      // pending until the relay says confirmed. An existing pending or active address is left as it is (SUB-012).
      const existing = await repository.findSubscriberByDestination(email);
      if (existing && existing.state !== "deactivated") return answer;
      const timestamp = nowIso();
      await repository.createPendingSubscriber({
        id: existing?.id ?? createUlid(), channel: "email", destination: email, contactEmail: null, state: "pending", selectionMode: "all",
        tokenHash: existing?.tokenHash ?? await hashOpaqueToken(createOpaqueToken()), deactivationReason: null, deactivatedAt: null, createdAt: timestamp, updatedAt: timestamp,
      });
      const subscriber = await repository.findSubscriberByDestination(email);
      if (!subscriber) throw new Error("Subscriber was not stored.");
      await repository.updateSelection(subscriber.id, await visibleSelection(componentIds), timestamp);
      await repository.preferences.set(subscriber.id, preferences ?? defaultPreferences("email"));
      await checkLimits();
      return answer;
    },
    async checkRelayReadiness() {
      if (!options.relay?.configured) return;
      await repository.relayReadiness.record(await options.relay.takesSubscribers(), nowIso());
    },
    relayTakesSubscribers: () => repository.relayReadiness.proved(),
    async reconcileRelaySubscribers() {
      if (!options.relay?.configured) return;
      const failures: unknown[] = [];
      for (const subscriber of await repository.relay.pendingEmail(RELAY_CHECKS_PER_RUN)) {
        // Marked first, so one address the relay cannot answer never holds up the others.
        await repository.relay.checked(subscriber.id, nowIso());
        try {
          // A pending address only becomes active or expires; the relay's link lasts as long as the pending window.
          if (await options.relay.status(subscriber.destination) !== "confirmed") continue;
          const timestamp = nowIso();
          if (await repository.relay.activate(subscriber.id, timestamp)) await emitAfterCommit(() => events.subscriberConfirmed({ subscriberId: subscriber.id, channel: "email", occurredAt: timestamp }));
        } catch (cause) { failures.push(cause); }
      }
      if (failures.length) throw new AggregateError(failures, `The mail relay could not answer ${failures.length} subscriber status reads.`);
    },
    async reconcileActiveRelaySubscribers() {
      if (!options.relay?.configured) return;
      const { rows, next } = await repository.relay.activeEmailAfterCursor(RELAY_ACTIVE_CHECKS_PER_PASS);
      await repository.relay.activeChecked(next, nowIso());
      const failures: unknown[] = [];
      for (const subscriber of rows) {
        try {
          // Only the relay's "unsubscribed" ends a subscription here, as in a refused send: any other answer keeps the row.
          if (await options.relay.status(subscriber.destination) !== "unsubscribed") continue;
          const timestamp = nowIso();
          if (await repository.relay.leave(subscriber.id, timestamp)) await emitAfterCommit(() => events.subscriberDeactivated({ subscriberId: subscriber.id, channel: "email", occurredAt: timestamp, reason: "unsubscribed" }));
        } catch (cause) { failures.push(cause); }
      }
      if (failures.length) throw new AggregateError(failures, `The mail relay could not answer ${failures.length} subscriber status reads.`);
    },
    async confirmLocally(subscriberId) {
      const subscriber = await repository.findSubscriber(subscriberId);
      if (!subscriber || subscriber.state !== "pending" || !["email", "webhook"].includes(subscriber.channel)) return false;
      const deadline = new Date(Date.parse(subscriber.createdAt) + PENDING_WINDOW_MS).toISOString();
      if (Date.parse(deadline) <= Date.now()) return false;
      // Reuse the signed confirmation token and its normal lifecycle checks,
      // including the confirmation event, rather than writing active directly.
      const { token } = await issuedToken(subscriberId, "confirm", deadline);
      return this.confirm(token);
    },
    async confirm(token) {
      const matched = await fromToken(token, "confirm");
      if (!matched || matched.subscriber.state !== "pending") return false;
      const timestamp = nowIso();
      if (!await repository.confirmSubscriber({ subscriberId: matched.subscriber.id, tokenHash: matched.token.tokenHash }, timestamp)) return false;
      await emitAfterCommit(() => events.subscriberConfirmed({ subscriberId: matched.subscriber.id, channel: matched.subscriber.channel, occurredAt: timestamp }));
      return true;
    },
    async getManagedSubscription(token) {
      const matched = await fromToken(token, "manage");
      if (!tokens || !matched || matched.subscriber.state !== "active") return null;
      const id = createUlid();
      const candidate = await tokens.encode({ id, scope: "unsubscribe" });
      const authorizedId = await repository.ensureManagedUnsubscribeToken(matched.subscriber.id, matched.token.tokenHash, { id, tokenHash: await tokens.hash(candidate) }, nowIso());
      if (!authorizedId) return null;
      const unsubscribeToken = authorizedId === id ? candidate : await tokens.encode({ id: authorizedId, scope: "unsubscribe" });
      return { unsubscribeToken, subscriber: await view(matched.subscriber), components: await repository.listVisibleComponents() };
    },
    async updateManagedSelection(token, componentIds,webhookFormat, preferences) {
      const matched = await fromToken(token, "manage");
      if (!matched || await repository.incidents.get(matched.subscriber.id) || matched.subscriber.state !== "active" || (webhookFormat && matched.subscriber.channel!=="webhook")) return false;
      return repository.updateManagedSelection({ subscriberId: matched.subscriber.id, tokenHash: matched.token.tokenHash }, await visibleSelection(componentIds), nowIso(),webhookFormat, preferences);
    },
    async unsubscribe(token) {
      const matched = await fromToken(token, "unsubscribe");
      if (!matched || matched.subscriber.state === "deactivated") return false;
      const timestamp = nowIso();
      // Following an emailed unsubscribe link proves the address is the subscriber's
      // own, so it restores the address's confirmation allowance (SUB-001): a later
      // re-subscribe gets a fresh confirmation instead of silence.
      const incidentContact = matched.subscriber.channel === "webhook" && await repository.incidents.get(matched.subscriber.id) ? matched.subscriber.contactEmail : null;
      const confirmationAddress = matched.subscriber.channel === "email" ? matched.subscriber.destination : incidentContact;
      const allowance = confirmationAddress ? await hashOpaqueToken(confirmationAllowanceKey(confirmationAddress)) : null;
      if (!await repository.unsubscribeSubscriber({ subscriberId: matched.subscriber.id, tokenHash: matched.token.tokenHash }, timestamp, allowance)) return false;
      await emitAfterCommit(() => events.subscriberDeactivated({ subscriberId: matched.subscriber.id, channel: matched.subscriber.channel, occurredAt: timestamp, reason: "unsubscribed" }));
      return true;
    },
    async createWebhookSubscription(input) {
      await repository.limits.assertAvailable("webhook");
      if (!hasSafeWebhookDestination(input.destination)) throw new Error("Webhook destinations must be public HTTPS URLs without credentials or a port.");
      const contactEmail = normalizeEmail(input.contactEmail);
      const timestamp = nowIso();
      const id = createUlid();
      await repository.createPendingSubscriber({
        id, channel: "webhook", destination: input.destination, contactEmail, state: "active", selectionMode: input.componentIds.length ? "selected" : "all",
        tokenHash: await hashOpaqueToken(createOpaqueToken()), deactivationReason: null, deactivatedAt: null, createdAt: timestamp, updatedAt: timestamp,
      });
      const subscriber = await repository.findSubscriberByDestination(input.destination);
      if (!subscriber) throw new Error("Webhook subscriber was not stored.");
      if (input.componentIds.length) await repository.updateSelection(subscriber.id, input.componentIds, timestamp);
      if (input.webhookFormat) await repository.formats.set(subscriber.id,input.webhookFormat);
      await repository.preferences.set(subscriber.id, input.preferences ?? defaultPreferences("webhook"));
      await this.checkLimits();
      const stored = await repository.findSubscriber(subscriber.id);
      if (!stored) throw new Error("Webhook subscriber no longer exists.");
      return view(stored);
    },
    async deleteSubscriber(subscriberId, operatorId) {
      const subscriber = await repository.findSubscriber(subscriberId);
      if (!subscriber) return false;
      const timestamp = nowIso();
      await repository.anonymizeAndDeactivate(subscriberId, operatorId, timestamp);
      await emitAfterCommit(() => events.subscriberDeactivated({ subscriberId, channel: subscriber.channel, occurredAt: timestamp, reason: "deleted by operator" }));
      return true;
    },
    /** A subscriber moved from another status page: one confirmation, nothing
     * about past incidents; without it the subscription expires as SUB-003 says. */
    async inviteImported(subscriberId, origin, pageName, claimSend) {
      const { mail } = requiredMailAndTokens();
      const subscriber = await repository.findSubscriber(subscriberId);
      if (!subscriber || subscriber.state !== "pending" || subscriber.channel !== "email") return false;
      const deadline = new Date(Date.parse(subscriber.createdAt) + PENDING_WINDOW_MS).toISOString();
      if (Date.parse(deadline) <= Date.now()) return false;
      const fromAddress = await configuredFromAddress();
      // Token reuse atomically caps expiry at this deadline, including when a
      // visitor requests a separate confirmation while the invitation is issued.
      const confirm = await issuedToken(subscriber.id, "confirm", deadline);
      const unsubscribe = await issuedToken(subscriber.id, "unsubscribe", null);
      const confirmationUrl = new URL(`/confirm-subscription/${encodeURIComponent(confirm.token)}`, origin).toString();
      const unsubscribeUrl = new URL(`/unsubscribe/${encodeURIComponent(unsubscribe.token)}`, origin).toString();
      if (Date.parse(deadline) <= Date.now()) return false;
      const message = {
        from: fromAddress, to: subscriber.destination, subject: `Confirm your ${pageName} subscription`,
        text: `${pageName} has moved its status page. You subscribed to its updates there; confirm before ${await options.pageTime(deadline)} (the remaining part of the 72-hour window from import) to keep receiving them: ${confirmationUrl}\n\nIf you do nothing, you will receive no further email from this page. Unsubscribe: ${unsubscribeUrl}\nReturn to status: ${new URL("/", origin).href}`,
        headers: { "Auto-Submitted": "auto-generated" }, idempotencyKey: `subscriber-import-invite/${subscriber.id}`,
      };
      // Prepare subscriber authority before the claim. Adapter preparation may
      // explicitly prove non-submission; arbitrary send errors stay claimed.
      if (!await claimSend()) return false;
      await mail.send(message);
      return true;
    },
    async expirePending(scheduledAt = Date.now()) {
      const now = new Date(scheduledAt).toISOString();
      for (const id of await repository.incidentLifecycle.expireAndListAddresses(now)) {
        await repository.anonymizeAndDeactivate(id, null, now);
      }
      await repository.deleteExpiredPending(new Date(scheduledAt - PENDING_WINDOW_MS).toISOString(), CUSTODY_ERASURES_PER_RUN);
      await checkLimits();
    },
  };
}

export function renderSubscriberManagementPage(input: { unsubscribeToken: string; subscriber: SubscriberView; components: Array<{ id: string; name: string }> }, brand: PublicBrand, subscribeOffered = true) {
  const selected = new Set(input.subscriber.componentSelections.map((selection) => selection.componentId));
  const checks = input.components.map((component) => `<label><input type="checkbox" name="componentId" value="${escapeHtml(component.id)}"${input.subscriber.selectionMode === "all" || selected.has(component.id) ? " checked" : ""}> ${escapeHtml(component.name)}</label>`).join("");
  const format = input.subscriber.channel === "webhook" ? renderWebhookFormatField(input.subscriber.webhookFormat) : "";
  const selection = !input.subscriber.incident && (checks || format || input.subscriber.preferences) ? `<form method="post">${checks?`<fieldset><legend>Components</legend><p>Clear every selection to follow all current and future visible components.</p>${checks}</fieldset>`:""}${format}${renderPreferenceFields(input.subscriber.preferences)}<button type="submit">Save selection</button></form>` : "";
  return renderSubscriberTokenPage("Manage subscription", `${input.subscriber.incident?`<p>Following ${escapeHtml(input.subscriber.incident.reference)}</p>`:""}<p>Channel: ${escapeHtml(input.subscriber.channel)}</p>${selection}<form method="post" action="/unsubscribe/${encodeURIComponent(input.unsubscribeToken)}"><input type="hidden" name="action" value="unsubscribe"><button type="submit">Unsubscribe</button></form>`, brand, undefined, subscribeOffered);
}
