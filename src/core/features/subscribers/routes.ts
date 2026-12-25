import { registerIncidentSubscriberRoutes } from "./incident-routes";
import { formPreferences, preferencesSchema } from "./preferences";
import { SubscriberLimitError } from "./limits";
import type { Hono } from "hono";
import { z } from "zod";

import type { AppEnv } from "../../app/types";
import { productMailOff } from "../../app/mail";
import { MailUnavailableError } from "../../platform/mail";
import { isUncertain } from "../../shared/lost-answer";
import type { PublicWriteRateLimiter } from "../../platform/security/rate-limiter";
import { hashOpaqueToken } from "../../platform/security/opaque-tokens";
import { bodyLimit } from "hono/body-limit";
import { ulidSchema } from "../../shared/ids";
import { applyPublicIsolationHeaders } from "../public-snapshot/headers";
import { confirmationMessage, confirmationTitle, renderSubscribeResult, renderSubscriberManagementPage, renderSubscriberTokenPage, type SubscribersService } from "./service";
import { registerSubscriberIntakeRoutes } from "./intake-routes";
import { webhookFormatSchema } from "./webhook-format";
import { answerPublicSubscribeChallenge, type createPublicSubscribeCheck } from "./public-subscribe-check";
import { emailUpdatesOff } from "./public-subscription-channels";
import type { PublicBrand } from "../public-snapshot/page-chrome";

// Mail from before a move to Lamp carries the old service's links, which say nothing here.
const unavailableLink = "<p>This link is invalid or no longer active, so nothing has changed.</p><p>If you still get our emails, use the link at the bottom of the newest one, or ask us to take you off the list.</p>";
const subscriberQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(100),
  offset: z.coerce.number().int().min(0).max(1_000_000_000).default(0),
}).strict();
const emailSchema = z.object({ email: z.email() }).strict();
const webhookSchema = z.object({ destination: z.url(), contactEmail: z.email(), componentIds: z.array(ulidSchema).max(200).default([]),webhookFormat:webhookFormatSchema.optional(), eventKinds: preferencesSchema.shape.eventKinds.optional(), minimumImpact: preferencesSchema.shape.minimumImpact.optional() }).strict();
const managementSchema=z.object({componentId:z.union([ulidSchema,z.array(ulidSchema).max(200)]).optional(),webhookFormat:webhookFormatSchema.optional(), preferencesPresent:z.literal("1").optional(), eventKind:z.union([z.enum(["incidents","maintenance","components"]),z.array(z.enum(["incidents","maintenance","components"])).max(3)]).optional(), minimumImpact:z.literal("Partially unavailable").optional()}).strict();

const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function tokenHeaders(headers: Headers) {
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Robots-Tag", "noindex");
  headers.set("Cache-Control", "no-store");
}

function tokenResponse(request: Request, body: string, status = 200) {
  const response = new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } });
  applyPublicIsolationHeaders(response.headers, new URL(request.url).origin);
  tokenHeaders(response.headers);
  return response;
}

