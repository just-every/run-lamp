import type { Hono } from "hono";
import { z } from "zod";
import { pagePathsSchema, UnknownStatusPageError } from "../page-settings/page-selection";

import type { AppEnv } from "../../app/types";
import type { MaintenanceService } from "./service";

const wordingField = z.string().trim().min(1).max(250);
const maintenanceSchema = z.object({ pagePaths: pagePathsSchema.optional(), affectedAudience: wordingField, customerImpact: wordingField, title: z.string().trim().min(1).max(250), startsAt: z.iso.datetime(), endsAt: z.iso.datetime(), componentIds: z.array(z.string().min(1)).min(1).max(100), autoStart: z.boolean().optional(), autoComplete: z.boolean().optional(), social: z.boolean().optional() }).strict();
const fields: Record<string, string> = {
  title: "a title of up to 250 characters", startsAt: "a start time in UTC, such as 2026-12-29T11:00:00Z", endsAt: "an end time in UTC, such as 2026-12-29T12:00:00Z",
  componentIds: "at least one component", affectedAudience: "who is affected, in up to 250 characters", customerImpact: "what customers will notice, in up to 250 characters",
};
const unreadable = (error: z.ZodError) => {
  const wanted = [...new Set(error.issues.map(issue => fields[String(issue.path[0])]).filter(Boolean))];
  return wanted.length ? `Maintenance needs ${wanted.join("; ")}.` : "The maintenance request is not in the expected form.";
};
const automationSchema = z.object({ autoStart: z.boolean(), autoComplete: z.boolean() }).strict();
const windowSchema = maintenanceSchema.pick({ startsAt: true, endsAt: true, autoStart: true, autoComplete: true, social: true }).extend({ title: maintenanceSchema.shape.title.optional(), affectedAudience: wordingField.optional(), customerImpact: wordingField.optional() }).superRefine((input, context) => {
  if ((input.affectedAudience === undefined) !== (input.customerImpact === undefined)) context.addIssue({ code: "custom", message: "Provide both maintenance wording statements together." });
});

export function registerMaintenanceRoutes(app: Hono<AppEnv>, service: MaintenanceService) {
  app.get("/api/app/maintenance/automation", async context => context.json({ automation: await service.getAutomationDefault() }));
  app.put("/api/app/maintenance/automation", async context => {
    const input = automationSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) return context.json({ error: "Both maintenance automation choices must be true or false." },400);
    return context.json({ automation: await service.saveAutomationDefault(input.data) });
  });
  app.get("/api/app/maintenance", async (context) => {
    const [maintenance, automation, reminderChannels] = await Promise.all([
      service.list(), service.getAutomationDefault(), service.listReminderChannels(),
    ]);
    return context.json({ maintenance, automation, reminderChannels });
  });
  app.post("/api/app/maintenance/preview", async context => {
    context.header("Cache-Control", "no-store");
    const input = maintenanceSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) return context.json({ error: unreadable(input.error) }, 400);
    try { return context.json({ preview: await service.previewScheduled(input.data) }); }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Maintenance notice could not be previewed." }, cause instanceof UnknownStatusPageError ? 400 : 409); }
  });
  app.post("/api/app/maintenance", async (context) => {
    const input = maintenanceSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) return context.json({ error: unreadable(input.error) }, 400);
    try {
      const maintenance = await service.create(input.data, context.get("operator").id);
      context.executionCtx.waitUntil(service.refreshPublic());
      return context.json({ maintenance }, 201);
    }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Maintenance could not be scheduled." }, cause instanceof UnknownStatusPageError ? 400 : 409); }
  });
  app.put("/api/app/maintenance/:maintenanceId/window", async (context) => {
    const input = windowSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) return context.json({ error: "A valid maintenance window is required." }, 400);
    try {
      const maintenance = await service.reschedule(context.req.param("maintenanceId"), input.data, context.get("operator").id);
      if (maintenance) context.executionCtx.waitUntil(service.refreshPublic());
      return maintenance ? context.json({ maintenance, titleWarning: await service.titleWarning(maintenance) }) : context.json({ error: "Maintenance not found." }, 404);
    }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Maintenance could not be rescheduled." }, 409); }
  });
  app.post("/api/app/maintenance/:maintenanceId/reinstate", async context => {
    const input = maintenanceSchema.pick({ startsAt: true, endsAt: true }).extend({ title: maintenanceSchema.shape.title.optional() }).safeParse(await context.req.json().catch(() => null));
    if (!input.success) return context.json({ error: "Choose a valid start and end time." }, 400);
    try {
      const maintenance = await service.reinstate(context.req.param("maintenanceId"), input.data, context.get("operator").id);
      if (maintenance) context.executionCtx.waitUntil(service.refreshPublic());
      return maintenance ? context.json({ maintenance, titleWarning: await service.titleWarning(maintenance) }) : context.json({ error: "Maintenance not found." }, 404);
    } catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Maintenance could not be reinstated." }, 409); }
  });
  app.post("/api/app/maintenance/:maintenanceId/cancel", async (context) => {
    const input = z.object({ reason: z.string().trim().max(1000).optional() }).strict().safeParse(await context.req.json().catch(() => ({})));
    if (!input.success) return context.json({ error: "Keep the cancellation reason within 1,000 characters." }, 400);
    try {
      const maintenance = await service.cancel(context.req.param("maintenanceId"), context.get("operator").id, input.data.reason);
      if (maintenance) context.executionCtx.waitUntil(service.refreshPublic());
      return maintenance ? context.json({ maintenance }) : context.json({ error: "Maintenance not found." }, 404);
    }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Maintenance could not be cancelled." }, 409); }
  });
  app.post("/api/app/maintenance/:maintenanceId/start", async context => {
    try {
      const maintenance = await service.start(context.req.param("maintenanceId"),context.get("operator").id);
      return maintenance ? context.json({maintenance}) : context.json({error:"Maintenance not found."},404);
    } catch (cause) { return context.json({error:cause instanceof Error ? cause.message : "Maintenance could not be started."},409); }
  });
  app.post("/api/app/maintenance/:maintenanceId/texts", async context => {
    try {
      const maintenance = await service.includeTextCustomers(context.req.param("maintenanceId"), context.get("operator").id);
      return maintenance ? context.json({ maintenance }) : context.json({ error: "Maintenance not found." }, 404);
    } catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "The text messages could not be sent." }, 409); }
  });
  app.post("/api/app/maintenance/:maintenanceId/complete", async (context) => {
    try {
      const maintenance = await service.complete(context.req.param("maintenanceId"), context.get("operator").id);
      if (maintenance) context.executionCtx.waitUntil(service.finishCompletion(maintenance.id, context.get("operator").id));
      return maintenance ? context.json({ maintenance }) : context.json({ error: "Maintenance not found." }, 404);
    }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Maintenance could not be completed." }, 409); }
  });
  app.post("/api/app/maintenance/:maintenanceId/close-silently", async context => {
    try {
      const maintenance = await service.closeSilently(context.req.param("maintenanceId"), context.get("operator").id);
      return maintenance ? context.json({ maintenance }) : context.json({ error: "Maintenance not found." }, 404);
    } catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Maintenance could not be closed." }, 409); }
  });
}
