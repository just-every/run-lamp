import { maintenanceNoticeDetails } from "../../shared/maintenance-notice";
import { resolveSlackWebhook } from "../../../../modules/integrations/slack/protocol.ts";
import { classifySlackIncomingWebhook } from "../../../../modules/integrations/slack/classify.ts";
import { renderSubscriberSlackMessage } from "./slack-message";
import { formatTime } from "../public-snapshot/format";
import { lampConfig } from "../../../ext/config";
import type { DeliveryChannel, DeliveryOutcome } from "../../shared/domain";
import { createUlid, nowIso } from "../../shared/ids";
import { parsePublishedComponentChanges } from "../../shared/incident-component-changes";
import { renderNotificationUpdate } from "../../shared/update-renderer";
import { impactLabel } from "../../shared/incident-impact";
import { brandEmail, defaultEmailBranding, type EmailBranding } from "../../shared/email-branding";
import { type MailMessage, type MailSender, type MailSendRepository, type RelaySubscriberMail } from "../../platform/mail";
import { hmacSha256 } from "../../platform/security/opaque-tokens";
import { hasSafeWebhookDestination as isSafeWebhookDestination } from "../subscribers/destination";
import { SubscriberTokenCodec } from "../subscribers/tokens";
import { defaultDeliveryEvents, type DeliveryEvents } from "./events";
import type { DeliveryRepository, DeliveryLogChannel, DeliveryRow, DispatchableDelivery, PendingProviderEvent, SubscriptionMailRow } from "./repository";
import { statuspageWebhookBody } from "./statuspage-webhook";
import { defaultPageStatusRollup, type PageStatusRollupPolicy } from "../public-snapshot/policies";

import { RETRY_DELAYS_MS } from "./retry-policy";
import { HELD_RELEASED_AT, MAIL_SENDER_UNAVAILABLE, SUBSCRIBER_NOTICE_PREFIX } from "./mail-off";
import { settleHeldOperatorAlerts } from "./held-alerts";
const MAIL_OFF_NOTICE = "Lamp has no mail sender bound, so operator alert emails are not queued until one is.";
let mailOffLogged = false;
const RESEND_IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60 * 1000;
const DELIVERY_CLAIM_MS = 5 * 60 * 1000;
const PROVIDER_CALLBACK_CLAIM_MS = 5 * 60 * 1000;
// Three callback leases: a callback no send of ours has claimed by then leaves the minute sweep.
const UNMATCHED_PROVIDER_CALLBACK_MS = 3 * PROVIDER_CALLBACK_CLAIM_MS;

class TransportAuthorityUnavailable extends Error {}
class ClassifiedMailFailure extends Error {
  constructor(readonly failure: Error) { super(failure.message, { cause: failure }); }
}

type FrozenMailPayload = MailMessage & { frozenAt: string };

export interface DeliveriesService {
  list(filter?: { channel?: DeliveryLogChannel; outcome?: DeliveryOutcome; incidentUpdateId?: string; limit?: number; offset?: number }): Promise<DeliveryRow[]>;
  export(filter?: { channel?: DeliveryLogChannel; outcome?: DeliveryOutcome; incidentUpdateId?: string }): Promise<DeliveryRow[]>;
  listSubscriptionMail(limit?: number): Promise<SubscriptionMailRow[]>;
  /** A mail sender is bound, so operator alert email can be sent. */
  readonly mailBound: boolean;
  dispatchDue(origin: string, limit?: number): Promise<void>;
  dispatchEvent(eventId: string, origin: string, source?: "publication"): Promise<string | null>;
  dispatchDelivery(deliveryId: string, origin: string, source?: "publication"): Promise<void>;
  handleProviderEvent(input: { id: string; providerMessageId: string | null; type: "delivered" | "bounced" | "complained"; hardBounce?: boolean }): Promise<void>;
  queueOperatorAlert(input: { eventId: string; title: string; text: string; recipients?: string[] }): Promise<void>;
}

function retryAt(attempt: number) {
  const delay = RETRY_DELAYS_MS[Math.min(Math.max(attempt - 1, 0), RETRY_DELAYS_MS.length - 1)];
  return new Date(Date.now() + delay).toISOString();
}

function pendingMailFailover(error:unknown) {
  if(!error||typeof error!=='object'||!('mailFailoverAt'in error)||typeof error.mailFailoverAt!=='string')return null;
  const deadline=Date.parse(error.mailFailoverAt);
  return Number.isFinite(deadline)&&deadline>Date.now()?deadline:null;
}

function permanentDeliveryError(message: string) {
  const error = new Error(message) as Error & { retryable?: boolean };
  error.retryable = false;
  return error;
}

