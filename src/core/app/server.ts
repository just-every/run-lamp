import { registerStatusPageSettingsRoutes } from "../features/page-settings/status-page.routes";
import { registerDependencyRoutes } from "../features/dependencies/routes";
import { registerAlertRuleRoutes } from "../features/intake/rule-routes";
import { registerPrelaunchGate, registerPrelaunchRoutes } from "../features/prelaunch";
import { readPrelaunch } from "../features/prelaunch/store";
import { subscribersSilent } from "../features/subscriber-silence/repository";
import { registerSubscriberSilenceGate, registerSubscriberSilenceRoutes } from "../features/subscriber-silence/routes";
import { registerIncidentFollowSettingsRoutes } from "../features/subscribers/incident-follow-settings.routes";
import { registerTrafficAlertRoutes } from "../features/traffic-alerts/routes";
import { registerSmsRoutes } from "../features/sms/routes";
import { createManagementApiService } from "../features/management-api/service";
import { registerManagementApiRoutes } from "../features/management-api/routes";
import { registerMetricsRoutes } from "../features/metrics/routes";
import { createSlackSubscriptionsService, registerSlackSubscriptionRoutes } from "../features/subscribers/slack-subscriptions";
import { registerTeamsSubscriptionRoutes } from "../features/subscribers/teams-routes";
import { registerChatDeskRoutes } from "../features/chat-desk";
import { registerAvailabilityReportRoutes } from "../features/availability-reports";
import { createSubscriberReportingRepository, createSubscriberReportingService, registerSubscriberReportingRoutes } from "../features/subscriber-reporting";
import { registerCommunicationPerformanceRoutes } from "../features/communication-performance";
import { registerAuditLogRoutes } from "../features/audit-log/routes";
import { createAuditLogRepository } from "../features/audit-log/repository";
import { registerIncidentImpactRoutes } from "../features/incident-impact";
import { registerSetupRoutes } from "../features/setup/routes";
import { authResponse } from "../platform/auth/http";
import { Hono } from "hono";
import { publicPageOrigin } from "./public-origin";

import type { AppBindings, AppEnv } from "./types";
import { isLocalMailExecution, type MailExecution } from "./mail";
import { createAppServices } from "./services";
import { createSnapshotBlobStore } from "../platform/blobs/r2";
import { createPublicWriteRateLimiter } from "../platform/security/rate-limiter";
import { registerComponentRoutes } from "../features/components";
import { registerCatalogueRoutes } from "../features/components/catalogue-routes";
import { registerMailSettings } from "../features/deliveries/mail-settings";
import { registerDeliveryRoutes } from "../features/deliveries";
import { healthServiceFor } from "../features/health/endpoint";
import { registerHealthRoutes } from "../features/health/routes";
import { registerIncidentRoutes } from "../features/incidents";
import { registerIntakeRoutes } from "../features/intake";
import { registerMaintenanceRoutes } from "../features/maintenance";
import { registerOverviewRoutes } from "../features/overview";
import { registerPageSettingsRoutes } from "../features/page-settings";
import { registerWebsiteRoutes } from "../features/website";
import { registerOperatorRoutes, requireOperator, type OperatorReadSession } from "../features/operators/routes";
import { registerSubscriberRoutes } from "../features/subscribers";
import { createPublicSubscribeCheck } from "../features/subscribers/public-subscribe-check";
import { registerPublicSnapshotRoutes } from "../features/public-snapshot";
import { registerReportRoutes } from "../features/reports";
import { registerAiRoutes } from "../features/ai";
import { registerBriefRoutes } from "../features/brief";
import { registerStatuspageImportRoutes } from "../features/statuspage-import";
import { registerDryRunRoutes } from "../features/dry-run/routes";
import { registerImportDoor } from '../features/statuspage-import/door';
import { refuseClosedAgentImports } from '../features/statuspage-import/import-switch';
import { registerOwnerClaimStatus } from '../features/owner-claim/status';
import { registerRerCutoverStatus } from '../features/statuspage-import/rer-cutover-status';
import { registerRerSourceCapture } from '../features/statuspage-import/rer-source-capture';
import { registerSocialRoutes } from "../features/social/routes";
import { registerChannelRoutes } from "../features/channels";
import { registerPageExportRoutes } from "../features/page-export";
import { registerSignInRoutes } from "../features/sign-in-providers/routes";

export type { AppBindings } from "./types";

export type AppRuntimeOptions = { queuePublication?: boolean };

