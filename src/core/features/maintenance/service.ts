import { projectNoticeWindows, type AnnouncedWindow } from "./window-history";
import { renderMaintenanceWording } from "../../shared/update-renderer";
import { maintenanceNoticeDetails } from "../../shared/maintenance-notice";
import { staleTitleWarning } from "../../shared/maintenance-title";
import { brandEmail } from "../../shared/email-branding";
import { renderMaintenanceNoticeEmail } from "../deliveries/service";
import { formatMaintenanceWindow } from "../public-snapshot/format";
import { defaultMaintenanceAutomation, type MaintenanceAutomation } from "./automation.repository";
import { createUlid, nowIso } from "../../shared/ids";
import type { LampEventDispatcher } from "../../api/extensions";
import type { ComponentsService } from "../components";
import { defaultMaintenanceRemindersPolicy, type MaintenanceRemindersPolicy } from "./policies";
import type { MaintenanceNotice, MaintenanceReminderChannel, MaintenanceRepository, StoredMaintenance, StoredMaintenanceComponent } from "./repository";

export type MaintenanceView = StoredMaintenance & MaintenanceAutomation & { pagePaths: string[]; components: StoredMaintenanceComponent[]; notices: MaintenanceNotice[]; announcedWindows?: Record<string, AnnouncedWindow>; importedUpdates: Awaited<ReturnType<MaintenanceRepository["listImportedUpdates"]>>; overrunning: boolean; smsNotifications: boolean;
  /** Text message customers who hear nothing because an agent announced the work. */
  textCustomersLeftOut: number };

export interface MaintenanceNotificationStatements {
  forMaintenanceNotice(input: { eventId: string; maintenanceId: string; componentIds: string[]; kind: MaintenanceNotice["kind"]; queuedAt: string; recipientScope: "eligible" | "previous"; previousEventIds: string[]; social?: boolean; sms: boolean }): Promise<D1PreparedStatement[]>;
  textMaintenanceNotice(input: { eventId: string; maintenanceId: string; componentIds: string[]; queuedAt: string }): D1PreparedStatement[];
  reminderChannelConfigured(channel: MaintenanceReminderChannel): boolean;
}

export interface MaintenanceInput extends Partial<MaintenanceAutomation> { social?: boolean; affectedAudience: string; customerImpact: string; title: string; startsAt: string; endsAt: string; componentIds: string[]; pagePaths?: string[]; }

export interface AgentMaintenanceOptions { expectedRevision: string; recipientLimit: number }
export class MaintenanceRevisionConflict extends Error {}
export class MaintenancePublisherChanged extends Error {}

export function maintenanceRevision(record: Pick<StoredMaintenance, "updatedAt" | "startsAt" | "endsAt" | "state">) {
  return JSON.stringify([record.updatedAt, record.startsAt, record.endsAt, record.state]);
}

type MaintenancePreviewPresentation = Parameters<typeof brandEmail>[1] & { timezone: string };
export interface ScheduledNoticePreview {
  title: string;
  window: ReturnType<typeof formatMaintenanceWindow> & Pick<MaintenanceInput, "startsAt" | "endsAt">;
  fields: ReturnType<typeof maintenanceNoticeDetails>;
  email: { subject: string; html: string } | null;
}

export interface MaintenanceOverrunAlertEvent {
  maintenanceId: string;
  endsAt: string;
}

export type MaintenanceRuntimeEvents = Pick<LampEventDispatcher, "maintenanceScheduled" | "maintenanceStarted" | "maintenanceCompleted">;