function publicFormResponse(request: Request, title: string, message: string, status: number, brand: PublicBrand, subscribeOffered = true) {
  if (request.headers.get("Accept")?.includes("text/html")) {
    return tokenResponse(request, renderSubscriberTokenPage(title, `<p>${message}</p>${subscribeOffered ? '<p><a href="/#subscribe">Back to the subscribe form</a></p>' : ""}`, brand, undefined, subscribeOffered), status);
  }
  return new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

// Callers check the link was issued first, so an invented link never allocates a limiter row;
// the row is keyed by the link's digest, never by the bearer text itself.
async function allowedTokenRequest(context: { req: { raw: Request } }, limiter: PublicWriteRateLimiter | undefined, scope: string, token: string, brand: PublicBrand, subscribeOffered: boolean) {
  if (!limiter || await limiter.allow({ scope, subject: await hashOpaqueToken(token), limit: 30 })) return null;
  const response = publicFormResponse(context.req.raw, "Too many requests", "Too many requests for this subscription link. Try again in a minute.", 429, brand, subscribeOffered);
  tokenHeaders(response.headers);
  return response;
}

function parsedComponentIds(value: unknown) {
  const values = Array.isArray(value) ? value : value === undefined ? [] : [value];
  return values.filter((entry): entry is string => typeof entry === "string").flatMap((entry) => {
    const result = ulidSchema.safeParse(entry);
    return result.success ? [result.data] : [];
  });
}

export function registerSubscriberRoutes(app: Hono<AppEnv>, service: SubscribersService, options: { rateLimiter?: PublicWriteRateLimiter; check?: ReturnType<typeof createPublicSubscribeCheck>; prelaunch?: () => Promise<boolean>; localMail?: boolean; smsConfigured?: () => boolean; relaySubscribers?: boolean } = {}) {
  registerSubscriberIntakeRoutes(app,service,options);
  // The link pages of existing subscribers keep working before launch, but offer no way back to a form that is not there.
  const subscribeOffered = async () => !(await options.prelaunch?.());
  const full = (request: Request, brand: PublicBrand) => tokenResponse(request, renderSubscriberTokenPage("Subscriptions full", `<p>This page cannot take new subscriptions on that channel right now.</p><p>Follow the feeds for updates.</p><nav class="status-utilities" aria-label="Feeds"><a href="/feed.atom">Atom feed</a><a href="/feed.rss">RSS feed</a></nav>`, brand), 409);
  registerIncidentSubscriberRoutes(app,service,{...options,response:tokenResponse,full});
  app.get("/subscribe/challenge", context => answerPublicSubscribeChallenge(context.req.raw, context.env));
  app.post("/subscribe", bodyLimit({ maxSize: 16_384 }), async (context) => {
    const brand = await service.getPageBrand();
    const result = (title: string, message: string, status: number) => publicFormResponse(context.req.raw, title, message, status, brand);
    const unavailable = () => publicFormResponse(context.req.raw, "Email updates are off", emailUpdatesOff, 409, brand, false);
    if (context.req.header("Sec-Fetch-Site") === "cross-site") return result("Subscription unavailable", "Cross-site subscription requests are not accepted.", 403);
    // all: true keeps every ticked componentId; without it Hono keeps only the last one.
    const body = await context.req.parseBody({ all: true });
    const parsed = emailSchema.safeParse({ email: body.email });
    if (!parsed.success) return result("Check your email address", "Enter a valid email address.", 400);
    // The relay refuses subscribers until the company's domain is proved: until then this is owner-only mail.
    if (productMailOff(context.env) && !(options.relaySubscribers && await service.relayTakesSubscribers())) return unavailable();
    try {
      const componentIds = parsedComponentIds(body.componentId);
      if (options.relaySubscribers) {
        // The relay's Turnstile widget: the token goes to the relay unverified, with the confirm call.
        const checkFailed = () => result("Subscription check failed", "The subscription check didn’t finish. Go back and try again.", 403);
        const token = body["cf-turnstile-response"];
        if (typeof token !== "string" || !token || token.length > 2048) return checkFailed();
        if (await options.check?.(context.req.raw, body)) {
          const answer = await service.requestRelaySubscription(parsed.data.email, token, context.req.header("CF-Connecting-IP")?.trim() || undefined, componentIds, formPreferences(body));
          if (answer === "check_failed") return checkFailed();
          if (typeof answer === "object") {
            const hours = Math.max(1, Math.ceil(answer.retryAfterSeconds / 3600));
            return result("Too many sign-ups right now", `Too many sign-ups right now; try again in ${hours} ${hours === 1 ? "hour" : "hours"}.`, 429);
          }
          if (answer === "limited") return result("Too many requests", "This page is taking a lot of subscriptions right now. Try again in a minute.", 429);
          if (answer === "unavailable") return result("Subscriptions unavailable", "Subscriptions are unavailable right now. Try again later.", 503);
          if (answer === "off") return unavailable();
        }
      } else if (await options.check?.(context.req.raw, body)) {
        const preferences = formPreferences(body);
        // An email whose answer was lost may have arrived, so the reader is told to look for it.
        await service.requestEmailSubscription(parsed.data.email, new URL(context.req.url).origin, componentIds, preferences).catch(cause => { if (!isUncertain(cause)) throw cause; });
      }
      // Preserve the same response for active, pending and suppressed requests.
      if (!context.req.header("Accept")?.includes("text/html")) return options.localMail
        ? result("Local subscription", "No email was sent on this computer. The local owner can confirm pending subscribers in Subscribers → Delivery log.", 202)
        : result(confirmationTitle, confirmationMessage("this address"), 202);
      return tokenResponse(context.req.raw, renderSubscribeResult({ email: parsed.data.email, components: await service.componentNames(componentIds) }, brand, options.localMail), 202);
    } catch (error) {
      if (error instanceof SubscriberLimitError) return full(context.req.raw, brand);
      if (error instanceof z.ZodError) return result("Check your preferences", "Choose supported update events and an incident threshold.", 400);
      if (error instanceof MailUnavailableError) return unavailable();
      throw error;
    }
  });
  app.get("/confirm-subscription/:token", async (context) => {
    const brand = await service.getPageBrand(), offered = await subscribeOffered();
    const token = context.req.param("token") ?? "", issued = await service.issuedLink(token, "confirm");
    const limited = issued && await allowedTokenRequest(context, options.rateLimiter, "subscription-confirm", token, brand, offered);
    if (limited) return limited;
    const incident = issued ? await service.getConfirmationIncident(token) : null;
    const confirmed = issued && await service.confirm(token);
    return tokenResponse(context.req.raw, confirmed ? renderSubscriberTokenPage("Subscription confirmed", `${incident?`<p>Following ${escapeHtml(incident.reference)}</p>`:""}<p>${incident?`You'll get updates about ${escapeHtml(incident.reference)} only.`:`You'll get ${escapeHtml(brand.pageName)} updates through this subscription.`}</p><p><a href="/">See current status</a></p>`, brand, "done", offered) : renderSubscriberTokenPage("Subscription unavailable", "<p>This confirmation link is invalid or has expired.</p>", brand, undefined, offered), confirmed ? 200 : 404);
  });
  app.get("/manage/:token", async (context) => {
    const brand = await service.getPageBrand(), offered = await subscribeOffered();
    const token = context.req.param("token") ?? "", issued = await service.issuedLink(token, "manage");
    const limited = issued && await allowedTokenRequest(context, options.rateLimiter, "subscription-manage", token, brand, offered);
    if (limited) return limited;
    const managed = issued ? await service.getManagedSubscription(token) : null;
    return managed ? tokenResponse(context.req.raw, renderSubscriberManagementPage(managed, brand, offered)) : tokenResponse(context.req.raw, renderSubscriberTokenPage("Subscription unavailable", unavailableLink, brand, undefined, offered), 404);
  });
  app.post("/manage/:token", async (context) => {
    const brand = await service.getPageBrand(), offered = await subscribeOffered();
    const token = context.req.param("token") ?? "";
    if (!await service.issuedLink(token, "manage")) return tokenResponse(context.req.raw, renderSubscriberTokenPage("Subscription unavailable", unavailableLink, brand, undefined, offered), 404);
    const limited = await allowedTokenRequest(context, options.rateLimiter, "subscription-manage", token, brand, offered);
    if (limited) return limited;
    const parsed=managementSchema.safeParse(await context.req.parseBody({all:true}));
    if(!parsed.success)return tokenResponse(context.req.raw,renderSubscriberTokenPage("Subscription unavailable","<p>Choose valid components and a supported webhook format.</p>",brand,undefined,offered),400);
    const updated = await service.updateManagedSelection(token, parsedComponentIds(parsed.data.componentId),parsed.data.webhookFormat,formPreferences(parsed.data));
    return updated ? tokenResponse(context.req.raw, renderSubscriberTokenPage("Subscription updated", "<p>Your selection is saved.</p><p><a href=\"/\">See current status</a></p>", brand, "done", offered)) : tokenResponse(context.req.raw, renderSubscriberTokenPage("Subscription unavailable", unavailableLink, brand, undefined, offered), 404);
  });
  // server.ts sends the link in an old Statuspage mail here: <page>/?unsubscribe=<record ID>.
  app.get("/unsubscribe/statuspage/:recordId", async (context) => {
    const token = await service.statuspageUnsubscribeToken(context.req.param("recordId"));
    if (!token) return tokenResponse(context.req.raw, renderSubscriberTokenPage("Subscription unavailable", unavailableLink, await service.getPageBrand(), undefined, await subscribeOffered()), 404);
    const response = new Response(null, { status: 303, headers: { Location: `/unsubscribe/${token}` } });
    tokenHeaders(response.headers);
    return response;
  });
  app.get("/unsubscribe/:token", async (context) => {
    const brand = await service.getPageBrand(), offered = await subscribeOffered();
    const token = context.req.param("token") ?? "";
    if (!await service.issuedLink(token, "unsubscribe")) return tokenResponse(context.req.raw, renderSubscriberTokenPage("Subscription unavailable", unavailableLink, brand, undefined, offered), 404);
    const limited = await allowedTokenRequest(context, options.rateLimiter, "subscription-unsubscribe", token, brand, offered);
    return limited ?? tokenResponse(context.req.raw, renderSubscriberTokenPage("Unsubscribe", "<form method=\"post\"><input type=\"hidden\" name=\"action\" value=\"unsubscribe\"><button type=\"submit\">Unsubscribe</button></form>", brand, undefined, offered));
  });
  app.post("/unsubscribe/:token", async (context) => {
    const brand = await service.getPageBrand(), offered = await subscribeOffered();
    const token = context.req.param("token") ?? "", issued = await service.issuedLink(token, "unsubscribe");
    const limited = issued && await allowedTokenRequest(context, options.rateLimiter, "subscription-unsubscribe", token, brand, offered);
    if (limited) return limited;
    const form = await context.req.parseBody();
    const oneClick = form["List-Unsubscribe"] === "One-Click";
    const accepted = oneClick || form.action === "unsubscribe";
    const unsubscribed = issued && accepted && await service.unsubscribe(token);
    if (!oneClick && context.req.header("Accept")?.includes("text/html")) {
      return tokenResponse(context.req.raw, renderSubscriberTokenPage(unsubscribed ? "Unsubscribed" : "Subscription unavailable", unsubscribed
        ? `<p>You won't get status updates any more.</p>${offered ? '<p><a href="/#subscribe">Subscribe again</a></p>' : ""}`
        : unavailableLink, brand, undefined, offered), unsubscribed ? 200 : 404);
    }
    const response = new Response(unsubscribed ? "" : "Subscription link is invalid or no longer active.", { status: unsubscribed ? 200 : 404 });
    tokenHeaders(response.headers);
    return response;
  });

  // Only the development mail mode exposes this owner action. Production and
  // demo requests cannot enable it with a host, request body or runtime flag.
  if (options.localMail) app.post("/api/app/subscribers/:subscriberId/confirm-local", async context => {
    if (context.get("operator").role !== "owner") return context.json({ error: "Only the local owner can confirm a subscriber." }, 403);
    const id = ulidSchema.safeParse(context.req.param("subscriberId"));
    if (!id.success) return context.json({ error: "Choose a pending subscriber." }, 400);
    return await service.confirmLocally(id.data)
      ? context.json({ confirmed: true })
      : context.json({ error: "This subscriber is not pending or their confirmation has expired." }, 409);
  });

  app.get("/api/app/subscribers", async (context) => {
    const parsed = subscriberQuerySchema.safeParse(context.req.query());
    if (!parsed.success) return context.json({ error: "Invalid subscriber query.", issues: parsed.error.issues }, 400);
    const [page, capacity, confirmationEmailAvailable] = await Promise.all([
      service.listPage(parsed.data.limit, parsed.data.offset),
      service.getLimits(),
      service.canSendConfirmationEmail(),
    ]);
    return context.json({
      subscribers: page.subscribers,
      capacity,
      localMail: options.localMail === true,
      confirmationEmailAvailable,
      smsAvailable: options.smsConfigured?.() ?? false,
      limit: parsed.data.limit,
      offset: parsed.data.offset,
      hasMore: page.hasMore,
    });
  });
  app.post("/api/app/subscribers/webhook", async (context) => {
    const parsed = webhookSchema.safeParse(await context.req.json().catch(() => null));
    if (!parsed.success) return context.json({ error: "Invalid webhook subscription.", issues: parsed.error.issues }, 400);
    try { return context.json({ subscriber: await service.createWebhookSubscription({ ...parsed.data, preferences: parsed.data.eventKinds === undefined && parsed.data.minimumImpact === undefined ? undefined : preferencesSchema.parse({ eventKinds: parsed.data.eventKinds ?? ["incidents","maintenance","components"], minimumImpact: parsed.data.minimumImpact }) }) }, 201); }
    catch (error) { return context.json({ error: error instanceof Error ? error.message : "Unable to create subscriber." }, error instanceof SubscriberLimitError ? 409 : 400); }
  });
  app.delete("/api/app/subscribers/:subscriberId", async (context) => {
    const subscriberId = ulidSchema.safeParse(context.req.param("subscriberId"));
    if (!subscriberId.success) return context.json({ error: "Expected a canonical subscriber ID." }, 400);
    return (await service.deleteSubscriber(subscriberId.data, context.get("operator").id)) ? context.body(null, 204) : context.json({ error: "Subscriber not found." }, 404);
  });
}