/** Slack drops no doubles, so a post that may be in the channel is not made again. */
function unconfirmedSlackPost(receipt: string) {
  return Object.assign(permanentDeliveryError("Slack did not confirm this message. It may be in the channel, so Lamp does not post it again."), { providerMessageId: receipt });
}

function parseFrozenMailPayload(value: string): FrozenMailPayload {
  const payload = JSON.parse(value) as Partial<FrozenMailPayload>;
  if (typeof payload.frozenAt !== "string" || typeof payload.from !== "string" || typeof payload.to !== "string" || typeof payload.subject !== "string" || typeof payload.text !== "string" || typeof payload.idempotencyKey !== "string" || !payload.headers || typeof payload.headers !== "object") throw permanentDeliveryError("Stored delivery envelope is invalid.");
  return payload as FrozenMailPayload;
}

function displayNotificationTime(value: string, timezone: string | null) {
  return formatTime(value, timezone ?? "UTC");
}

export function renderMaintenanceNoticeEmail(input: {
  title: string;
  kind: NonNullable<DispatchableDelivery["maintenanceNoticeKind"]>;
  state: NonNullable<DispatchableDelivery["maintenanceState"]>;
  startsAt: string | null;
  endsAt: string | null;
  timezone: string | null;
  fields: ReturnType<typeof maintenanceNoticeDetails>;
}) {
  const starts = input.startsAt ? displayNotificationTime(input.startsAt, input.timezone) : "Not recorded";
  const ends = input.endsAt ? displayNotificationTime(input.endsAt, input.timezone) : "Not recorded";
  const kind = input.kind[0]!.toUpperCase() + input.kind.slice(1);
  const plainText = [
    input.title,
    `Status: ${input.state}`,
    `Notice: ${kind}`,
    `Start: ${starts}`,
    `End: ${ends}`,
    ...input.fields.map(field => field.label ? `${field.label}: ${field.value}` : field.value),
  ].filter(Boolean).join("\n\n");
  return { subject: `${kind}: ${input.title}`, plainText };
}

function renderMaintenanceNotice(delivery: DispatchableDelivery) {
  if (!delivery.maintenanceReference || !delivery.maintenanceTitle || !delivery.maintenanceState || !delivery.maintenanceNoticeKind) return null;
  return { email: renderMaintenanceNoticeEmail({
    title: delivery.maintenanceTitle,
    kind: delivery.maintenanceNoticeKind,
    state: delivery.maintenanceState,
    startsAt: delivery.maintenanceStartsAt,
    endsAt: delivery.maintenanceEndsAt,
    timezone: delivery.timezone,
    fields: maintenanceNoticeDetails(delivery.maintenanceNoticeBody ?? "", delivery.maintenanceReference, delivery.maintenanceTitle),
  }) };
}

