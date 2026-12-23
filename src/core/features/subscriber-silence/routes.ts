import type { Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../app/types";
import { PRELAUNCH_BLOCKED_GETS, PRELAUNCH_BLOCKED_POSTS } from "../prelaunch/policy";
import { updatesPaused } from "../subscribers/public-subscription-channels";
import { subscribersSilent } from "./repository";
import type { SubscriberSilenceService } from "./service";

const settingsSchema = z.object({ silent: z.boolean() }).strict();

/** The doors behind sign-in or a token that ask somebody to confirm, or send a waiting notice again. */
const SENDING_POSTS = [
  "/api/app/subscribers", "/api/app/subscribers/webhook", "/api/app/subscribers/import/:batchId/send-invitations",
  "/api/app/page-data/confirmations", "/api/app/overview/follow-ups/retry",
  "/api/v1/subscribers", "/api/v1/incidents/:incidentId/subscribers", "/v1/pages/:pageId/incidents/:incidentId/subscribers",
] as const;

/** While the switch is on nobody can subscribe either: the confirmation would be a message. Registered ahead of
 * every route it guards; confirm, manage and unsubscribe links go on working, and an import still brings people in. */
export function registerSubscriberSilenceGate(app: Hono<AppEnv>, binding: D1Database) {
  const visitors: MiddlewareHandler<AppEnv> = async (context, next) => {
    if (!await subscribersSilent(binding)) return next();
    const wantsHtml = context.req.header("Accept")?.includes("text/html");
    return new Response(wantsHtml ? `<!doctype html><meta charset="utf-8"><title>No updates are sent</title><p>${updatesPaused}</p>` : updatesPaused, {
      status: 503, headers: { "Content-Type": wantsHtml ? "text/html; charset=utf-8" : "text/plain; charset=utf-8", "Cache-Control": "no-store", "Retry-After": "3600" },
    });
  };
  for (const path of PRELAUNCH_BLOCKED_POSTS) app.post(path, visitors);
  for (const path of [...PRELAUNCH_BLOCKED_GETS, "/subscribe/teams/guide"]) app.get(path, visitors);
}

/** Registered behind the operator check, ahead of the doors it closes. */
export function registerSubscriberSilenceRoutes(app: Hono<AppEnv>, service: SubscriberSilenceService) {
  for (const path of SENDING_POSTS) app.post(path, async (context, next) => {
    if (!await service.silent()) return next();
    return context.json({ error: "“Send nothing to subscribers” is on in Settings, so nothing was sent and nobody was added. Turn it off first." }, 409);
  });
  app.get("/api/app/subscriber-silence", async context => context.json(await service.read(), 200, { "Cache-Control": "private, no-store" }));
  app.patch("/api/app/subscriber-silence", async context => {
    const input = settingsSchema.safeParse(await context.req.json().catch(() => null));
    if (!input.success) return context.json({ error: "Choose whether Lamp sends to subscribers.", issues: input.error.issues }, 400);
    const result = await service.set(input.data.silent, context.get("operator").id);
    return result ? context.json(result) : context.json({ error: "Only an active owner or admin can change this." }, 403);
  });
}