export function createApp(bindings: AppBindings, execution?: MailExecution, options: AppRuntimeOptions = {}) {
  const authorizedReads = new WeakMap<Request, OperatorReadSession>();
  const snapshotBlobs = createSnapshotBlobStore(bindings);
  const services = createAppServices(bindings, snapshotBlobs, execution, options.queuePublication);
  const healthService = healthServiceFor(bindings);
  let router: Hono<AppEnv> | undefined;
  const app = () => router ??= createAppRouter(bindings, snapshotBlobs, services, healthService, authorizedReads);

  async function readOperator(path: string, source: Request, authority: OperatorReadSession) {
    const request = new Request(new URL(path, source.url), { headers: source.headers });
    authorizedReads.set(request, authority);
    try { return await app().fetch(request, bindings); }
    finally { authorizedReads.delete(request); }
  }
  return { get app() { return app(); }, services, readOperator, health: healthService };
}

function createAppRouter(
  bindings: AppBindings,
  snapshotBlobs: ReturnType<typeof createSnapshotBlobStore>,
  services: ReturnType<typeof createAppServices>,
  healthService: ReturnType<typeof healthServiceFor>,
  authorizedReads: WeakMap<Request, OperatorReadSession>,
) {
  const app = new Hono<AppEnv>();
  const publicWriteLimiter = createPublicWriteRateLimiter(bindings.DB);
  // Before every route that subscribes someone or sends a message.
  registerPrelaunchGate(app, snapshotBlobs, bindings.DB);
  registerSubscriberSilenceGate(app, bindings.DB);
  // Subscriber link pages must open whatever the settings do; an unreadable one only hides their Subscribe link.
  const linkPagesPrelaunch = async () => await readPrelaunch(snapshotBlobs).catch(() => true) || await subscribersSilent(bindings.DB);
  registerSlackSubscriptionRoutes(app,createSlackSubscriptionsService(bindings.DB,{
    clientId:bindings.SLACK_CLIENT_ID,clientSecret:bindings.SLACK_CLIENT_SECRET,signingSecret:bindings.SLACK_SIGNING_SECRET,
    webhookSecret:bindings.WEBHOOK_SIGNING_SECRET,tokenSecret:bindings.SUBSCRIBER_TOKEN_SECRET,pageBrand:()=>services.subscribers.getPageBrand(),limitsChanged:()=>services.subscribers.checkLimits(),
  }),publicWriteLimiter);
  // Local development says its mail is suppressed; a demo completes sends as
  // mocked success, so its pages read as a configured installation's.
  const localMail = isLocalMailExecution(bindings) && bindings.RER_DEMO !== '1';

  for (const path of ["/auth/*", "/signin", "/.well-known/rer-*"]) app.all(path, context => authResponse(context.req.raw, bindings, services));
  registerHealthRoutes(app, healthService, bindings);
  registerSetupRoutes(app, services);
  app.use("/api/app/*", requireOperator(services.auth, request => authorizedReads.get(request)), refuseClosedAgentImports(bindings));
  registerSubscriberSilenceRoutes(app, services.subscriberSilence);
  registerManagementApiRoutes(app, createManagementApiService(bindings.DB, services.auth), services.metrics, publicWriteLimiter, services.components, {incidents:{
    request:async(input,origin,operatorId,authority)=>{const result=await services.subscribers.requestIncidentSubscription(input,publicPageOrigin(origin,bindings.LAMP_PAGE_HOST),authority,operatorId);return {subscriberId:result.subscriberId,created:result.created};},
    list:(id,limit=100,offset=0)=>services.subscribers.listIncident(id,limit,offset),
    remove:(incidentId,subscriberId,operatorId,authority)=>{if(!authority)throw new Error("Management authority is required.");return services.subscribers.removeIncidentSubscription(incidentId,subscriberId,operatorId,authority);},
  },create:(input,operatorId,origin,token)=>services.subscribers.intake.add(input,operatorId,origin,token)});
  registerPublicSnapshotRoutes(app, services.publicSnapshots);
  // Register the reserved mail-events endpoint before /api/intake/:sourceId.
  registerDeliveryRoutes(app, services.deliveries, { resendWebhookSecret: bindings.RESEND_WEBHOOK_SECRET, relaySecret: bindings.RER_MAIL_RELAY_SECRET, sendGridWebhookPublicKey: bindings.SENDGRID_WEBHOOK_PUBLIC_KEY, mailgunSigningKey: bindings.MAILGUN_WEBHOOK_SIGNING_KEY, sesEventTopicArn: bindings.SES_EVENT_TOPIC_ARN, postmarkWebhookSecret: bindings.POSTMARK_WEBHOOK_SECRET, secondaryMailProvider: bindings.MAIL_SECONDARY_PROVIDER, mailProvider: bindings.MAIL_PROVIDER, localMail, smsConfigured: services.sms.configured });
  registerMailSettings(app,bindings,services.mailConfiguration);
  registerTrafficAlertRoutes(app, services.trafficStorage);
  registerMetricsRoutes(app, services.metrics);

  registerDependencyRoutes(app, services.dependencies);
  registerAlertRuleRoutes(app, services.alertRules);
  registerIntakeRoutes(app, services.intake, { publicPageHost: bindings.LAMP_PAGE_HOST, onUptimeTiming: services.metrics.acceptUptime, rateLimiter: publicWriteLimiter });
  registerOperatorRoutes(app, services.auth, bindings.LAMP_PAGE_HOST, { localMail, onErased: services.publicSnapshots.rebuild });
  registerOverviewRoutes(app, services.overview, services.maintenance, services.mailConfiguration.primaryProvider === null);
  registerAuditLogRoutes(app, createAuditLogRepository(bindings.DB));
  registerSubscriberReportingRoutes(app, createSubscriberReportingService(createSubscriberReportingRepository(bindings.DB)));
  registerCommunicationPerformanceRoutes(app, services.communicationPerformance);
  registerAvailabilityReportRoutes(app, services.availabilityReports);
  registerCatalogueRoutes(app, services.componentCatalogue);
  registerComponentRoutes(app, services.components);
  registerIncidentRoutes(app, services.incidents, { hasChatChannels: async () => (await services.channels.list()).length > 0, wordingChecks: async () => { const settings = await services.pageSettings.get(); if (!settings) throw new Error("Page settings are not configured."); return { blockedTerms: settings.wordingBlockedTerms, friendlyLength: settings.wordingFriendlyLength }; } });
  registerIncidentImpactRoutes(app, services.incidentImpact);
  registerReportRoutes(app, services.reports, path => path === "public" ? services.publicSnapshots : services.scopedSnapshots.forPage(path));
  registerBriefRoutes(app, services.briefs);
  registerAiRoutes(app, services.ai, publicWriteLimiter);
  registerMaintenanceRoutes(app, services.maintenance);
  registerSubscriberRoutes(app, services.subscribers, { rateLimiter: publicWriteLimiter, check: createPublicSubscribeCheck(bindings, publicWriteLimiter), prelaunch: linkPagesPrelaunch, localMail, smsConfigured: services.sms.configured, relaySubscribers: services.mailConfiguration.subscribers });
  registerIncidentFollowSettingsRoutes(app,bindings.DB,services.publicSnapshots.rebuild);
  registerPrelaunchRoutes(app,snapshotBlobs,bindings.DB,()=>services.publicSnapshots.rebuild(true));
  registerSmsRoutes(app,services.sms,()=>services.subscribers.getPageBrand(),bindings.TWILIO_AUTH_TOKEN,publicWriteLimiter);
  registerTeamsSubscriptionRoutes(app, services.teamsSubscriptions, services.subscribers, publicWriteLimiter, linkPagesPrelaunch);
  registerStatusPageSettingsRoutes(app, services.pageSettings, services.statusPages, snapshotBlobs, path => services.scopedSnapshots.forPage(path).rebuild());
  registerPageSettingsRoutes(app, services.pageSettings, (key) => services.publicSnapshots.readArtifact(key));
  registerWebsiteRoutes(app, services.website);
  registerPageExportRoutes(app, services.pageExport);
  registerStatuspageImportRoutes(app, services.statuspageImport, services.publicSnapshots);
  registerDryRunRoutes(app, services.dryRuns);
  registerImportDoor(app, bindings, services.statuspageImport, () => services.publicSnapshots.rebuild(), services.auth);
  registerRerCutoverStatus(app, bindings);
  registerOwnerClaimStatus(app, bindings);
  registerRerSourceCapture(app, bindings);
  registerChannelRoutes(app, services.channels);
  registerSocialRoutes(app, services.social);
  registerSignInRoutes(app, services.signIn);
  registerChatDeskRoutes(app, services.chatDesk, services.components);

  return app;
}