export interface MaintenanceService {
  list(options?: { reportOverruns: boolean }): Promise<MaintenanceView[]>;
  get(maintenanceId: string): Promise<MaintenanceView | null>;
  listReminderChannels(): Promise<MaintenanceReminderChannel[]>;
  previewScheduled(input: MaintenanceInput): Promise<ScheduledNoticePreview>;
  getAutomationDefault(): Promise<MaintenanceAutomation>;
  saveAutomationDefault(value: MaintenanceAutomation): Promise<MaintenanceAutomation>;
  create(input: MaintenanceInput, operatorId: string, recipientLimit?: number): Promise<MaintenanceView>;
  start(maintenanceId: string, operatorId: string, options?: AgentMaintenanceOptions): Promise<MaintenanceView | null>;
  reschedule(maintenanceId: string, input: Pick<MaintenanceInput, "startsAt" | "endsAt" | "autoStart" | "autoComplete" | "social"> & Partial<Pick<MaintenanceInput, "title" | "affectedAudience" | "customerImpact">>, operatorId: string, options?: AgentMaintenanceOptions): Promise<MaintenanceView | null>;
  /** Names a time in the title that the window no longer has. Lamp never rewrites the title itself. */
  titleWarning(window: Pick<StoredMaintenance, "title" | "startsAt" | "endsAt">): Promise<string | null>;
  reinstate(maintenanceId: string, input: Pick<MaintenanceInput, "startsAt" | "endsAt"> & Partial<Pick<MaintenanceInput, "title">>, operatorId: string): Promise<MaintenanceView | null>;
  cancel(maintenanceId: string, operatorId: string, reason?: string, options?: AgentMaintenanceOptions): Promise<MaintenanceView | null>;
  complete(maintenanceId: string, operatorId: string, options?: AgentMaintenanceOptions): Promise<MaintenanceView | null>;
  /** Completes work whose end has passed, on every page and in history, and tells nobody. */
  closeSilently(maintenanceId: string, operatorId: string): Promise<MaintenanceView | null>;
  /** A person sends the latest notice to the text message customers an agent left out, and the later ones after it. */
  includeTextCustomers(maintenanceId: string, operatorId: string): Promise<MaintenanceView | null>;
  finishCompletion(maintenanceId: string, operatorId: string, delegated?: boolean): Promise<void>;
  runDue(now?: string): Promise<{ started: string[]; completed: string[]; reminded: string[] }>;
  refreshPublic(): Promise<void>;
}

function maintenanceWording(input: { affectedAudience?: string; customerImpact?: string }) {
  if (typeof input.affectedAudience !== "string" || typeof input.customerImpact !== "string") throw new Error("Who is affected and customer impact are required for maintenance.");
  const affectedAudience = input.affectedAudience.trim(), customerImpact = input.customerImpact.trim();
  if (!affectedAudience || !customerImpact || affectedAudience.length > 250 || customerImpact.length > 250) throw new Error("Who is affected and customer impact must each contain 1 to 250 characters.");
  return { affectedAudience, customerImpact };
}

function titleChange(record: Pick<StoredMaintenance, "title">, input: string | undefined): { title?: string } {
  const title = input?.trim();
  if (title !== undefined && (!title || title.length > 250)) throw new Error("Maintenance title must contain 1 to 250 characters.");
  return title === undefined || title === record.title ? {} : { title };
}

function assertWindow(startsAt: string, endsAt: string) {
  const start = new Date(startsAt).getTime(); const end = new Date(endsAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error("Maintenance end time must be after start time.");
}

function groupByMaintenance<T extends { maintenanceId: string }>(records: T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const group = groups.get(record.maintenanceId) ?? [];
    group.push(record);
    groups.set(record.maintenanceId, group);
  }
  return groups;
}

function maintenancePagePaths(publicHidden: boolean, additionalPaths: string[]) {
  return publicHidden ? additionalPaths : ["public", ...additionalPaths];
}

