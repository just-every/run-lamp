import { z } from "zod";
import { ToolRefusal, type JsonSchemaObject, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import { MaintenancePublisherChanged, MaintenanceRevisionConflict, maintenanceRevision, type MaintenanceService, type MaintenanceView } from "../features/maintenance/service.ts";
import { hasPaidMaintenanceRecipients } from "../features/maintenance/notice-policy.repository.ts";
import type { ComponentsService } from "../features/components/service.ts";
import { MAINTENANCE_STATES } from "../shared/domain.ts";
import { ulidSchema } from "../shared/ids.ts";
import { currentNoticeRecipients, previousMaintenanceRecipients } from "./audience.repository.ts";
import { customerVisibleClasses, parseInput, requireOperatorAction } from "./catalogue-schema.ts";
import { checkedWindow, coverage, historyWindow, pageLimit, timing } from "./history-window";
import { schema } from "./incident-inputs";
import { maintenanceHistory } from "./maintenance-history.repository";
import { withReadEffect } from "./read-effect.ts";

const wording = z.string().trim().min(1).max(250);
const schedule = z.strictObject({
  title: wording, affected_audience: wording, customer_impact: wording, starts_at: z.iso.datetime(), ends_at: z.iso.datetime(),
  component_ids: z.array(ulidSchema).min(1).max(100), auto_start: z.boolean().optional(), auto_complete: z.boolean().optional(),
}).refine(input => Date.parse(input.ends_at) > Date.parse(input.starts_at) && new Set(input.component_ids).size === input.component_ids.length);
const cancel = z.strictObject({ id: ulidSchema, revision: z.string().min(1).max(512), reason: z.string().trim().max(1000).optional() });
const windowSchema = z.strictObject({
  id: z.string(), reference: z.string(), title: z.string(), state: z.enum(MAINTENANCE_STATES), starts_at: z.string(), ends_at: z.string(),
  component_ids: z.array(z.string()), affected_audience: z.string().nullable(), customer_impact: z.string().nullable(),
  auto_start: z.boolean(), auto_complete: z.boolean(), sms_notifications: z.boolean(), revision: z.string(),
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

function record(window: MaintenanceView) {
  return {
    id: window.id, reference: window.reference, title: window.title, state: window.state, starts_at: window.startsAt, ends_at: window.endsAt,
    component_ids: window.components.flatMap(component => component.componentId ? [component.componentId] : []),
    affected_audience: window.affectedAudience, customer_impact: window.customerImpact, auto_start: window.autoStart,
    auto_complete: window.autoComplete, sms_notifications: window.smsNotifications, revision: maintenanceRevision(window),
  };
}

export function maintenanceTools(maintenance: MaintenanceService, components: ComponentsService, publicOrigin: string, waitUntil: (work: Promise<void>) => void): ToolDefinition[] {
  const schedulePlans = new WeakMap<Record<string, unknown>, { recipientLimit: number; autoStart: boolean; autoComplete: boolean }>();
  const cancelPlans = new WeakMap<Record<string, unknown>, { window: MaintenanceView; recipientLimit: number }>();
  const lists = new WeakMap<Record<string, unknown>, { maintenance: ReturnType<typeof record>[] } | Awaited<ReturnType<typeof maintenanceHistory>>>();
  const requireRead = (ctx: ToolContext) => requireOperatorAction(ctx, "GET", "maintenance");
  const requireSchedule = (ctx: ToolContext) => requireOperatorAction(ctx, "POST", "maintenance");
  const requireCancel = (ctx: ToolContext) => requireOperatorAction(ctx, "POST", "maintenance/window/cancel");
  const resolved = async (id: string) => {
    const window = await maintenance.get(id);
    if (!window) throw new ToolRefusal("not_found");
    return window;
  };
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
      name: "lamp.maintenance.schedule", title: "Schedule maintenance", description: "Publish a maintenance window and queue notices on the page's email, webhook and chat channels.",
      scope: "lamp:publish", readOnly: false, classes: ["external", "live"], clauses: ["MAINT-001", "MAINT-002", "MAINT-005", "MAINT-009"],
      inputSchema: z.toJSONSchema(schedule) as JsonSchemaObject, outputSchema: z.toJSONSchema(windowSchema), untrusted: true,
      async classify(args, ctx, completed) {
        requireSchedule(ctx);
        if (completed) return [...completed];
        const input = parseInput(schedule, args);
        const available = await Promise.all(input.component_ids.map(id => components.get(id)));
        if (available.some(component => !component)) throw new ToolRefusal("component_not_found");
        const defaults = await maintenance.getAutomationDefault();
        const recipientLimit = await currentNoticeRecipients(ctx.db, input.component_ids, "maintenance");
        schedulePlans.set(args, { recipientLimit, autoStart: input.auto_start ?? defaults.autoStart, autoComplete: input.auto_complete ?? defaults.autoComplete });
        return customerVisibleClasses(recipientLimit);
      },
      async summary(args, ctx) {
        requireSchedule(ctx);
        const input = parseInput(schedule, args);
        const plan = schedulePlans.get(args);
        if (!plan) throw new ToolRefusal("publication_plan_missing");
        return {
          target: { name: input.title },
          items: [input.affected_audience, input.customer_impact, `${input.starts_at} to ${input.ends_at}`,
            `Automatic start: ${plan.autoStart ? "on" : "off"}`,
            `Automatic completion: ${plan.autoComplete ? "on" : "off"}`],
          recipients: ["Public status page", `${plan.recipientLimit} eligible subscriptions, SMS excluded`],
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
        const recipientLimit = window.publicHidden ? 0 : await previousMaintenanceRecipients(ctx.db, id);
        cancelPlans.set(args, { window, recipientLimit });
        return customerVisibleClasses(recipientLimit, !window.publicHidden);
      },
      async summary(args, ctx) {
        requireCancel(ctx);
        const { id, reason } = parseInput(cancel, args);
        const plan = cancelPlans.get(args);
        if (!plan) throw new ToolRefusal("publication_plan_missing");
        const { window, recipientLimit } = plan;
        const recipients = window.publicHidden ? ["Protected status page"] : ["Public status page", `${recipientLimit} previously notified subscriptions, SMS excluded`];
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
  ];
}
