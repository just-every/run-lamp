import type { DeliveryChannel } from "../shared/domain";
import { incidentCatchupStatements, notificationPublicationStatements } from "../features/deliveries";
import type { createChatEventRepository } from "../features/channels/subscriber-events.repository";
import type { createChannelRepository } from "../features/channels/repository";
import type { IncidentPublicationStatements } from "../features/incidents/service";
import type { createResponderRepository } from "../features/intake/responder-repository";
import type { MaintenanceNotificationStatements } from "../features/maintenance/service";
import type { ReportsNotificationStatements } from "../features/reports/service";
import type { createSmsRepository } from "../features/sms/repository";
import type { createSocialRepository } from "../features/social/repository";

export interface NoticeSources {
  responders: Pick<ReturnType<typeof createResponderRepository>, "publicationStatements">;
  social: Pick<ReturnType<typeof createSocialRepository>, "publicationStatements" | "maintenanceStatements">;
  sms: Pick<ReturnType<typeof createSmsRepository>, "publicationStatements">;
  channels: Pick<ReturnType<typeof createChannelRepository>, "postStatements"> & Pick<ReturnType<typeof createChatEventRepository>, "maintenanceStatements">;
}

/** Who each public notice is captured for. The running app and a dry run
 * compose their services with this same selection. */
export function noticeStatements(db: D1Database, { responders, social, sms, channels }: NoticeSources, allowedIncidentChannels: ReadonlySet<DeliveryChannel>):
IncidentPublicationStatements & Pick<MaintenanceNotificationStatements, "forMaintenanceNotice" | "textMaintenanceNotice"> & ReportsNotificationStatements {
  return {
    forIncidentReport: async (input) => [
      ...notificationPublicationStatements(db, { eventId: input.eventId, eventType: "incident-report", incidentReportId: input.eventId, componentIds: input.componentIds, channels: input.channels.filter((channel): channel is "email" | "webhook" => channel !== "sms"), followChannels: [...allowedIncidentChannels], queuedAt: input.queuedAt }),
      ...sms.publicationStatements({ eventId: input.eventId, kind: "incident-report", incidentReportId: input.eventId, componentIds: input.componentIds, queuedAt: input.queuedAt, ordinaryEnabled: input.channels.includes("sms") }),
    ],
    forAttachedComponents: async (input) => incidentCatchupStatements(db, input),
    textIncidentUpdate: input => sms.publicationStatements({ ...input, eventId: input.updateId, kind: "incident-update", incidentUpdateId: input.updateId }),
    forIncidentUpdate: async (input) => [
      ...responders.publicationStatements(input),
      ...(input.channels.includes("social") ? social.publicationStatements(input) : []),
      ...sms.publicationStatements({eventId:input.updateId,kind:"incident-update",incidentUpdateId:input.updateId,componentIds:input.componentIds,queuedAt:input.queuedAt,ordinaryEnabled:input.channels.includes("sms")}),
      ...notificationPublicationStatements(db, { eventId: input.updateId, eventType: "incident-update", incidentUpdateId: input.updateId, componentIds: input.componentIds, channels: input.channels.filter((channel): channel is "email" | "webhook" => (channel === "email" || channel === "webhook") && allowedIncidentChannels.has(channel)), followChannels: [...allowedIncidentChannels], queuedAt: input.queuedAt }),
      ...(input.channels.includes("chat") ? channels.postStatements({ updateId: input.updateId, componentIds: input.componentIds, queuedAt: input.queuedAt }) : []),
    ],
    textMaintenanceNotice: input => sms.publicationStatements({ ...input, kind: "maintenance-notice" }),
    forMaintenanceNotice: async (input) => [
      ...notificationPublicationStatements(db, { eventId: input.eventId, eventType: "maintenance-notice", maintenanceId: input.maintenanceId, componentIds: input.componentIds, channels: ["email", "webhook"], queuedAt: input.queuedAt, recipientScope: input.recipientScope, previousEventIds: input.previousEventIds }),
      ...channels.maintenanceStatements(input),
      ...(input.social ? social.maintenanceStatements(input) : []),
      ...(input.sms ? sms.publicationStatements({...input,kind:"maintenance-notice"}) : []),
    ],
  };
}
