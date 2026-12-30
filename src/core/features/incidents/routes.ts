import { templateSchema, templateUpdateSchema } from "./template-schema";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { pagePathsSchema, UnknownStatusPageError } from "../page-settings/page-selection";

import type { AppEnv } from "../../app/types";
import { INCIDENT_CLAIM_STATES } from "../../shared/incident-component-changes";
import { COMPONENT_STATES, INCIDENT_LIFECYCLES } from "../../shared/domain";
import { ulidSchema } from "../../shared/ids";
import { incidentDraftSchema, incidentFirstUpdateSchema, publishedUpdateWordingSchema } from "../../shared/schemas";
import { InvalidIncidentUpdateError, type IncidentsService } from "./service";
import { RecoveryCheckError } from "../brief/recovery-check";
import { draftFromIncident } from "./draft";
import { publicationProof } from "./publication-proof";
import { publicationPending } from "./publication-status";

const incidentCursorSchema = z.string().max(100).transform(value => {
  const [openedAt, id, ...extra] = value.split("|");
  return extra.length ? null : { openedAt, id };
}).pipe(z.object({ openedAt: z.iso.datetime(), id: ulidSchema }));
const incidentQuerySchema = z.object({
  lifecycle: z.enum(INCIDENT_LIFECYCLES).optional(),
  group: z.enum(["active", "resolved"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: incidentCursorSchema.optional(),
}).strict().refine(query => !query.group || !query.lifecycle, "Choose a lifecycle or a group.");
const publishSchema = z.object({ pagePaths: pagePathsSchema.optional(), channels: z.array(z.enum(["email", "webhook", "chat", "sms", "social"])).max(5).transform((channels) => [...new Set(channels)]), publishedAt: z.iso.datetime().optional(), componentStates: z.record(ulidSchema, z.enum(INCIDENT_CLAIM_STATES)).optional(), overrideReason: z.string().trim().max(1_000).optional() }).strict();
const scheduleSchema = z.object({ pagePaths: pagePathsSchema.optional(), publishAt: z.iso.datetime(), channels: z.array(z.enum(["email", "webhook", "chat", "sms", "social"])).max(5).transform((channels) => [...new Set(channels)]) }).strict();
const deleteSchema = z.object({ reason: z.string().trim().min(1).max(1_000) }).strict();
const attachedComponentSchema = z.object({ componentId: ulidSchema, state: z.enum(COMPONENT_STATES), relationship: z.enum(["Primary", "Dependent"]).default("Primary") }).strict();
const componentChangeSchema = z.discriminatedUnion("action", [
  attachedComponentSchema.extend({ action: z.literal("attach") }).strict(),
  z.object({ action: z.literal("detach"), componentId: ulidSchema }).strict(),
]);
const createIncidentSchema = z.object({ pagePaths: pagePathsSchema.optional(), title: z.string().trim().min(1).max(250), openedAt: z.iso.datetime().optional(), components: z.array(z.object({ componentId: ulidSchema, state: z.enum(COMPONENT_STATES), relationship: z.enum(["Primary", "Dependent"]).default("Primary") }).strict()).min(1).max(100), update: incidentFirstUpdateSchema.optional() }).strict();
const newIncidentPreviewSchema = z.object({ title: z.string().trim().max(250), components: z.array(z.object({ componentId: ulidSchema, state: z.enum(INCIDENT_CLAIM_STATES) }).strict()).max(100), update: incidentFirstUpdateSchema }).strict();
const correctionSchema = z.object({ updateId: ulidSchema }).strict();
const internalNoteSchema = z.object({ body: z.string().trim().min(1).max(5_000) }).strict();

function incidentIdFrom(context: Context<AppEnv>) {
  return ulidSchema.safeParse(context.req.param("incidentId"));
}

export function registerIncidentRoutes(app: Hono<AppEnv>, service: IncidentsService, options: { hasChatChannels?: () => Promise<boolean>; wordingChecks?: () => Promise<{ blockedTerms: string[]; friendlyLength: number }> } = {}) {
  app.get("/api/app/incidents/:incidentId/recovery-check", async (context) => {
    const incidentId = incidentIdFrom(context);
    if (!incidentId.success) return context.json({ error: "Invalid incident identifier." }, 400);
    const recovery = await service.recoveryCheck(incidentId.data);
    return recovery ? context.json({ recovery }) : context.json({ error: "Incident not found." }, 404);
  });
  app.get("/api/app/incident-templates", async (context) => context.json({ templates: await service.listTemplates() }));
  app.post("/api/app/incident-templates", async (context) => {
    const input = templateSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) return context.json({ error: input.error.issues.every(issue => issue.path[0] === "nextUpdateOffsetMinutes") ? "Set the time of the next update first: a template needs one." : "A complete template and at least one affected component are required." }, 400);
    try { return context.json({ template: await service.saveTemplate(input.data, context.get("operator").id) }, 201); }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Template could not be saved." }, 409); }
  });
  app.put("/api/app/incident-templates/:templateId", async (context) => {
    const templateId = ulidSchema.safeParse(context.req.param("templateId"));
    const input = templateUpdateSchema.safeParse(await context.req.json().catch(() => null));
    if (!templateId.success || !input.success) return context.json({ error: "Valid template fields within their limits are required.", ...(!input.success ? { issues: input.error.issues } : {}) }, 400);
    try {
      const template = await service.updateTemplate(templateId.data, input.data, context.get("operator").id);
      return template ? context.json({ template }) : context.json({ error: "Template not found." }, 404);
    } catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Template could not be updated." }, 409); }
  });
  app.post("/api/app/incidents", async (context) => {
    const input = createIncidentSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) return context.json({ error: "An incident title and one or more affected components are required." }, 400);
    try { return context.json({ incident: await service.create(input.data, context.get("operator").id) }, 201); }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Incident could not be created." }, cause instanceof UnknownStatusPageError ? 400 : 409); }
  });
  app.post("/api/app/incidents/preview", async (context) => {
    const input = newIncidentPreviewSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) return context.json({ error: "Invalid new incident.", issues: input.error.issues }, 400);
    try { return context.json({ preview: await service.previewNew(input.data) }); }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "The new incident could not be previewed." }, 409); }
  });
  app.get("/api/app/incidents/:incidentId/owner/operators", async (context) => {
    const id = incidentIdFrom(context);
    if (!id.success) return context.json({ error: "Invalid incident identifier." }, 400);
    if (!(await service.get(id.data))) return context.json({ error: "Incident not found." }, 404);
    return context.json({ operators: await service.communicationOwners.activeOperators() });
  });
  for (const method of ["take-over", "reassign"] as const) {
    app.on(method === "take-over" ? "POST" : "PUT", `/api/app/incidents/:incidentId/owner${method === "take-over" ? "/take-over" : ""}`, async (context) => {
      const id = incidentIdFrom(context);
      const actor = context.get("operator").id;
      const input = method === "take-over" ? { success: true as const, data: { operatorId: actor } } : z.object({ operatorId: z.union([z.uuid(), ulidSchema]) }).strict().safeParse(await context.req.json().catch(() => null));
      if (!id.success || !input.success) return context.json({ error: "Choose an active operator." }, 400);
      const result = await service.communicationOwners.assign(id.data, input.data.operatorId, actor);
      if (result === "resolved") return context.json({ error: "A resolved incident cannot change communication owner." }, 409);
      if (result !== "ok") return context.json({ error: result === "missing" ? "Incident not found." : "Active operator not found." }, 404);
      return context.json(await service.communicationOwners.get(id.data));
    });
  }

  app.get("/api/app/incidents", async (context) => {
    const parsed = incidentQuerySchema.safeParse(context.req.query());
    if (!parsed.success) return context.json({ error: "Invalid incident query.", issues: parsed.error.issues }, 400);
    return context.json(await service.listPage(parsed.data));
  });

  app.get("/api/app/incidents/:incidentId", async (context) => {
    const incidentId = incidentIdFrom(context);
    if (!incidentId.success) return context.json({ error: "Invalid incident identifier.", issues: incidentId.error.issues }, 400);
    const incident = await service.get(incidentId.data);
    if (!incident) return context.json({ error: "Incident not found." }, 404);
    const [hasChatChannels, rendering, wordingChecks] = await Promise.all([
      options.hasChatChannels ? options.hasChatChannels() : false,
      service.preview(incident.id, draftFromIncident(incident)).then(preview => ({ preview, previewError: null as string | null })).catch(cause => ({ preview: null, previewError: cause instanceof Error ? cause.message : "The draft could not be previewed." })),
      options.wordingChecks?.(),
    ]);
    return context.json({ incident, hasChatChannels, ...rendering, wordingChecks });
  });

  app.post("/api/app/incidents/:incidentId/components/preview", async (context) => {
    const incidentId = incidentIdFrom(context); const input = componentChangeSchema.safeParse(await context.req.json().catch(() => null));
    if (!incidentId.success || !input.success) return context.json({ error: "A valid component change is required." }, 400);
    try { return context.json({ preview: await service.previewComponentChange(incidentId.data, input.data) }); }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Component change could not be previewed." }, 409); }
  });

  app.post("/api/app/incidents/:incidentId/components", async (context) => {
    const incidentId = incidentIdFrom(context); const input = attachedComponentSchema.safeParse(await context.req.json().catch(() => null));
    if (!incidentId.success || !input.success) return context.json({ error: "A valid component, claim state and relationship are required." }, 400);
    try { await service.attachComponent(incidentId.data, input.data, context.get("operator").id); return context.json({ attached: true }, 201); }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Component could not be attached." }, 409); }
  });
  app.delete("/api/app/incidents/:incidentId/components/:componentId", async (context) => {
    const incidentId = incidentIdFrom(context); const componentId = ulidSchema.safeParse(context.req.param("componentId"));
    if (!incidentId.success || !componentId.success) return context.json({ error: "Invalid incident or component identifier." }, 400);
    try { await service.detachComponent(incidentId.data, componentId.data, context.get("operator").id); return context.json({ detached: true }); }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Component could not be detached." }, 409); }
  });

  // Mutating a draft always refers to the exact acknowledged version. Old
  // browser builds must reload rather than bypass the concurrency protocol.
  app.use("/api/app/incidents/:incidentId/*", async (context, next) => {
    const path = context.req.path.replace(/^\/api\/app\/incidents\/[^/]+/, "");
    const guarded = (context.req.method === "PUT" && path === "/draft") ||
      (context.req.method === "POST" && (/^\/(?:publish|draft\/(?:schedule|review|correction))$/.test(path) || /^\/templates\/[^/]+\/apply$/.test(path)));
    if (guarded) {
      const version = context.req.header("If-Match");
      if (!version) return context.json({ error: "Reload the incident before changing its draft; a saved draft version is required." }, 428);
      if (!/^(?:[0-9A-HJKMNP-TV-Z]{26}|-):\d+$/.test(version)) return context.json({ error: "Invalid draft version." }, 400);
    }
    await next();
  });

  app.put("/api/app/incidents/:incidentId/draft", async (context) => {
    const incidentId = incidentIdFrom(context);
    if (!incidentId.success) return context.json({ error: "Invalid incident identifier.", issues: incidentId.error.issues }, 400);
    const parsed = incidentDraftSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return context.json({ error: "Invalid incident draft.", issues: parsed.error.issues }, 400);
    try {
      const expectedVersion = context.req.header("If-Match")!;
      const requestedId = context.req.header("X-Draft-Id");
      if (requestedId !== undefined && (!ulidSchema.safeParse(requestedId).success || requestedId === expectedVersion.split(":")[0])) return context.json({ error: "A new draft identifier is required." }, 400);
      const draft = await service.saveDraft(incidentId.data, parsed.data, context.get("operator").id, expectedVersion, requestedId);
      return draft ? context.json({ draft }) : context.json({ error: "Incident not found." }, 404);
    } catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "The draft could not be saved." }, 409); }
  });

  app.post("/api/app/incidents/:incidentId/draft/preview", async (context) => {
    const incidentId = incidentIdFrom(context);
    if (!incidentId.success) return context.json({ error: "Invalid incident identifier.", issues: incidentId.error.issues }, 400);
    const parsed = incidentDraftSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return context.json({ error: "Invalid incident draft.", issues: parsed.error.issues }, 400);
    const publishedAt = z.iso.datetime().optional().safeParse(context.req.query("publishedAt"));
    if (!publishedAt.success) return context.json({ error: "Invalid publication time.", issues: publishedAt.error.issues }, 400);
    try {
      const preview = await service.preview(incidentId.data, parsed.data, publishedAt.data);
      return preview ? context.json({ preview }) : context.json({ error: "Incident not found." }, 404);
    } catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Component changes could not be previewed." }, 409); }
  });

  app.post("/api/app/incidents/:incidentId/publish", async (context) => {
    const incidentId = incidentIdFrom(context); const parsed = publishSchema.safeParse(await context.req.json().catch(() => null));
    if (!incidentId.success || !parsed.success) return context.json({ error: "Invalid publication request." }, 400);
    try {
      const committed = await service.publishForApp(incidentId.data, context.get("operator").id, { ...parsed.data, expectedVersion: context.req.header("If-Match")! });
      if (!committed) return context.json({ error: "A saved draft is required." }, 409);
      const { update, reference, targets } = committed;
      context.executionCtx.waitUntil(service.finishPublication(update, targets.some(page => page.path === "public")));
      const expiresAt = Date.now() + 5 * 60_000;
      const pages = await Promise.all(targets.map(async target => ({
        ...target,
        proof: await publicationProof(context.env.SESSION_SECRET, reference, update.id, target, expiresAt),
      })));
      context.header("Cache-Control", "no-store");
      return context.json({ update, publication: { ...publicationPending, receipt: { pages, updateId: update.id, expiresAt } } });
    } catch (cause) {
      if (cause instanceof RecoveryCheckError) return context.json({ error: cause.message, recovery: cause.recovery }, 409);
      return context.json({ error: cause instanceof Error ? cause.message : "The update could not be published." }, cause instanceof InvalidIncidentUpdateError || cause instanceof UnknownStatusPageError ? 400 : 409);
    }
  });

  app.post("/api/app/incidents/:incidentId/draft/schedule", async (context) => {
    const incidentId = incidentIdFrom(context); const parsed = scheduleSchema.safeParse(await context.req.json().catch(() => null));
    if (!incidentId.success || !parsed.success) return context.json({ error: "Invalid scheduled publish request." }, 400);
    try { const draft = await service.schedule(incidentId.data, context.get("operator").id, parsed.data.publishAt, parsed.data.channels, context.req.header("If-Match")!, parsed.data.pagePaths); return draft ? context.json({ draft }, 202) : context.json({ error: "A saved draft is required." }, 409); }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "The update could not be scheduled." }, cause instanceof UnknownStatusPageError ? 400 : 409); }
  });

  app.post("/api/app/incidents/:incidentId/draft/review", async (context) => {
    const incidentId = incidentIdFrom(context);
    if (!incidentId.success) return context.json({ error: "Invalid incident identifier." }, 400);
    return (await service.review(incidentId.data, context.get("operator").id, context.req.header("If-Match")!)) ? context.json({ reviewed: true }) : context.json({ error: "A different operator must review a saved draft." }, 409);
  });

  app.patch("/api/app/incidents/:incidentId/updates/:updateId", async (context) => {
    const incidentId = incidentIdFrom(context);
    const updateId = ulidSchema.safeParse(context.req.param("updateId"));
    const version = z.iso.datetime().safeParse(context.req.header("If-Match")?.match(/^"([^"]+)"$/)?.[1]);
    const input = publishedUpdateWordingSchema.safeParse(await context.req.json().catch(() => null));
    if (!incidentId.success || !updateId.success || !input.success) {
      return context.json({ error: "Choose a published update and provide valid wording.", ...(!input.success ? { issues: input.error.issues } : {}) }, 400);
    }
    if (!version.success) return context.json({ error: "Provide the update's quoted updatedAt value in If-Match." }, 428);
    const result = await service.rewordUpdate(incidentId.data, updateId.data, version.data, input.data, context.get("operator").id);
    if (result.status === "missing") return context.json({ error: "Published update not found." }, 404);
    if (result.status === "stale") return context.json({ error: "This update changed. Reopen the editor to get the current wording." }, 412);
    if (result.changed) context.executionCtx.waitUntil(service.finishReword());
    context.header("Cache-Control", "no-store");
    return context.json({ update: result.update });
  });

  app.post("/api/app/incidents/:incidentId/texts", async (context) => {
    const incidentId = incidentIdFrom(context); const input = z.object({ updateId: ulidSchema }).strict().safeParse(await context.req.json().catch(() => null));
    if (!incidentId.success || !input.success) return context.json({ error: "A published update from this incident is required." }, 400);
    return await service.textLatestUpdate(incidentId.data, input.data.updateId, context.get("operator").id) ? context.json({ sent: true })
      : context.json({ error: "Only the latest update can be texted to them, once. Refresh and try again." }, 409);
  });

  app.post("/api/app/incidents/:incidentId/draft/correction", async (context) => {
    const incidentId = incidentIdFrom(context); const input = correctionSchema.safeParse(await context.req.json().catch(() => null));
    if (!incidentId.success || !input.success) return context.json({ error: "A published update from this incident is required." }, 400);
    return (await service.markCorrection(incidentId.data, input.data.updateId, context.req.header("If-Match")!)) ? context.json({ marked: true }) : context.json({ error: "Draft or published update not found." }, 409);
  });

  app.post("/api/app/incidents/:incidentId/internal-notes", async (context) => {
    const incidentId = incidentIdFrom(context); const input = internalNoteSchema.safeParse(await context.req.json().catch(() => null));
    if (!incidentId.success || !input.success) return context.json({ error: "An internal note is required." }, 400);
    try { return (await service.addInternalNote(incidentId.data, input.data.body, context.get("operator").id)) ? context.json({ created: true }, 201) : context.json({ error: "Incident not found." }, 404); }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Internal note could not be saved." }, 400); }
  });

  app.post("/api/app/incidents/:incidentId/templates/:templateId/apply", async (context) => {
    const incidentId = incidentIdFrom(context); const templateId = ulidSchema.safeParse(context.req.param("templateId"));
    if (!incidentId.success || !templateId.success) return context.json({ error: "Invalid incident or template identifier." }, 400);
    try {
      const applied = await service.applyTemplate(incidentId.data, templateId.data, context.get("operator").id, context.req.header("If-Match")!);
      if (!applied) return context.json({ error: "Incident or template not found." }, 404);
      const channels = applied.template.shouldSendNotifications === null ? undefined : applied.template.shouldSendNotifications
        ? ["email", "webhook", ...(await options.hasChatChannels?.() ? ["chat"] : [])] : [];
      return context.json({ ...applied, ...(channels === undefined ? {} : { channels }) });
    }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "Template could not be applied." }, 409); }
  });

  app.delete("/api/app/incidents/:incidentId", async (context) => {
    const incidentId = incidentIdFrom(context); const parsed = deleteSchema.safeParse(await context.req.json().catch(() => null));
    if (!incidentId.success || !parsed.success) return context.json({ error: "A deletion reason is required." }, 400);
    try {
      const operatorId = context.get("operator").id;
      const deletedAt = await service.delete(incidentId.data, parsed.data.reason, operatorId);
      if (deletedAt) context.executionCtx.waitUntil(service.finishDeletion(incidentId.data, operatorId, deletedAt));
      return deletedAt ? context.json({ deleted: true }) : context.json({ error: "Incident not found." }, 404);
    }
    catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "The incident could not be deleted." }, 409); }
  });
}
