import type { Hono } from "hono";
import type { AppEnv } from "../../app/types";
import type { PublicWriteRateLimiter } from "../../platform/security/rate-limiter";
import { ulidSchema } from "../../shared/ids";
import type { AiService } from "./service";

/** Every provider call is paid: each operator has an hourly allowance and the installation a daily one. */
const PROVIDER_CALLS_PER_OPERATOR_HOUR = 30;
const PROVIDER_CALLS_PER_INSTALLATION_DAY = 300;
const HOUR_MS = 60 * 60 * 1000;
const QUOTA_MESSAGE = "The AI suggestion allowance is used up for now. Try again later, or write the update yourself.";

export function registerAiRoutes(app: Hono<AppEnv>, service: AiService, limiter?: PublicWriteRateLimiter) {
  // The operator's allowance is reserved first, so one operator at its limit never spends the installation's.
  const allowed = async (operatorId: string) => !limiter
    || (await limiter.allow({ scope: "ai-operator", subject: operatorId, limit: PROVIDER_CALLS_PER_OPERATOR_HOUR, windowMs: HOUR_MS })
      && await limiter.allow({ scope: "ai-installation", subject: "installation", limit: PROVIDER_CALLS_PER_INSTALLATION_DAY, windowMs: 24 * HOUR_MS }));
  app.get("/api/app/ai/status", (context) => context.json({ configured: service.configured(), unavailable: service.unavailable, local: Boolean(import.meta.env?.DEV) }));
  app.post("/api/app/ai/check", async (context) => {
    if (service.configured() && !await allowed(context.get("operator").id)) return context.json({ ok: false, message: QUOTA_MESSAGE, error: QUOTA_MESSAGE }, 429);
    return context.json(await service.check());
  });
  app.post("/api/app/incidents/:incidentId/ai-suggestion", async (context) => { const id = ulidSchema.safeParse(context.req.param("incidentId")); if (!id.success) return context.json({ error: "Invalid incident identifier." }, 400); if (!service.configured()) return context.json({ error: "No AI provider is configured." }, 404); if (!await allowed(context.get("operator").id)) return context.json({ error: QUOTA_MESSAGE }, 429); try { const checked = await service.suggest(id.data); return checked ? context.json(checked) : context.json({ error: "Incident not found." }, 404); } catch (cause) { return context.json({ error: cause instanceof Error ? cause.message : "AI suggestion failed." }, 502); } });
}