export function createDeliveriesService(
  repository: DeliveryRepository,
  options: { sends: MailSendRepository; subscriberTransportAuthority?: (delivery: DispatchableDelivery, destination: string) => Promise<boolean>; operatorChatAlert?: (input: { eventId: string; title: string; text: string }) => Promise<void>; pageStatusRollup?: PageStatusRollupPolicy; emailBranding?: () => Promise<{ branding: EmailBranding; hasLogo: boolean }>; pageName?: () => Promise<string>; effectsPaused?: boolean; mail?: MailSender; relaySubscribers?: RelaySubscriberMail; fromAddress?: string | (() => Promise<string>); appOrigin?: string; subscriberTokenSecret?: string; webhookSigningSecret?: string | string[]; events?: DeliveryEvents },
): DeliveriesService {
  const tokens = options.subscriberTokenSecret ? new SubscriberTokenCodec(options.subscriberTokenSecret) : null;
  const events = options.events ?? defaultDeliveryEvents;
  const pageRollup = options.pageStatusRollup ?? defaultPageStatusRollup;

  async function emitAfterCommit(callback: () => Promise<void>) {
    try {
      await callback();
    } catch (cause) {
      console.error("Lamp delivery event listener failed after its fact was committed.", cause);
    }
  }

  async function deactivateSubscriber(delivery: Pick<DispatchableDelivery, "subscriberId" | "channel">, reason: string, timestamp: string) {
    if (!(await repository.deactivateSubscriber(delivery.subscriberId, reason, timestamp))) return false;
    await emitAfterCommit(() => events.subscriberDeactivated({ subscriberId: delivery.subscriberId, channel: delivery.channel, occurredAt: timestamp, reason }));
    return true;
  }

  async function configuredFromAddress() {
    const address = typeof options.fromAddress === "function" ? await options.fromAddress() : options.fromAddress;
    if (!address) throw new Error(MAIL_SENDER_UNAVAILABLE);
    return address;
  }

  async function queueMailAlert(input: { eventId: string; title: string; text: string; recipients?: string[] }) {
    // With no mail sender bound, an alert email has nowhere to go: queue no row
    // (one failing row per alert only buried Overview). Chat alerts still post.
    if (!options.mail?.configured) {
      if (!mailOffLogged) console.warn(MAIL_OFF_NOTICE);
      mailOffLogged = true;
      return;
    }
    const from = await configuredFromAddress();
    const recipients = input.recipients ?? await repository.listActiveOperatorEmails();
    if (!recipients.length) return;
    const now = nowIso();
    await repository.enqueueOperatorAlert({
      id: createUlid(), eventId: input.eventId,
      // Freeze the entire envelope before an outbox attempt. This gives a
      // provider retry its original From, recipients, and content.
      payloadJson: JSON.stringify({ from, recipients, title: input.title, text: input.text }),
      now,
    });
  }

  async function queueOperatorAlert(input: { eventId: string; title: string; text: string; recipients?: string[] }) {
    await queueMailAlert(input);
    await options.operatorChatAlert?.(input);
  }

  async function stableTokens(subscriberId: string) {
    if (!tokens) throw new Error("SUBSCRIBER_TOKEN_SECRET is required for notification links.");
    const candidate = async (scope: "manage" | "unsubscribe") => {
      const id = createUlid();
      const token = await tokens!.encode({ id, scope });
      return { id, tokenHash: await tokens!.hash(token) };
    };
    const [manage, unsubscribe] = await Promise.all([candidate("manage"), candidate("unsubscribe")]);
    const stored = await repository.ensureNotificationTokens(subscriberId, { manage, unsubscribe }, nowIso());
    if (!stored) return null;
    const values = await Promise.all([
      tokens.encode({ id: stored.manage, scope: "manage" }),
      tokens.encode({ id: stored.unsubscribe, scope: "unsubscribe" }),
    ]);
    return { manage: values[0], unsubscribe: values[1] };
  }

  async function recordFailure(delivery: DispatchableDelivery, error: unknown) {
    const timestamp = nowIso();
    const attempt = (await repository.getAttemptCount(delivery.id)) + 1;
    const description = error instanceof Error ? error.message.slice(0, 1000) : "Delivery failed.";
    const providerMessageId = error && typeof error === "object" && "providerMessageId" in error && typeof error.providerMessageId === "string" ? error.providerMessageId : null;
    await repository.recordAttempt({ id: createUlid(), deliveryId: delivery.id, attemptNumber: attempt, attemptedAt: timestamp, providerMessageId, error: description, createdAt: timestamp });
    const retryable = !(error && typeof error === "object" && "retryable" in error) || (error as { retryable?: boolean }).retryable !== false;
    if (!retryable || attempt > RETRY_DELAYS_MS.length && !pendingMailFailover(error)) {
      await repository.markOutcome(delivery.id, "failed", timestamp, timestamp);
      if (providerMessageId && await applyPendingProviderEvents(providerMessageId)) return;
      await emitAfterCommit(() => events.notificationFailed({ deliveryId: delivery.id, subscriberId: delivery.subscriberId, notificationEventId: delivery.notificationEventId ?? delivery.id, failedAt: timestamp }));
      await queueOperatorAlert({
        eventId: `delivery-failed/${delivery.id}`,
        title: "Lamp could not deliver a subscriber notification",
        text: `Delivery ${delivery.id} to ${delivery.channel} subscriber ${delivery.subscriberId} could not confirm delivery: ${description}`,
      });
      if (delivery.channel === "webhook" && (await repository.countConsecutiveOutcomes(delivery.subscriberId, "webhook", ["failed"], 10)) >= 10) {
        await deactivateSubscriber(delivery, "ten consecutive webhook delivery failures", timestamp);
        if (delivery.contactEmail) await queueMailAlert({
          eventId: `webhook-deactivated/${delivery.subscriberId}`,
          title: "Lamp disabled a failing webhook subscription",
          text: "Lamp stopped sending to this webhook endpoint after ten consecutive failed deliveries. An operator can add a replacement endpoint.",
          recipients: [delivery.contactEmail],
        });
      }
      return;
    }
    // The persisted attempt establishes the next eligible instant. Every
    // dispatch door checks it inside the delivery claim before sending.
    await repository.markOutcome(delivery.id, "queued", null, timestamp);
  }

  async function maySend(delivery: DispatchableDelivery, destination: string) {
    try {
      if (await options.subscriberTransportAuthority?.(delivery, destination)) return true;
      const at = nowIso();
      await repository.markOutcome(delivery.id, "suppressed", at, at);
      return false;
    } catch {
      // Evidence outages leave the row queued. They cannot trigger delivery
      // failure mail to a subscriber, account contact or operator.
      throw new TransportAuthorityUnavailable("Subscriber dispatch authority is unavailable.");
    }
  }

  async function sendEmail(delivery: DispatchableDelivery, origin: string) {
    // MAIL_RECIPIENTS=subscribers: subscriber mail goes to the relay's subscriber door, which mails only confirmed
    // addresses and adds its own unsubscribe link (header with one-click, and footer).
    const relay = options.relaySubscribers;
    const mail = relay?.sender ?? options.mail;
    if (!mail?.configured) throw new Error("mail.sender.v1 is unavailable.");
    let envelope: FrozenMailPayload;
    if (delivery.mailPayloadJson) {
      envelope = parseFrozenMailPayload(delivery.mailPayloadJson);
    } else {
      const fromAddress = await configuredFromAddress();
      const links = relay ? null : await stableTokens(delivery.subscriberId);
      if (!relay && !links) {
        await repository.markOutcome(delivery.id, "suppressed", nowIso(), nowIso());
        return;
      }
      const manageUrl = links ? new URL(`/manage/${encodeURIComponent(links.manage)}`, origin).toString() : null;
      const unsubscribeUrl = links ? new URL(`/unsubscribe/${encodeURIComponent(links.unsubscribe)}`, origin).toString() : null;
      const rendered = delivery.componentEventId
        ? { email: { subject: `${delivery.componentName}: ${delivery.newComponentState}`, plainText: `${delivery.componentName}: ${delivery.previousComponentState} → ${delivery.newComponentState}\n\nChanged: ${displayNotificationTime(delivery.componentChangedAt!, delivery.timezone)}\nClaimant: ${delivery.componentClaimantKind}` } }
        : delivery.incidentReportId && delivery.incidentReference && delivery.incidentTitle
        ? { email: { subject: `[${delivery.incidentReference}] Post-incident report`, plainText: [`${delivery.incidentReference}: ${delivery.incidentTitle}`, ...(delivery.incidentImpact === null ? [] : [`Incident impact: ${impactLabel(delivery.incidentImpact)}`]), ...[["Summary", delivery.reportSummary], ["Timeline", delivery.reportTimeline], ["Cause", delivery.reportCause], ["Remediation", delivery.reportRemediation]].flatMap(([label, value]) => value?.trim() ? [`${label}: ${value}`] : [])].join("\n\n") } }
        : delivery.incidentUpdateId !== null && delivery.incidentReference !== null && delivery.incidentTitle !== null && delivery.lifecycle !== null && delivery.affectedAudience !== null && delivery.customerImpact !== null
          ? renderNotificationUpdate({ incidentImpact: delivery.incidentImpact, incidentReference: delivery.incidentReference, incidentTitle: delivery.incidentTitle, lifecycle: delivery.lifecycle, affectedAudience: delivery.affectedAudience, customerImpact: delivery.customerImpact, whatStillWorks: delivery.whatStillWorks ?? "", details: delivery.details ?? "", nextUpdateAt: delivery.nextUpdateAt, componentChanges: parsePublishedComponentChanges(delivery.componentChangesJson), nextUpdateDisplay: delivery.nextUpdateAt ? displayNotificationTime(delivery.nextUpdateAt, delivery.timezone) : null })
          : renderMaintenanceNotice(delivery);
      if (!rendered) throw permanentDeliveryError("This notification event has no supported rendered content.");
      const host = new URL(origin).host;
      const pageName = options.pageName ? await options.pageName() : lampConfig.pageName;
      const statusUrl = new URL("/", origin).href;
      const brand = options.emailBranding ? await options.emailBranding() : { branding: defaultEmailBranding, hasLogo: false };
      const branded = brandEmail(rendered.email, { ...brand, pageName, fromAddress, origin, ...(manageUrl && unsubscribeUrl ? { subscriptionLinks: { manageUrl, unsubscribeUrl } } : {}) });
      const candidate: FrozenMailPayload = {
        // The relay names the sender (the company) and sets no Reply-To.
        frozenAt: nowIso(), from: relay ? fromAddress : branded.from, ...(branded.replyTo && !relay ? { replyTo: branded.replyTo } : {}), to: delivery.destination, subject: branded.subject,
        text: `${branded.plainText}\n\n${manageUrl && unsubscribeUrl ? `Manage this subscription: ${manageUrl}\nUnsubscribe: ${unsubscribeUrl}\n` : ""}Return to status: ${statusUrl}`,
        html: branded.html,
        headers: {
          ...(manageUrl && unsubscribeUrl ? { "List-Unsubscribe": `<mailto:${fromAddress}?subject=unsubscribe>, <${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click", "List-Help": manageUrl } : {}),
          "List-Id": `<${host}>`, "List-Archive": `${origin}/history`, "Auto-Submitted": "auto-generated",
          "Message-ID": delivery.incidentId && delivery.isFirstIncidentUpdate ? `<lamp-${delivery.incidentId}@${host}>` : `<lamp-notification-${delivery.id}@${host}>`,
          ...(delivery.incidentId && !delivery.isFirstIncidentUpdate ? { "In-Reply-To": `<lamp-${delivery.incidentId}@${host}>`, References: `<lamp-${delivery.incidentId}@${host}>` } : {}),
        },
        idempotencyKey: `notification/${delivery.id}`,
      };
      envelope = parseFrozenMailPayload(await repository.freezeMailPayload(delivery.id, JSON.stringify(candidate)));
    }
    if (Date.now() - new Date(envelope.frozenAt).getTime() >= RESEND_IDEMPOTENCY_WINDOW_MS) throw permanentDeliveryError("The mail provider idempotency window expired before delivery could be confirmed.");
    const { frozenAt: _frozenAt, ...messageInput } = envelope;
    if (!await maySend(delivery, envelope.to)) return;
    let message;
    try { message = await mail.send(messageInput); }
    catch (error) {
      // The relay refuses anyone not confirmed with it. Only its "unsubscribed" ends the subscription here: an address
      // the relay has not confirmed (yet, or never, as with subscribers kept from another mode) keeps its row and gets nothing.
      const state = relay ? await relay.status(delivery.destination) : "confirmed";
      if (state === "confirmed") {
        // Only the sender's classification can settle a publication attempt.
        // Local envelope and rendering errors also carry a retry policy.
        if (error instanceof Error && "retryable" in error && typeof error.retryable === "boolean") {
          throw new ClassifiedMailFailure(error);
        }
        throw error;
      }
      const timestamp = nowIso();
      await repository.markOutcome(delivery.id, "suppressed", timestamp, timestamp);
      if (state === "unsubscribed") await deactivateSubscriber(delivery, "unsubscribed", timestamp);
      return;
    }
    if (message.disposition === 'suppressed') {
      const timestamp = nowIso();
      await repository.markOutcome(delivery.id, 'suppressed', timestamp, timestamp);
      return;
    }
    if (!message.providerMessageId) throw permanentDeliveryError("The mail sender returned no provider receipt.");
    const timestamp = nowIso();
    const pending = await repository.recordAcceptedEmailAttempt({ id: createUlid(), deliveryId: delivery.id, attemptedAt: timestamp, providerMessageId: message.providerMessageId, createdAt: timestamp });
    // Provider acceptance is deliberately not claimed as recipient delivery.
    // A callback may already be in the durable event ledger before this
    // provider ID mapping exists, so apply it only after recording the attempt.
    await applyPendingProviderEvents(message.providerMessageId, pending);
  }

  async function sendWebhook(delivery: DispatchableDelivery, origin: string) {
    const secrets = (Array.isArray(options.webhookSigningSecret) ? options.webhookSigningSecret : [options.webhookSigningSecret]).filter((value): value is string => Boolean(value));
    if (!secrets.length) throw new Error("WEBHOOK_SIGNING_SECRET is required for webhook subscriptions.");
    if (!isSafeWebhookDestination(delivery.destination)) throw new Error("Webhook delivery destination is not a public HTTPS URL.");
    const statuspage=delivery.webhookFormat==="statuspage";
    const slack = !statuspage && new URL(delivery.destination).hostname === "hooks.slack.com";
    const destination = slack ? await resolveSlackWebhook(async () => delivery.destination, delivery.subscriberId) : delivery.destination;
    const incidentEvent = !statuspage && !slack && delivery.incidentId && delivery.incidentUpdateId ? await repository.getIncidentWebhookPayload(delivery.incidentId, delivery.incidentUpdateId, delivery.notificationEventId) : null;
    const event = delivery.componentEventId
      ? { event: "component.changed", deliveryId: delivery.id, component: { id: delivery.componentId, name: delivery.componentName, previousState: delivery.previousComponentState, state: delivery.newComponentState, changedAt: delivery.componentChangedAt, claimantKind: delivery.componentClaimantKind } }
      : incidentEvent
      ? { event: "incident.update.published", deliveryId: delivery.id, ...incidentEvent, incident: { ...incidentEvent.incident, impact: delivery.incidentImpact } }
      : { event: delivery.maintenanceId ? "maintenance.notice.published" : "incident.report.published", deliveryId: delivery.id, incident: delivery.incidentReference ? { reference: delivery.incidentReference, title: delivery.incidentTitle, impact: delivery.incidentImpact } : null, maintenance: delivery.maintenanceId ? { id: delivery.maintenanceId, reference: delivery.maintenanceReference, title: delivery.maintenanceTitle, state: delivery.maintenanceState, notice: delivery.maintenanceNoticeKind } : null };
    let payload:unknown;
    if(statuspage) {
      const links=await stableTokens(delivery.subscriberId);
      if(!links){await repository.markOutcome(delivery.id,"suppressed",nowIso(),nowIso());return;}
      const source=await repository.statuspage.load(origin);
      if(!source)throw permanentDeliveryError("Page settings are required for Statuspage-format notifications.");
      payload=statuspageWebhookBody(source,delivery,origin,links.unsubscribe,pageRollup);
    } else payload=slack ? renderSubscriberSlackMessage(delivery,origin) : event;
    const body = JSON.stringify(payload);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = (await Promise.all(secrets.map(async (secret) => `v1=${await hmacSha256(secret, `${delivery.id}.${timestamp}.${body}`)}`))).join(" ");
    if (!await maySend(delivery, delivery.destination)) return;
    const recordDelivered = async () => {
      const now = nowIso();
      const attempt = (await repository.getAttemptCount(delivery.id)) + 1;
      await repository.recordAttempt({ id: createUlid(), deliveryId: delivery.id, attemptNumber: attempt, attemptedAt: now, providerMessageId: null, error: null, createdAt: now });
      await repository.markOutcome(delivery.id, "delivered", now, now);
    };
    const headers = { "Content-Type": "application/json", "webhook-id": delivery.id, "webhook-timestamp": timestamp, "webhook-signature": signature };
    if (slack) return postToSlack(delivery.id, destination, { headers, body }, recordDelivered);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
      const response = await fetch(destination, { method: "POST", redirect: "manual", signal: controller.signal, headers, body });
      if (response.status < 200 || response.status >= 300) throw new Error(`Webhook destination returned ${response.status}.`);
      await recordDelivered();
    } finally { clearTimeout(timeout); }
  }

  /** The claim is saved before the post leaves. Only an answer in which Slack refuses it opens the claim again. */
  async function postToSlack(deliveryId: string, url: string, message: { headers: Record<string, string>; body: string }, recordDelivered: () => Promise<void>) {
    const receipt = `slack-${deliveryId}`;
    if (!await options.sends.claim(receipt, deliveryId, nowIso())) {
      if ((await options.sends.get(receipt))?.state !== "accepted") throw unconfirmedSlackPost(receipt);
      return recordDelivered();
    }
    let outcome: ReturnType<typeof classifySlackIncomingWebhook> | null = null;
    try {
      const response = await fetch(url, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000), ...message });
      outcome = classifySlackIncomingWebhook({ status: response.status, headers: { "retry-after": response.headers.get("retry-after") ?? "" }, body: await response.text() });
    } catch { /* No answer: the post may be in the channel. */ }
    if (!outcome || outcome.kind === "uncertain") {
      await options.sends.finish(receipt, "uncertain");
      throw unconfirmedSlackPost(receipt);
    }
    if (outcome.kind !== "accepted") {
      await options.sends.releaseRejected(receipt);
      throw new Error(`Slack webhook did not accept the message (${outcome.code}).`);
    }
    await options.sends.finish(receipt, "accepted");
    await recordDelivered();
  }

  async function dispatchOperatorAlert(job: { id: string; aggregateId: string; payloadJson: string }) {
    if (!options.mail?.configured) throw new Error(MAIL_SENDER_UNAVAILABLE);
    type Envelope = { from?: unknown; recipients?: unknown; title?: unknown; text?: unknown; [HELD_RELEASED_AT]?: unknown };
    let payload: Envelope;
    try { payload = JSON.parse(job.payloadJson) as Envelope; } catch { throw permanentDeliveryError("Stored operator alert envelope is invalid."); }
    if (typeof payload.from !== "string" || !Array.isArray(payload.recipients) || !payload.recipients.every((recipient) => typeof recipient === "string") || typeof payload.title !== "string" || typeof payload.text !== "string") throw permanentDeliveryError("Stored operator alert envelope is invalid.");
    // Alerts held while no sender was bound froze no From; the bound sender names it now.
    // A distinct error keeps such a row from being released again as "no sender".
    const from = payload.from || await configuredFromAddress().catch(() => { throw new Error("Lamp has no From address for operator alert email."); });
    // A held alert goes only to recipients who are still operators; the subscriber's own notice keeps its contact.
    let recipients: string[] = payload.recipients;
    if (payload[HELD_RELEASED_AT] !== undefined && !job.aggregateId.startsWith(SUBSCRIBER_NOTICE_PREFIX)) {
      const active = new Set((await repository.listActiveOperatorEmails()).map(email => email.toLowerCase()));
      recipients = recipients.filter(recipient => active.has(recipient.toLowerCase()));
    }
    // One address that fails never keeps the alert from the others. What a later run can still send decides the result.
    const failures: unknown[] = [];
    for (const recipient of recipients) {
      try {
        await options.mail.send({
          from, to: recipient, subject: payload.title, text: payload.text,
          headers: { "Auto-Submitted": "auto-generated" }, idempotencyKey: `operator-alert/${job.id}/${recipient}`,
        });
      } catch (error) { failures.push(error); }
    }
    if (failures.length) throw failures.find(error => (error as { retryable?: boolean } | null)?.retryable !== false) ?? failures[0];
  }

  async function applyProviderEvent(delivery: { id: string; subscriberId: string; channel: "email" | "webhook" }, event: { eventType: "delivered" | "bounced" | "complained"; hardBounce: boolean }, now: string) {
    // Provider events are monotone: a late accepted/delivered callback cannot
    // replace a bounce or complaint already recorded for the same delivery.
    await repository.markProviderOutcome(delivery.id, event.eventType, now);
    if (event.eventType === "complained") {
      // This may resume after an isolate died between the outcome write and
      // deactivation. Repository deactivation preserves an earlier terminal
      // reason, so an older event cannot rewrite the subscriber history.
      await deactivateSubscriber(delivery, "spam complaint", now);
      return;
    }
    if (event.eventType === "bounced") {
      if (event.hardBounce) {
        await deactivateSubscriber(delivery, "hard bounce", now);
        return;
      }
      // The callback may resume after the outcome commit but before this
      // deactivation. Rechecking on every replay makes that interruption
      // recoverable while deactivation itself remains idempotent.
      if ((await repository.countConsecutiveOutcomes(delivery.subscriberId, delivery.channel, ["bounced"], 5)) >= 5) {
        await deactivateSubscriber(delivery, "five consecutive soft bounces", now);
      }
    }
  }

  async function applyPendingProviderEvents(providerMessageId: string, committedPending?: PendingProviderEvent[]) {
    const pending = committedPending ?? await repository.listPendingProviderEvents(providerMessageId);
    if (!pending.length) return false;
    const delivery = await repository.findDeliveryByProviderMessageId(providerMessageId);
    if (!delivery) return false;
    let applied = false;
    const now = nowIso();
    const reclaimBefore = new Date(Date.now() - PROVIDER_CALLBACK_CLAIM_MS).toISOString();
    for (const event of pending) {
      if (!(await repository.claimProviderEvent(event.id, now, reclaimBefore))) continue;
      await applyProviderEvent(delivery, event, now);
      await repository.completeProviderEvent(event.id, delivery.id, nowIso());
      applied = true;
    }
    return applied;
  }

  return {
    async list(filter) {
      return repository.listDeliveries({ limit: filter?.limit ?? 100, offset: filter?.offset ?? 0, channel: filter?.channel, outcome: filter?.outcome, incidentUpdateId: filter?.incidentUpdateId });
    },
    async export(filter) {
      return repository.listDeliveries({ channel: filter?.channel, outcome: filter?.outcome, incidentUpdateId: filter?.incidentUpdateId });
    },
    mailBound: Boolean(options.mail?.configured),
    async listSubscriptionMail(limit = 20) {
      return repository.listSubscriptionMail(limit);
    },
    async dispatchDue(origin, limit = 100) {
      if (options.effectsPaused) return;
      // Operator alerts wait, unclaimed and unfailed, until a sender is bound; then those held while mail
      // was off are settled once: a digest per operator for the old ones, the young ones due again.
      const mailBound = Boolean(options.mail?.configured);
      if (mailBound) {
        if (!options.appOrigin) throw new Error("Lamp needs its app origin to link held operator alerts to Overview.");
        await settleHeldOperatorAlerts(repository.heldAlerts, { activeOperatorEmails: await repository.listActiveOperatorEmails(), appOrigin: options.appOrigin, now: new Date() });
      }
      for (const job of await repository.listOutbox(limit, nowIso(), { operatorAlerts: mailBound })) {
        if (!await repository.claimOutbox(job.id, nowIso(), new Date(Date.now() - DELIVERY_CLAIM_MS).toISOString())) continue;
        try {
          if (job.kind === "operator-alert") {
            await dispatchOperatorAlert(job);
            await repository.completeOutbox(job.id, nowIso());
            continue;
          }
          const payload = JSON.parse(job.payloadJson) as { eventId?: string };
          if (!payload.eventId) throw new Error("Outbox job has no notification event ID.");
          await this.dispatchEvent(payload.eventId, origin);
        } catch (error) {
          // Recipient attempts own delivery retries. dispatchEvent has already
          // rescheduled their earliest deadline, including inline and Queue work.
          if (job.kind === "delivery-dispatch" && error && typeof error === "object" && "retryAt" in error) continue;
          const attempts = job.attempts + 1;
          const failoverAt=pendingMailFailover(error),plannedAt=Date.parse(retryAt(attempts));
          await repository.retryOutbox(job.id, { attempts, availableAt: new Date(failoverAt===null?plannedAt:Math.min(plannedAt,failoverAt)).toISOString(), error: error instanceof Error ? error.message : "Notification dispatch failed.", now: nowIso(), failed: attempts > RETRY_DELAYS_MS.length && failoverAt===null });
        }
      }
      await repository.setAsideUnmatchedProviderEvents(new Date(Date.now() - UNMATCHED_PROVIDER_CALLBACK_MS).toISOString(), nowIso());
      for (const providerMessageId of await repository.listPendingProviderMessageIds(limit)) {
        await applyPendingProviderEvents(providerMessageId);
      }
    },
    async dispatchEvent(eventId, origin, source) {
      if (options.effectsPaused || await repository.subscribersSilent()) return null;
      let firstFailure: unknown = null;
      for (const deliveryId of await repository.listQueuedDeliveryIdsForEvent(eventId)) {
        try { await this.dispatchDelivery(deliveryId, origin, source); }
        catch (error) { firstFailure ??= error; }
      }
      const retryAt = await repository.rescheduleOutboxForEvent(eventId, nowIso());
      if (firstFailure) {
        if (firstFailure instanceof Error) Object.assign(firstFailure, { retryAt });
        throw firstFailure;
      }
      return retryAt;
    },
    async dispatchDelivery(deliveryId, origin, source) {
      if (options.effectsPaused) return;
      const claimAt = nowIso();
      const reclaimBefore = new Date(Date.now() - DELIVERY_CLAIM_MS).toISOString();
      const { claimed, delivery } = await repository.claimAndGetDelivery(deliveryId, claimAt, reclaimBefore);
      if (!claimed) return;
      // A withdrawn statement that is still waiting must not arrive after its correction.
      if (!delivery || delivery.subscriberState !== "active" || delivery.correctionSupersedes) {
        if (delivery) await repository.markOutcome(delivery.id, "suppressed", nowIso(), nowIso());
        await repository.releaseDeliveryClaim(deliveryId);
        return;
      }
      try {
        if (!await maySend(delivery, delivery.destination)) return;
        if (delivery.channel === "email") await sendEmail(delivery, origin); else await sendWebhook(delivery, origin);
      } catch (error) {
        if (error instanceof TransportAuthorityUnavailable) throw error;
        const failure = error instanceof ClassifiedMailFailure ? error.failure : error;
        await recordFailure(delivery, failure);
        if (source !== "publication" || !(error instanceof ClassifiedMailFailure)) throw failure;
      } finally { await repository.releaseDeliveryClaim(deliveryId); }
    },
    async handleProviderEvent(input) {
      const now = nowIso();
      if (!input.providerMessageId) return;
      // The shared provider account may deliver another application's events.
      // Our durable claim predates the send, including early signed receipts.
      if ((input.id.startsWith("sendgrid/") || input.id.startsWith("mailgun/") || input.id.startsWith("ses/") || input.id.startsWith("postmark/")) && !await repository.hasMailSendClaim(input.providerMessageId)) return;
      await repository.isProviderWebhookNew({ providerEventId: input.id, providerMessageId: input.providerMessageId, eventType: input.type, hardBounce: Boolean(input.hardBounce), now });
      // Even a duplicate callback can resume a record whose previous Worker
      // invocation crashed while it held the durable callback lease.
      await applyPendingProviderEvents(input.providerMessageId);
    },
    queueOperatorAlert,
  };
}
