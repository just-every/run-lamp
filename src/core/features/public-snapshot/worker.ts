import type { BackgroundJob, QueueResult } from "../../app/queue-job";
import type { AppBindings } from "../../app/types";
import { operatorRequestObject, publicationObject } from "../../app/operator-request-path";
import { SnapshotCache as RetainedReplica } from "../../platform/blobs/snapshot-cache";
import { isPublicSnapshotRead, publicSnapshotObject, publicSubscribeObject, publicAssetTrafficObject } from "./publication-request-path";
import { answerStoredPublicArtifact } from "./home";
import { createTrafficStorage } from "../traffic-alerts/storage";
import { subscriberSenderIdentity } from "../../platform/mail/subscriber-sender-identity";

type SubscribeBindings = Pick<AppBindings, "SUBSCRIBER_TOKEN_SECRET" | "TURNSTILE_SITE_KEY" | "TURNSTILE_SECRET_KEY">
  & { MAIL_RECIPIENTS: "owner"; senderIdentity: string };

/** Publication writes, sign-in, console requests, background builds and retained replicas
 * have separate named instances in the installed namespace. Only replicas use
 * its SQLite storage. */
export class SnapshotCache extends RetainedReplica<AppBindings> {
  async runJob(job: BackgroundJob): Promise<QueueResult> {
    const { runQueueJob } = await import("../../app/queue-job");
    return runQueueJob(this.env, job);
  }

  async countPublicAssetRead(now: number) {
    if (!this.ctx.id.equals(this.env.SNAPSHOT_CACHE.idFromName(publicAssetTrafficObject))) throw new Error("Invalid public asset counter.");
    await createTrafficStorage(this.env.SNAPSHOTS).increment("asset", now);
  }

  async subscribe(request: Request, pageBindings: SubscribeBindings) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/subscribe"
      || url.hostname !== this.env.LAMP_PAGE_HOST.trim().toLowerCase()
      || !this.ctx.id.equals(this.env.SNAPSHOT_CACHE.idFromName(publicSubscribeObject))) {
      return new Response("Not found.", { status: 404 });
    }
    if (pageBindings.senderIdentity !== await subscriberSenderIdentity(this.env)) {
      await request.body?.cancel();
      return new Response("Email subscriptions are unavailable while the sender configuration changes.", {
        status: 409, headers: { "Cache-Control": "no-store" },
      });
    }
    // Split installations can retain different signing keys on their two
    // Workers. Use the same key as the public form and subscriber link pages.
    const { SUBSCRIBER_TOKEN_SECRET, TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY } = pageBindings;
    const bindings = { ...this.env, SUBSCRIBER_TOKEN_SECRET, TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY };
    const execution = { waitUntil: promise => this.ctx.waitUntil(promise) } as ExecutionContext;
    const { fetchApplication } = await import("../../../server-fetch");
    const response = await fetchApplication(request, bindings, execution, url, "page");
    if (!request.bodyUsed && !request.body?.locked) await request.body?.cancel();
    return response;
  }

  async fetch(request: Request) {
    const url = new URL(request.url);
    if (url.hostname === "snapshot.internal") return super.fetch(request);
    const pageHost = url.hostname === this.env.LAMP_PAGE_HOST.trim().toLowerCase();
    const storedHome = pageHost && url.pathname === "/" && (request.method === "GET" || request.method === "HEAD");
    const page = storedHome || (pageHost && isPublicSnapshotRead(request.method, url.pathname));
    const object = page ? publicSnapshotObject
      : url.hostname === this.env.LAMP_APP_HOST.trim().toLowerCase()
        ? operatorRequestObject(request.method, url.pathname, this.env)
        : undefined;
    if (!object || !this.ctx.id.equals(this.env.SNAPSHOT_CACHE.idFromName(object))) {
      return new Response("Not found.", { status: 404 });
    }
    const execution = { waitUntil: promise => this.ctx.waitUntil(promise) } as ExecutionContext;
    if (storedHome) return answerStoredPublicArtifact(request, this.env, execution);
    const { fetchApplication } = await import("../../../server-fetch");
    const response = await fetchApplication(request, this.env, execution, url, page ? "page" : "app", {
      queuePublication: object === publicationObject && !this.env.RER_PREVIEW_OWNER_SIGNIN,
    });
    // An early auth refusal may leave a proxied request body unread. Close
    // that stream before the response so the Worker can return the refusal.
    if (!request.bodyUsed && !request.body?.locked) await request.body?.cancel();
    return response;
  }
}
