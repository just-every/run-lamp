import { z } from "zod";
import { ToolRefusal, type JsonSchemaObject, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import { MaintenancePublisherChanged, MaintenanceRevisionConflict, maintenanceRevision, type MaintenanceService, type MaintenanceView } from "../features/maintenance/service.ts";
import { hasPaidMaintenanceRecipients, wasAnnouncedAtSource } from "../features/maintenance/notice-policy.repository.ts";
import type { ComponentsService } from "../features/components/service.ts";
import { MAINTENANCE_STATES } from "../shared/domain.ts";
import { ulidSchema } from "../shared/ids.ts";
import { audienceCeiling, audienceSummary, currentNoticeRecipients, hasPaidCompletionRecipients, previousMaintenanceRecipients } from "./audience.repository.ts";
import { customerVisibleClasses, parseInput, requireOperatorAction } from "./catalogue-schema.ts";
import { checkedWindow, coverage, historyWindow, pageLimit, timing } from "./history-window";
import { schema } from "./incident-inputs";
import { maintenanceHistory } from "./maintenance-history.repository";
import type { PageClock } from "./page-clock";
import { withReadEffect } from "./read-effect.ts";

const textCustomersNote = "These text message customers hear nothing about this work: a text costs money and only a person can send one. Tell your operator now. In Lamp, under Maintenance, one button on this work texts them its latest notice and includes them from then on.";
const wording = z.string().trim().min(1).max(250);
const schedule = z.strictObject({
  title: wording, affected_audience: wording, customer_impact: wording, starts_at: z.iso.datetime(), ends_at: z.iso.datetime(),
  component_ids: z.array(ulidSchema).min(1).max(100), auto_start: z.boolean().optional(), auto_complete: z.boolean().optional(),
}).refine(input => Date.parse(input.ends_at) > Date.parse(input.starts_at) && new Set(input.component_ids).size === input.component_ids.length);
const cancel = z.strictObject({ id: ulidSchema, revision: z.string().min(1).max(512), reason: z.string().trim().max(1000).optional() });
const complete = z.strictObject({ id: ulidSchema, revision: z.string().min(1).max(512) });
const extend = complete.extend({
  ends_at: z.iso.datetime().describe("The new expected end, later than now and than the current end. With a new title it may stay the current end."),
  title: wording.optional().describe("A new title, when the current one names a time that is no longer right. Lamp never rewrites a title itself. Without it the current title is sent again."),
  affected_audience: wording.optional(),
  customer_impact: wording.optional().describe("What customers should know about the overrun. Supply it together with affected_audience. The completion notice repeats this wording. Without it the scheduled wording is sent again."),
}).refine(input => (input.affected_audience === undefined) === (input.customer_impact === undefined));
const windowSchema = z.strictObject({
  id: z.string(), reference: z.string(), title: z.string(), state: z.enum(MAINTENANCE_STATES), starts_at: z.string(), ends_at: z.string(),
  component_ids: z.array(z.string()), affected_audience: z.string().nullable(), customer_impact: z.string().nullable(),
  auto_start: z.boolean(), auto_complete: z.boolean(), sms_notifications: z.boolean(), revision: z.string(),
  text_customers_not_told: z.number().int().positive().optional().describe("Text message customers who hear nothing about this work, because an agent announced it and only a person can send texts."),
  text_customers_note: z.string().optional(),
});

const extendedSchema = windowSchema.extend({
  title_warning: z.string().nullable().describe("Set when the title still names a time that is neither the start nor the end now. Correct it with title."),
});

const cursor = z.strictObject({
  window: historyWindow, maintenance_id: ulidSchema, published_at: z.union([z.iso.datetime(), z.literal("")]),
  notice_id: z.string().max(128),
});
const listInput = z.strictObject({ window: historyWindow.optional(), cursor: cursor.optional(), limit: pageLimit })
  .refine(args => !!args.window || (!args.cursor && !args.limit));
const historyItem = windowSchema.pick({ id: true, reference: true, title: true, starts_at: true, ends_at: true }).extend({
  public_url: z.string(), current_state: z.enum(MAINTENANCE_STATES), recorded_completed_at: z.string().nullable(),
  schedule_overlaps: z.boolean(),
  notice: z.strictObject({ id: z.string(), kind: z.string(), body: z.string(), published_at: z.string(), timing }).nullable(),
});
const listOutput = z.union([
  z.strictObject({ maintenance: z.array(windowSchema) }),
  z.strictObject({ maintenance: z.array(historyItem), coverage, next_cursor: cursor.nullable() }),
]);

const componentIds = (window: MaintenanceView) => window.components.flatMap(component => component.componentId ? [component.componentId] : []);

function record(window: MaintenanceView) {
  return {
    id: window.id, reference: window.reference, title: window.title, state: window.state, starts_at: window.startsAt, ends_at: window.endsAt,
    component_ids: componentIds(window),
    affected_audience: window.affectedAudience, customer_impact: window.customerImpact, auto_start: window.autoStart,
    auto_complete: window.autoComplete, sms_notifications: window.smsNotifications, revision: maintenanceRevision(window),
    ...(window.textCustomersLeftOut ? { text_customers_not_told: window.textCustomersLeftOut, text_customers_note: textCustomersNote } : {}),
  };
}

export function maintenanceTools(maintenance: MaintenanceService, components: ComponentsService, clock: () => Promise<PageClock>, publicOrigin: string, waitUntil: (work: Promise<void>) => void): ToolDefinition[] {
  const schedulePlans = new WeakMap<Record<string, unknown>, { affected: string[]; recipientLimit: number; autoStart: boolean; autoComplete: boolean }>();
  const cancelPlans = new WeakMap<Record<string, unknown>, { window: MaintenanceView; recipientLimit: number; audience: string }>();
  const lists = new WeakMap<Record<string, unknown>, { maintenance: ReturnType<typeof record>[] } | Awaited<ReturnType<typeof maintenanceHistory>>>();
  const requireRead = (ctx: ToolContext) => requireOperatorAction(ctx, "GET", "maintenance");
  const requireSchedule = (ctx: ToolContext) => requireOperatorAction(ctx, "POST", "maintenance");
  const requireCancel = (ctx: ToolContext) => requireOperatorAction(ctx, "POST", "maintenance/window/cancel");
  const resolved = async (id: string) => {
    const window = await maintenance.get(id);
    if (!window) throw new ToolRefusal("not_found");
    return window;
  };
  /** Who a change to this window reaches: everyone Lamp told about it, or for imported work it has not spoken about, those who choose its components. */
  const earlierAudience = async (ctx: ToolContext, window: MaintenanceView) => await wasAnnouncedAtSource(ctx.db, window.id)
    ? { limit: audienceCeiling(await currentNoticeRecipients(ctx.db, componentIds(window), "maintenance")), audience: "carried or later subscriptions to these components (announced before the move)" }
    : { limit: audienceCeiling(await previousMaintenanceRecipients(ctx.db, window.id)), audience: "previously notified subscriptions" };
  const runningPlans = new WeakMap<Record<string, unknown>, { window: MaintenanceView; recipientLimit: number; audience: string }>();
  /** Who hears that work started or ended: everyone who chose its components, and those who follow the change of state itself. */
  const eligibleAudience = async (ctx: ToolContext, window: MaintenanceView) => {
    const [limit, ...changes] = await Promise.all([currentNoticeRecipients(ctx.db, componentIds(window), "maintenance"),
      ...componentIds(window).map(id => currentNoticeRecipients(ctx.db, [id], "components"))]);
    return { limit: audienceCeiling(limit), audience: "eligible subscriptions", componentNotices: audienceCeiling(changes.reduce((sum, count) => sum + count, 0)) };
  };
  const paidEligible = async (ctx: ToolContext, window: MaintenanceView) =>
    await hasPaidMaintenanceRecipients(ctx.db, window.id) || hasPaidCompletionRecipients(ctx.db, componentIds(window));
  /** Scheduled work can be started. Work that has started can be given a later end or finished. Each tells customers, under the same guards as a cancellation. */
  function runningTool<Input extends z.infer<typeof complete>>(tool: Pick<ToolDefinition, "name" | "title" | "description" | "clauses"> & {
    input: z.ZodType<Input>; action: [method: string, path: string]; scheduled?: boolean; check?(window: MaintenanceView, input: Input): void;
    paid(ctx: ToolContext, window: MaintenanceView): Promise<boolean>;
    recipients(ctx: ToolContext, window: MaintenanceView): Promise<{ limit: number; audience: string; componentNotices?: number }>;
    items(window: MaintenanceView, input: Input, time: PageClock): string[] | Promise<string[]>;
    change(input: Input, ctx: ToolContext, plan: { window: MaintenanceView; recipientLimit: number }): Promise<MaintenanceView | null>;
    output?: z.ZodType; answer?(window: MaintenanceView): Promise<Record<string, unknown>>;
  }): ToolDefinition {
    const { name, title, description, clauses, input, output = windowSchema } = tool;
    const allow = (ctx: ToolContext) => requireOperatorAction(ctx, ...tool.action);
    return {
      name, title, description, clauses, scope: "lamp:publish", readOnly: false, classes: ["external", "live"],
      inputSchema: z.toJSONSchema(input) as JsonSchemaObject, outputSchema: z.toJSONSchema(output), untrusted: true,
      async target(args, ctx) {
        allow(ctx);
        return { kind: "maintenance", id: (await resolved(parseInput(input, args).id)).id };
      },
      async classify(args, ctx, completed) {
        allow(ctx);
        if (completed) return [...completed];
        const parsed = parseInput(input, args);
        const window = await resolved(parsed.id);
        if (window.state !== (tool.scheduled ? "Scheduled" : "In progress")) {
          const now = `This maintenance is ${window.state.toLowerCase()}${window.completedAt ? ` since ${window.completedAt}` : ""}.`;
          if (tool.scheduled) throw new ToolRefusal("maintenance_not_scheduled", undefined, { reason: `${now} Only scheduled maintenance can be started, once.` });
          throw new ToolRefusal("maintenance_not_in_progress", undefined, { reason: `${now} Only maintenance in progress can be extended or completed.` });
        }
        if (maintenanceRevision(window) !== parsed.revision) throw new ToolRefusal("revision_conflict");
        tool.check?.(window, parsed);
        if (!window.publicHidden && window.smsNotifications && await tool.paid(ctx, window)) throw new ToolRefusal("paid_channel_requires_operator");
        const { limit, audience, componentNotices = 0 } = window.publicHidden ? { limit: 0, audience: "" } : await tool.recipients(ctx, window);
        runningPlans.set(args, { window, recipientLimit: limit, audience });
        return customerVisibleClasses(limit + componentNotices, !window.publicHidden);
      },
      async summary(args, ctx) {
        allow(ctx);
        const plan = runningPlans.get(args);
        if (!plan) throw new ToolRefusal("publication_plan_missing");
        const { window, recipientLimit, audience } = plan;
        return { target: { id: window.id, name: window.title }, items: [window.reference, ...await tool.items(window, parseInput(input, args), await clock())],
          recipients: window.publicHidden ? ["Protected status page"] : ["Public status page", `${audienceSummary(recipientLimit, audience)}, SMS excluded`] };
      },
      async run(args, ctx) {
        allow(ctx);
        const plan = runningPlans.get(args);
        if (!plan) throw new ToolRefusal("publication_plan_missing");
        try {
          const window = await tool.change(parseInput(input, args), ctx, plan);
          if (!window) throw new ToolRefusal("not_found");
          return { result: { ...record(window), ...await tool.answer?.(window) } };
        } catch (cause) {
          if (cause instanceof MaintenanceRevisionConflict) throw new ToolRefusal("revision_conflict");
          if (cause instanceof Error && /malformed JSON/i.test(cause.message)) throw new ToolRefusal("recipient_scope_changed");
          throw cause;
        }
      },
    };
  }
  const refresh = () => waitUntil(maintenance.refreshPublic().catch(() => console.error("Lamp could not refresh the maintenance snapshot. Scheduled work will retry it.")));
  return [
    withReadEffect({
      name: "lamp.maintenance.list", title: "List maintenance windows", description: "Read maintenance and revisions. Optional window selects public notices and overlapping schedules for one component. Dates and state are current. Repeat window with next_cursor as cursor until null. Limit counts rows (1–50, default 20).",
      scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["MAINT-001"],
      inputSchema: schema(listInput), outputSchema: { type: "object", ...z.toJSONSchema(listOutput) }, untrusted: true,
      async classify(args, ctx) {
        requireRead(ctx);
        const { window, cursor, limit } = parseInput(listInput, args);
        const scope = checkedWindow(window, cursor);
        const listed = scope ? await maintenanceHistory(ctx.db, publicOrigin, scope, limit ?? 20, cursor)
          : { maintenance: (await maintenance.list({ reportOverruns: false })).map(record) };
        lists.set(args, listed);
        return [{ class: "standard", facts: { measure: listed.maintenance.length } }];
      },
      async run(args, ctx) {
        requireRead(ctx);
        const listed = lists.get(args);
        if (!listed) throw new ToolRefusal("read_plan_missing");
        return { result: listed };
      },
    }),
    {
      name: "lamp.maintenance.schedule", title: "Schedule maintenance", description: "Publish a maintenance window and queue notices to subscribers by email, webhook, Slack and Teams. The company's own connected Slack or Teams channel receives incident updates only, so planned work must be posted there by hand.",
      scope: "lamp:publish", readOnly: false, classes: ["external", "live"], clauses: ["MAINT-001", "MAINT-002", "MAINT-005", "MAINT-009"],
      inputSchema: z.toJSONSchema(schedule) as JsonSchemaObject, outputSchema: z.toJSONSchema(windowSchema), untrusted: true,
      async classify(args, ctx, completed) {
        requireSchedule(ctx);
        if (completed) return [...completed];
        const input = parseInput(schedule, args);
        const available = await Promise.all(input.component_ids.map(id => components.get(id)));
        if (available.some(component => !component)) throw new ToolRefusal("component_not_found");
        const defaults = await maintenance.getAutomationDefault();
        const recipientLimit = audienceCeiling(await currentNoticeRecipients(ctx.db, input.component_ids, "maintenance"));
        schedulePlans.set(args, { affected: available.map(component => component!.name), recipientLimit, autoStart: input.auto_start ?? defaults.autoStart, autoComplete: input.auto_complete ?? defaults.autoComplete });
        return customerVisibleClasses(recipientLimit);
      },
      async summary(args, ctx) {
        requireSchedule(ctx);
        const input = parseInput(schedule, args);
        const plan = schedulePlans.get(args);
        if (!plan) throw new ToolRefusal("publication_plan_missing");
        const time = await clock();
        return {
          target: { name: input.title },
          items: [`Affects ${plan.affected.join(", ")}`, input.affected_audience, input.customer_impact, `${time(input.starts_at)} to ${time(input.ends_at)}`,
            `Automatic start: ${plan.autoStart ? "on" : "off"}`,
            `Automatic completion: ${plan.autoComplete ? "on" : "off"}`],
          recipients: ["Public status page", `${audienceSummary(plan.recipientLimit)}, SMS excluded`],
        };
      },
      async run(args, ctx) {
        requireSchedule(ctx);
        const input = parseInput(schedule, args);
        const plan = schedulePlans.get(args);
        if (!plan) throw new ToolRefusal("publication_plan_missing");
        try {
          const window = await maintenance.create({
            title: input.title, affectedAudience: input.affected_audience, customerImpact: input.customer_impact,
            startsAt: input.starts_at, endsAt: input.ends_at, componentIds: input.component_ids,
            autoStart: plan.autoStart, autoComplete: plan.autoComplete,
          }, ctx.person.id, plan.recipientLimit);
          refresh();
          return { result: record(window) };
        } catch (cause) {
          if (cause instanceof MaintenancePublisherChanged) throw new ToolRefusal("native_permission_required");
          if (cause instanceof Error && /malformed JSON/i.test(cause.message)) throw new ToolRefusal("recipient_scope_changed");
          throw cause;
        }
      },
    },
    {
      name: "lamp.maintenance.cancel", title: "Cancel scheduled maintenance", description: "Cancel a scheduled revision and notify its existing audience. A window with paid SMS recipients requires an operator.",
      scope: "lamp:publish", readOnly: false, classes: ["external", "live"], clauses: ["MAINT-006"],
      inputSchema: z.toJSONSchema(cancel) as JsonSchemaObject, outputSchema: z.toJSONSchema(windowSchema), untrusted: true,
      async target(args, ctx) {
        requireCancel(ctx);
        return { kind: "maintenance", id: (await resolved(parseInput(cancel, args).id)).id };
      },
      async classify(args, ctx, completed) {
        requireCancel(ctx);
        if (completed) return [...completed];
        const { id, revision } = parseInput(cancel, args);
        const window = await resolved(id);
        if (maintenanceRevision(window) !== revision) throw new ToolRefusal("revision_conflict");
        if (window.state !== "Scheduled") throw new ToolRefusal("maintenance_not_scheduled");
        if (!window.publicHidden && window.smsNotifications && await hasPaidMaintenanceRecipients(ctx.db, id)) throw new ToolRefusal("paid_channel_requires_operator");
        const { limit: recipientLimit, audience } = window.publicHidden ? { limit: 0, audience: "" } : await earlierAudience(ctx, window);
        cancelPlans.set(args, { window, recipientLimit, audience });
        return customerVisibleClasses(recipientLimit, !window.publicHidden);
      },
      async summary(args, ctx) {
        requireCancel(ctx);
        const { id, reason } = parseInput(cancel, args);
        const plan = cancelPlans.get(args);
        if (!plan) throw new ToolRefusal("publication_plan_missing");
        const { window, recipientLimit, audience } = plan;
        const recipients = window.publicHidden ? ["Protected status page"] : ["Public status page", `${audienceSummary(recipientLimit, audience)}, SMS excluded`];
        return { target: { id, name: window.title }, items: [window.reference, ...(reason ? [reason] : [])], recipients };
      },
      async run(args, ctx) {
        requireCancel(ctx);
        const { id, revision, reason } = parseInput(cancel, args);
        const plan = cancelPlans.get(args);
        if (!plan) throw new ToolRefusal("publication_plan_missing");
        try {
          const window = await maintenance.cancel(id, ctx.person.id, reason, { expectedRevision: revision, recipientLimit: plan.recipientLimit });
          if (!window) throw new ToolRefusal("not_found");
          refresh();
          return { result: record(window) };
        } catch (cause) {
          if (cause instanceof MaintenanceRevisionConflict) throw new ToolRefusal("revision_conflict");
          if (cause instanceof Error && /malformed JSON/i.test(cause.message)) throw new ToolRefusal("recipient_scope_changed");
          throw cause;
        }
      },
    },
    runningTool({
      name: "lamp.maintenance.start", title: "Start maintenance", clauses: ["MAINT-004", "MAINT-005", "MAINT-013"],
      description: "Start scheduled maintenance now, when the work has really begun, also before its planned start. Lamp tells customers once that it is in progress and shows its components as Under maintenance. The automatic start and any reminder then stay away. The planned end does not move. A window with paid SMS recipients requires an operator.",
      input: complete, action: ["POST", "maintenance/window/start"], scheduled: true,
      paid: paidEligible, recipients: eligibleAudience,
      items: (window, _input, time) => ["In progress from now", `Planned: ${time(window.startsAt)} to ${time(window.endsAt)}`, window.affectedAudience ?? "", window.customerImpact ?? ""].filter(Boolean),
      async change(input, ctx, { recipientLimit }) {
        const changed = await maintenance.start(input.id, ctx.person.id, { expectedRevision: input.revision, recipientLimit });
        refresh();
        return changed;
      },
    }),
    runningTool({
      name: "lamp.maintenance.extend", title: "Extend maintenance in progress", clauses: ["MAINT-004", "MAINT-006"],
      description: "Move the end of maintenance that has started to a later time and tell everyone already notified about it. If the title names the old time, send a new title in the same call. Extend before the current end: with automatic completion on, Lamp otherwise tells customers at that time that the work is completed. A window with paid SMS recipients requires an operator.",
      input: extend, output: extendedSchema, action: ["PUT", "maintenance/window/window"],
      check(window, input) {
        const end = Date.parse(input.ends_at), current = Date.parse(window.endsAt);
        const retitled = input.title !== undefined && input.title !== window.title;
        if (end <= Date.now() || end < current || (end === current && !retitled)) {
          throw new ToolRefusal("maintenance_end_not_later", undefined, { reason: `Choose an end later than now and than the current end, ${window.endsAt}. To correct only the title, send the current end with a new title. To finish early, use lamp.maintenance.complete.` });
        }
      },
      paid: (ctx, window) => hasPaidMaintenanceRecipients(ctx.db, window.id),
      recipients: earlierAudience,
      items: async (window, input, time) => [`New end: ${time(input.ends_at)} (was ${time(window.endsAt)})`,
        ...(input.title === undefined || input.title === window.title ? [] : [`New title: ${input.title}`]),
        await maintenance.titleWarning({ title: input.title ?? window.title, startsAt: window.startsAt, endsAt: input.ends_at }) ?? "",
        input.affected_audience ?? window.affectedAudience ?? "", input.customer_impact ?? window.customerImpact ?? ""].filter(Boolean),
      async change(input, ctx, { window, recipientLimit }) {
        const changed = await maintenance.reschedule(input.id, { startsAt: window.startsAt, endsAt: input.ends_at, title: input.title,
          affectedAudience: input.affected_audience, customerImpact: input.customer_impact }, ctx.person.id, { expectedRevision: input.revision, recipientLimit });
        refresh();
        return changed;
      },
      answer: async window => ({ title_warning: await maintenance.titleWarning(window) }),
    }),
    runningTool({
      name: "lamp.maintenance.complete", title: "Complete maintenance", clauses: ["MAINT-004", "MAINT-005"],
      description: "Finish maintenance that is in progress once the work has really ended. Lamp tells customers that it is completed and releases its components. A window with paid SMS recipients requires an operator.",
      input: complete, action: ["POST", "maintenance/window/complete"],
      paid: paidEligible, recipients: eligibleAudience,
      items: (window, _input, time) => ["Completed", `Planned end: ${time(window.endsAt)}`],
      async change(input, ctx, { recipientLimit }) {
        const changed = await maintenance.complete(input.id, ctx.person.id, { expectedRevision: input.revision, recipientLimit });
        if (changed) waitUntil(maintenance.finishCompletion(input.id, ctx.person.id, true).catch(() => console.error("Lamp could not finish the completed maintenance. Its components may still show Under maintenance.")));
        return changed;
      },
    }),
  ];
}
