import { subscribeBotcheckFlow } from './helpers/subscribe-botcheck-flow.mjs';
import { internalStandingClaimSilenceFlow } from './helpers/component-notification-flow.mjs';
import { subscriberPublicConsentFlow } from './helpers/subscriber-public-consent-flow.mjs';
import { perUpdateChannelsFlow } from './helpers/per-update-channels-flow.mjs';
import { mailOutageRecoveryFlow } from './helpers/mail-outage-recovery-flow.mjs';
import { alertJourney } from './helpers/operator-alert-recovery.mjs';
import { deliveryRetryFlow } from './helpers/delivery-retry-flow.mjs';
import { incidentSubscriptionApiFlow } from './helpers/incident-subscription-api-flow.mjs';
import { incidentFollowFlow } from './helpers/incident-follow-flow.mjs';
import { test } from 'node:test';
import { createServer } from 'vite';
import { subscriberDirectoryFlow } from './helpers/subscriber-directory-flow.mjs';
import { subscriberAddFlow, subscriberTokenAddFlow } from './helpers/subscriber-add-flow.mjs';
import { subscriberIntakeBrowserFlow } from './helpers/subscriber-intake-browser-flow.mjs';
import { subscriberExpiryFlow } from './helpers/subscriber-expiry-flow.mjs';
import { subscriberTokenAuthorityFlow } from './helpers/subscriber-token-authority-flow.mjs';
import { subscriberOneClickFlow } from './helpers/subscriber-one-click-flow.mjs';
import { subscriberPreferencesFlow } from './helpers/subscriber-preferences-flow.mjs';
import { subscriberComponentsFlow } from './helpers/subscriber-components-flow.mjs';
import { subscriberCsvFlow } from './helpers/subscriber-csv-flow.mjs';
import { smsSubscriberFlow } from './helpers/sms-subscriber-flow.mjs';
import { statuspageWebhookFlow } from './helpers/statuspage-webhook-flow.mjs';
import { mailFailoverFlow } from './helpers/mail-failover-flow.mjs';
import { mailSettingsBrowserFlow } from './helpers/mail-settings-browser-flow.mjs';
import { emailCapacityFlow } from './helpers/email-capacity-flow.mjs';
import { webhookAtMostOnceFlow } from './helpers/webhook-at-most-once-flow.mjs';
import { webhookReceiverDeadlineFlow } from './helpers/webhook-receiver-deadline-flow.mjs';
import { subscriberFailuresFlow } from './helpers/subscriber-failures-flow.mjs';
import { assertDeliveryInventory } from './helpers/delivery-log-flow.mjs';
import { prelaunchFlow } from './helpers/prelaunch-flow.mjs';
import { subscriberSilenceFlow } from './helpers/subscriber-silence-flow.mjs';
import { oneMessagePerAddressFlow } from './helpers/one-message-per-address-flow.mjs';

// Consent, publication, delivery and erasure are exercised through the ordinary
// operator/public HTTP doors and captured provider transports. No repository or
// delivery-service method is used as a substitute for a user action.
test('SUB-019 SUB-001 SUB-002 SUB-003 SUB-004 SUB-005 SUB-006 SUB-007 SUB-008 SUB-009 SUB-010 SUB-011 SUB-012 SUB-013 SUB-016 SUB-017 SUB-018 SUB-020 PAGE-013 HIST-007 TEAM-003 TEAM-004 UPDATE-008 NOTIFY-007 — Subscriber consent, selected publication, channel delivery, export and erasure', { timeout: 600_000 }, async t => {
  await perUpdateChannelsFlow();
  await subscriberExpiryFlow();
  await subscriberTokenAuthorityFlow();
  await subscriberOneClickFlow();
  await subscriberAddFlow();
  await subscriberTokenAddFlow();
  await subscriberDirectoryFlow();
  await subscriberPreferencesFlow();
  await subscriberComponentsFlow();
  await subscriberCsvFlow();
  await subscriberIntakeBrowserFlow(t);
  await statuspageWebhookFlow();
  await internalStandingClaimSilenceFlow();
  await webhookReceiverDeadlineFlow(t);
  await smsSubscriberFlow();
  await webhookAtMostOnceFlow();
});

test('NOTIFY-013 NOTIFY-002 NOTIFY-003 NOTIFY-004 NOTIFY-005 NOTIFY-007 NOTIFY-008 NOTIFY-010 — Owner-selected provider fallback preserves frozen notifications and reconciles delivery receipts', { timeout: 300_000 }, async t => {
  const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true } });
  try {
    for (const secondaryProvider of ['mailgun', 'ses', 'postmark']) await mailFailoverFlow({ t, vite, secondaryProvider });
  } finally { await vite.close(); }
  await mailSettingsBrowserFlow(t);
});


test('Scoped incident subscriptions — native and Statuspage API consent, private reads and revoked writes', {timeout:600_000}, async()=>{
  await incidentFollowFlow();
  await incidentSubscriptionApiFlow();
});

test('SUB-022 — An address on the page and on the incident gets each update once', { timeout: 180_000 }, oneMessagePerAddressFlow);
test('NOTIFY-002 — Every eligible capacity recipient reaches provider acceptance within five minutes', { timeout: 360_000 }, emailCapacityFlow);
test('Failing subscriber destinations deactivate with reasons, alert the webhook contact and suppress queued and future notifications', { timeout: 300_000 }, t => subscriberFailuresFlow(t, assertDeliveryInventory));

test('NOTIFY-001 — An owner sends nothing to subscribers on any channel, keeps their own alerts, and never sends what waited', { timeout: 300_000 }, subscriberSilenceFlow);
test('SUB-024 — A page that has not launched offers no subscription, sends nothing to strangers and stays out of search', { timeout: 300_000 }, prelaunchFlow);

test('SUB-001 — Public subscribe screens mail before sending a confirmation', { timeout: 120_000 }, subscribeBotcheckFlow);

test('SUB-001 — Generic public email consent preserves the daily allowance, pending silence and anonymous submission boundary', { timeout: 120_000 }, subscriberPublicConsentFlow);

test('NOTIFY-003 NOTIFY-006 — Durable exponential retry eligibility, exhaustion and replay silence for subscriber deliveries and operator alerts', { timeout: 120_000 }, async t => {
  await mailOutageRecoveryFlow(t);
  await deliveryRetryFlow(t);
  await alertJourney();
  await alertJourney({ provider: 'resend' });
});