export function createMaintenanceService(
  repository: MaintenanceRepository,
  componentsService: ComponentsService,
  onPublicDataChanged: () => Promise<void>,
  loadPreviewPresentation: () => Promise<MaintenancePreviewPresentation>,
  notificationStatements: MaintenanceNotificationStatements | null = null,
  reminderPolicy: MaintenanceRemindersPolicy = defaultMaintenanceRemindersPolicy,
  onOverrun: (event: MaintenanceOverrunAlertEvent) => Promise<void>,
  events?: MaintenanceRuntimeEvents,
  onStartDue?: (event: { maintenanceId: string; startsAt: string }) => Promise<void>,
  /** A dry run replays past times through these same rules. */
  clock: () => string = nowIso,
): MaintenanceService {
  const validateSchedule = async (input: MaintenanceInput) => {
    const title = input.title.trim();
    if (!title || input.title.length > 250) throw new Error("Maintenance title is required and must be at most 250 characters.");
    assertWindow(input.startsAt, input.endsAt);
    const wording = maintenanceWording(input);
    if (!input.componentIds.length) throw new Error("Attach at least one component to maintenance.");
    const pagePaths = input.pagePaths ?? ["public"];
    await repository.validatePagePaths(pagePaths);
    const components = await Promise.all(input.componentIds.map((id) => componentsService.get(id)));
    if (components.some((component) => !component)) throw new Error("One or more attached components no longer exist.");
    return { title, wording, pagePaths, components };
  };
  const view = async (record: StoredMaintenance): Promise<MaintenanceView> => {
    const [components, notices, importedUpdates, automation, additionalPaths, smsDisabled, textCustomersLeftOut] = await Promise.all([
      repository.listComponents(record.id), repository.listNotices(record.id), repository.listImportedUpdates(record.id), repository.automation.get(record.id), repository.listPagePaths(record.id),
      repository.smsDisabled(record.id), repository.textCustomersLeftOut(record.id),
    ]);
    return { ...record, ...automation, pagePaths: maintenancePagePaths(record.publicHidden, additionalPaths), components, notices, importedUpdates, smsNotifications: !smsDisabled, textCustomersLeftOut, overrunning: record.state === "In progress" && new Date(record.endsAt).getTime() + 15 * 60 * 1000 <= Date.now() };
  };
  const prepareNotice = async (record: StoredMaintenance, components: StoredMaintenanceComponent[], kind: MaintenanceNotice["kind"], operatorId: string | null, scope: "eligible" | "previous" | "previous-and-eligible", social=false, explanation?: string) => {
    if (!notificationStatements) throw new Error("Maintenance notification transaction wiring is required.");
    const timestamp = clock(); const notice: MaintenanceNotice = { id: createUlid(), maintenanceId: record.id, kind, body: [renderMaintenanceWording(record), explanation].filter(Boolean).join("\n\n"), publishedAt: timestamp, authorOperatorId: operatorId, createdAt: timestamp, updatedAt: timestamp };
    if (record.publicHidden) return { notice, statements: [] };
    const recipientScopes: Array<"eligible" | "previous"> = scope === "eligible" || await repository.wasAnnouncedAtSource(record.id) ? ["eligible"] : scope === "previous" ? ["previous"] : ["previous", "eligible"];
    const previousEventIds = recipientScopes.includes("previous") ? (await repository.listNotices(record.id)).map((prior) => prior.id) : [];
    const sms = !await repository.smsDisabled(record.id);
    const input = { eventId: notice.id, maintenanceId: record.id, componentIds: components.flatMap((component) => component.componentId ? [component.componentId] : []), kind, queuedAt: timestamp, previousEventIds, sms };
    // A subscriber in both audiences is captured once: every delivery is unique for its event and subscriber.
    const statements = await Promise.all(recipientScopes.map((recipientScope, index) => notificationStatements.forMaintenanceNotice({ ...input, recipientScope, social: social && index === 0 })));
    return { notice, statements: statements.flat() };
  };
  const remind = async (record: StoredMaintenance) => {
    const { notice, statements } = await prepareNotice(record, await repository.listComponents(record.id), "reminder", null, "eligible");
    return repository.writeReminder(notice, record.startsAt, statements);
  };
  const recomputePublicClaims = async (record: StoredMaintenance, components: StoredMaintenanceComponent[], operatorId: string | null, at: string, publication: true | { maintenanceNotice: string }) => {
    if (record.publicHidden) return;
    await Promise.all(components.flatMap(component => component.componentId ? [componentsService.recomputePublicState(component.componentId, { type: "maintenance", id: record.id, operatorId, publication }, at)] : []));
  };
  return {
    getAutomationDefault: () => repository.automation.getDefault(),
    saveAutomationDefault: value => repository.automation.saveDefault(value),
    async listReminderChannels() {
      return (await repository.listReminderSubscriberChannels()).filter(channel => notificationStatements?.reminderChannelConfigured(channel));
    },
    async previewScheduled(input) {
      const { title, wording, pagePaths } = await validateSchedule(input);
      const presentation = await loadPreviewPresentation();
      const { startsAt, endsAt } = input;
      const fields = maintenanceNoticeDetails(renderMaintenanceWording({ title, ...wording }), null, title);
      const email = pagePaths.includes("public")
        ? brandEmail(renderMaintenanceNoticeEmail({ title, kind: "scheduled", state: "Scheduled", startsAt, endsAt, timezone: presentation.timezone, fields }), presentation)
        : null;
      return { title, window: { startsAt, endsAt, ...formatMaintenanceWindow(startsAt, endsAt, presentation.timezone) }, fields, email: email && { subject: email.subject, html: email.html } };
    },
    async get(maintenanceId) {
      const record = await repository.find(maintenanceId);
      return record ? view(record) : null;
    },
    async list({ reportOverruns } = { reportOverruns: true }) {
      const [records, details, automation] = await Promise.all([repository.listMaintenance(), repository.listCollectionDetails(), repository.automation.list()]);
      const components = groupByMaintenance(details.components);
      const notices = groupByMaintenance(details.notices);
      const importedUpdates = groupByMaintenance(details.importedUpdates);
      const pages = groupByMaintenance(details.pages);
      const result = records.map((record): MaintenanceView => ({
        ...record,
        ...(automation.get(record.id) ?? defaultMaintenanceAutomation),
        smsNotifications: !details.smsDisabled.has(record.id),
        textCustomersLeftOut: details.textCustomersLeftOut.get(record.id) ?? 0,
        pagePaths: maintenancePagePaths(record.publicHidden, pages.get(record.id)?.map(page => page.path) ?? []),
        components: components.get(record.id) ?? [],
        ...projectNoticeWindows(notices.get(record.id) ?? []),
        importedUpdates: (importedUpdates.get(record.id) ?? []).map(({ maintenanceId, ...update }) => update),
        overrunning: record.state === "In progress" && new Date(record.endsAt).getTime() + 15 * 60 * 1000 <= Date.now(),
      }));
      if (reportOverruns) await Promise.all(result.filter((record) => record.overrunning).map((record) => onOverrun({ maintenanceId: record.id, endsAt: record.endsAt })));
      return result;
    },
    async create(input, operatorId, recipientLimit) {
      const { title, wording, pagePaths, components } = await validateSchedule(input);
      if (!notificationStatements) throw new Error("Maintenance notification transaction wiring is required.");
      const publicHidden = !pagePaths.includes("public");
      const timestamp = clock(); const maintenanceId = createUlid();
      const reference = await repository.allocateMaintenanceReference();
      const record: StoredMaintenance = { id: maintenanceId, reference, title, ...wording, state: "Scheduled", startsAt: input.startsAt, endsAt: input.endsAt, completedAt: null, createdByOperatorId: operatorId, createdAt: timestamp, updatedAt: timestamp, publicHidden };
      const attached = components.map((component) => ({ id: createUlid(), maintenanceId, componentId: component!.id, componentName: component!.name, state: "Under maintenance" as const, createdAt: timestamp, updatedAt: timestamp }));
      const notice: MaintenanceNotice = { id: createUlid(), maintenanceId, kind: "scheduled", body: renderMaintenanceWording(record), publishedAt: timestamp, authorOperatorId: operatorId, createdAt: timestamp, updatedAt: timestamp };
      const statements = publicHidden ? [] : await notificationStatements.forMaintenanceNotice({ eventId: notice.id, maintenanceId, componentIds: attached.flatMap(component => component.componentId ? [component.componentId] : []), kind: notice.kind, queuedAt: timestamp, recipientScope: "eligible", previousEventIds: [], social: input.social, sms: recipientLimit === undefined });
      const defaults = await repository.automation.getDefault();
      const created = await repository.create(record, attached, notice, statements, { autoStart: input.autoStart ?? defaults.autoStart, autoComplete: input.autoComplete ?? defaults.autoComplete }, pagePaths, recipientLimit);
      if (!created) throw new MaintenancePublisherChanged();
      if (!record.publicHidden) await events?.maintenanceScheduled({ maintenanceId, reference: record.reference, state: "Scheduled", occurredAt: timestamp });
      return view(record);
    },
    async reschedule(maintenanceId, input, operatorId, options) {
      assertWindow(input.startsAt, input.endsAt);
      const record = await repository.find(maintenanceId); if (!record) return null;
      // An agent extends work that has started. Moving a scheduled window stays with a person.
      if (options && (record.state !== "In progress" || maintenanceRevision(record) !== options.expectedRevision)) throw new MaintenanceRevisionConflict();
      const timestamp = clock(); const components = await repository.listComponents(maintenanceId);
      const wording = input.affectedAudience === undefined && input.customerImpact === undefined ? undefined : maintenanceWording(input);
      const text = { ...wording, ...titleChange(record, input.title) };
      const changed = { ...record, ...text, startsAt: input.startsAt, endsAt: input.endsAt, updatedAt: timestamp };
      // Who presses start and end is the company's business. Customers hear only about new times or wording.
      const sameForCustomers = changed.title === record.title
        && Date.parse(changed.startsAt) === Date.parse(record.startsAt) && Date.parse(changed.endsAt) === Date.parse(record.endsAt)
        && changed.affectedAudience === record.affectedAudience && changed.customerImpact === record.customerImpact;
      const switched = input.autoStart !== undefined || input.autoComplete !== undefined;
      if (sameForCustomers && switched && !input.social && (record.state === "Scheduled" || record.state === "In progress")) {
        // Turned on after the end, the timer would announce the start of work that is long over.
        if (record.state === "Scheduled" && input.autoStart && !(await repository.automation.get(maintenanceId)).autoStart && Date.parse(record.endsAt) <= Date.parse(timestamp)) {
          throw new Error("This work’s end has passed, so starting it now would tell subscribers too late. Close it without telling anybody, or choose new dates.");
        }
        if (!(await repository.automation.save(record, { autoStart: input.autoStart, autoComplete: input.autoComplete }, timestamp))) throw new Error("The maintenance changed before its automation could be saved.");
        return view((await repository.find(maintenanceId))!);
      }
      // An agent's extension keeps the audience its company approved.
      const { notice, statements } = await prepareNotice(changed, components, "rescheduled", operatorId, options ? "previous" : "previous-and-eligible", input.social);
      if (record.state === "Scheduled") {
        if (!(await repository.updateWindowWithNotice(record, input.startsAt, input.endsAt, timestamp, notice, statements, { autoStart: input.autoStart, autoComplete: input.autoComplete }, text))) throw new Error("Only scheduled maintenance can be rescheduled.");
      } else if (record.state === "In progress") {
        if (input.startsAt !== record.startsAt) throw new Error("The start time cannot change after maintenance has started.");
        const hasSwitch = input.autoStart !== undefined || input.autoComplete !== undefined;
        if (Date.parse(input.endsAt) < Date.parse(record.endsAt) || (!hasSwitch && text.title === undefined && input.endsAt === record.endsAt)) throw new Error("An in-progress maintenance window can only be extended to a later end time, or keep its time while changing its title or automation.");
        if (!(await repository.extendInProgressWithNotice(maintenanceId, record.startsAt, record.endsAt, input.endsAt, timestamp, notice, statements, input.autoStart === undefined && input.autoComplete === undefined ? undefined : { autoStart: input.autoStart, autoComplete: input.autoComplete }, text, options ? { ...record, publisher: operatorId, recipientLimit: options.recipientLimit } : undefined))) {
          if (options) throw new MaintenanceRevisionConflict();
          throw new Error("The maintenance window changed before it could be extended.");
        }
      } else {
        throw new Error("Only scheduled maintenance can be rescheduled or in-progress maintenance can be extended.");
      }
      return view((await repository.find(maintenanceId))!);
    },
    async titleWarning({ title, startsAt, endsAt }) {
      return staleTitleWarning(title, { startsAt, endsAt }, (await loadPreviewPresentation()).timezone);
    },
    // Work can start early, with auto-start on or off. The timer and the reminders need a Scheduled window, so neither follows.
    async start(maintenanceId, operatorId, options) {
      const record = await repository.find(maintenanceId); if (!record) return null;
      if (options && maintenanceRevision(record) !== options.expectedRevision) throw new MaintenanceRevisionConflict();
      if (record.state !== "Scheduled") throw new Error(`This maintenance is ${record.state.toLowerCase()}. Only scheduled maintenance can be started, once.`);
      const timestamp = clock();
      const components = await repository.listComponents(maintenanceId);
      const changed = { ...record, state: "In progress" as const, updatedAt: timestamp };
      const { notice, statements } = await prepareNotice(changed, components, "started", operatorId, "eligible");
      if (!(await repository.transitionWithNotice(maintenanceId, "Scheduled", "In progress", null, timestamp, notice, statements, { startsAt: record.startsAt, endsAt: record.endsAt }, options ? { ...record, publisher: operatorId, recipientLimit: options.recipientLimit } : undefined))) {
        if (options) throw new MaintenanceRevisionConflict();
        throw new Error("The maintenance changed before it could be started.");
      }
      await recomputePublicClaims(record, components, operatorId, timestamp, { maintenanceNotice: notice.id });
      if (!record.publicHidden) await events?.maintenanceStarted({ maintenanceId, reference: record.reference, state: "In progress", occurredAt: timestamp });
      // The agent door refreshes the page itself, so that a slow page never reads as a failed start.
      if (!options) await onPublicDataChanged();
      return view((await repository.find(maintenanceId))!);
    },
    async reinstate(maintenanceId, input, operatorId) {
      assertWindow(input.startsAt, input.endsAt);
      if (Date.parse(input.startsAt) <= Date.now()) throw new Error("Choose a future start time to reinstate this maintenance.");
      const record = await repository.find(maintenanceId); if (!record) return null;
      if (record.state !== "Cancelled") throw new Error("Only cancelled maintenance can be reinstated.");
      const timestamp = clock(); const components = await repository.listComponents(maintenanceId);
      const text = titleChange(record, input.title);
      const changed = { ...record, ...text, startsAt: input.startsAt, endsAt: input.endsAt, state: "Scheduled" as const, updatedAt: timestamp };
      const { notice, statements } = await prepareNotice(changed, components, "rescheduled", operatorId, "previous-and-eligible", false, "Maintenance reinstated. The work will go ahead at the times shown.");
      if (!(await repository.reinstateWithNotice(maintenanceId, input.startsAt, input.endsAt, timestamp, notice, statements, text))) throw new Error("The maintenance changed before it could be reinstated. Refresh and try again.");
      return view((await repository.find(maintenanceId))!);
    },
    async cancel(maintenanceId, operatorId, reason, options) {
      const record = await repository.find(maintenanceId); if (!record) return null;
      if (options && maintenanceRevision(record) !== options.expectedRevision) throw new MaintenanceRevisionConflict();
      const timestamp = clock(); const components = await repository.listComponents(maintenanceId);
      const changed = { ...record, state: "Cancelled" as const, updatedAt: timestamp };
      const { notice, statements } = await prepareNotice(changed, components, "cancelled", operatorId, "previous", false, reason?.trim() ? `Reason: ${reason.trim()}` : undefined);
      if (!(await repository.cancelWithNotice(maintenanceId, timestamp, notice, statements, options ? { ...record, publisher: operatorId, recipientLimit: options.recipientLimit } : undefined))) {
        if (options) throw new MaintenanceRevisionConflict();
        throw new Error("Only scheduled maintenance can be cancelled.");
      }
      return view((await repository.find(maintenanceId))!);
    },
    async complete(maintenanceId, operatorId, options) {
      const record = await repository.find(maintenanceId); if (!record) return null;
      if (options && maintenanceRevision(record) !== options.expectedRevision) throw new MaintenanceRevisionConflict();
      const timestamp = clock(); const components = await repository.listComponents(maintenanceId);
      const changed = { ...record, state: "Completed" as const, completedAt: timestamp, updatedAt: timestamp };
      const { notice, statements } = await prepareNotice(changed, components, "completed", operatorId, "eligible");
      if (!(await repository.transitionWithNotice(maintenanceId, "In progress", "Completed", timestamp, timestamp, notice, statements, undefined, options ? { ...record, publisher: operatorId, recipientLimit: options.recipientLimit } : undefined))) {
        if (options) throw new MaintenanceRevisionConflict();
        throw new Error("Only in-progress maintenance can be completed.");
      }
      if (!record.publicHidden) await events?.maintenanceCompleted({ maintenanceId, reference: record.reference, state: "Completed", occurredAt: timestamp });
      return view((await repository.find(maintenanceId))!);
    },
    async closeSilently(maintenanceId, operatorId) {
      const record = await repository.find(maintenanceId); if (!record) return null;
      const timestamp = clock();
      if ((record.state !== "Scheduled" && record.state !== "In progress") || Date.parse(record.endsAt) > Date.parse(timestamp)) {
        throw new Error("Only maintenance whose end has passed can be closed without telling anybody.");
      }
      // Nobody recorded when work that Lamp never saw start was over, so it keeps its planned end. History calls that unconfirmed.
      const completedAt = record.state === "Scheduled" ? record.endsAt : timestamp;
      if (!await repository.closeSilently(record, completedAt, operatorId, timestamp)) throw new Error("The maintenance changed before it could be closed. Refresh and try again.");
      if (!record.publicHidden) for (const { componentId } of await repository.listComponents(maintenanceId)) {
        if (componentId) await componentsService.recomputePublicState(componentId, { type: "maintenance", id: record.id, operatorId, silent: true }, timestamp);
      }
      await onPublicDataChanged();
      return view((await repository.find(maintenanceId))!);
    },
    async includeTextCustomers(maintenanceId, operatorId) {
      if (!notificationStatements) throw new Error("Maintenance notification transaction wiring is required.");
      const record = await repository.find(maintenanceId); if (!record) return null;
      const timestamp = clock();
      const [components, [notice]] = await Promise.all([repository.listComponents(maintenanceId), repository.listNotices(maintenanceId)]);
      const texts = notice ? notificationStatements.textMaintenanceNotice({ eventId: notice.id, maintenanceId, queuedAt: timestamp,
        componentIds: components.flatMap(component => component.componentId ? [component.componentId] : []) }) : [];
      if (!notice || !await repository.includeTextCustomers(notice, operatorId, timestamp, texts)) throw new Error("Text message customers can only be included in announced work that is not over, once. Refresh and try again.");
      return view(record);
    },
    async finishCompletion(maintenanceId, operatorId, delegated) {
      const record = await repository.find(maintenanceId);
      if (!record || record.state !== "Completed") return;
      const components = await repository.listComponents(maintenanceId);
      const changedAt = record.completedAt ?? record.updatedAt;
      // Component notices carry the authority of the notice that ended the work.
      const notice = delegated ? (await repository.listNotices(maintenanceId)).find(({ kind }) => kind === "completed") : undefined;
      await recomputePublicClaims(record, components, operatorId, changedAt, notice ? { maintenanceNotice: notice.id } : true);
      await onPublicDataChanged();
    },
    async runDue(now = clock()) {
      const due = await repository.listDue(now); const started: string[] = []; const completed: string[] = []; const reminded: string[] = [];
      for (const record of due) {
        const automation = await repository.automation.get(record.id);
        if (record.state === "Scheduled" && !automation.autoStart) {
          await onStartDue?.({ maintenanceId: record.id, startsAt: record.startsAt });
          continue;
        }
        if (record.state === "In progress" && !automation.autoComplete) {
          if (Date.parse(now) >= Date.parse(record.endsAt) + 15 * 60_000) await onOverrun({ maintenanceId: record.id, endsAt: record.endsAt });
          continue;
        }
        const components = await repository.listComponents(record.id);
        if (record.state === "Scheduled") {
          const changed = { ...record, state: "In progress" as const, updatedAt: now };
          const { notice, statements } = await prepareNotice(changed, components, "started", null, "eligible");
          if (await repository.transitionWithNotice(record.id, "Scheduled", "In progress", null, now, notice, statements, { startsAt: record.startsAt, endsAt: record.endsAt, autoStart: true })) {
            await recomputePublicClaims(record, components, null, now, { maintenanceNotice: notice.id });
            if (!record.publicHidden) await events?.maintenanceStarted({ maintenanceId: record.id, reference: record.reference, state: "In progress", occurredAt: now });
            started.push(record.id);
          }
        }
        if (record.state === "In progress") {
          const changed = { ...record, state: "Completed" as const, completedAt: now, updatedAt: now };
          const { notice, statements } = await prepareNotice(changed, components, "completed", null, "eligible");
          if (await repository.transitionWithNotice(record.id, "In progress", "Completed", now, now, notice, statements, { startsAt: record.startsAt, endsAt: record.endsAt, autoComplete: true })) {
            await recomputePublicClaims(record, components, null, now, { maintenanceNotice: notice.id });
            if (!record.publicHidden) await events?.maintenanceCompleted({ maintenanceId: record.id, reference: record.reference, state: "Completed", occurredAt: now });
            completed.push(record.id);
          }
        }
      }
      for (const record of await repository.listReminderDue(now)) {
        if (!reminderPolicy.shouldNotify({ kind: "scheduled", state: record.state, startsAt: record.startsAt, now })) continue;
        if (await remind(record)) reminded.push(record.id);
      }
      if (started.length || completed.length || reminded.length) await onPublicDataChanged();
      return { started, completed, reminded };
    },
    refreshPublic: onPublicDataChanged,
  };
}
