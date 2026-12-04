import { version as buildVersion } from "../../../../package.json";
import { deploymentHealth } from "../../../base/deployment-health";
import type { AppBindings } from "../../app/types";
import { createSnapshotBlobStore } from "../../platform/blobs/r2";
import { createDependencyProber } from "../../platform/health";
import { createSnapshotReader, runningReleaseIdentity, PUBLIC_SNAPSHOT_RENDERER_VERSION } from "../public-snapshot/reader";
import { subscriberSenderIdentity } from "../../platform/mail/subscriber-sender-identity";
import { createRelayReadinessRepository } from "../subscribers/relay-readiness.repository";
import { createHealthRepository, publicSnapshotWork } from "./repository";
import { observeSchema } from "./schema-observation";
import { createHealthService, type HealthService } from "./service";

export function healthServiceFor(bindings: AppBindings) {
  return createHealthService(createHealthRepository(bindings.DB), createDependencyProber(bindings.SNAPSHOTS, bindings.JOBS), async () => {
    const [pointer, work] = await Promise.all([
      createSnapshotReader(createSnapshotBlobStore(bindings)).readPointer(),
      publicSnapshotWork(bindings.DB),
    ]);
    const release = runningReleaseIdentity(bindings);
    if (pointer && !work?.pending && pointer.rendererVersion === PUBLIC_SNAPSHOT_RENDERER_VERSION
      && (!release || pointer.releaseIdentity === release)) return true;
    if (!pointer && !work?.configured) return false;
    await bindings.JOBS.send({ type: "public-snapshot-publish" });
    return true;
  });
}

export type HealthBindings = Pick<AppBindings, "RER_DEPLOY_SOURCE" | "RER_DEPLOY_FINGERPRINT" | "RER_DEPLOY_VERSION" | "RER_VERSION">
  & Partial<Pick<AppBindings, "DB" | "MAIL_RECIPIENTS" | "MAIL_FROM" | "MAIL_PROVIDER" | "MAIL_API_KEY" | "MAIL_RELAY_URL" | "MAIL_SUBSCRIBE_SITE_KEY">>;

async function subscriberMail(bindings: HealthBindings) {
  if (bindings.MAIL_RECIPIENTS !== "subscribers") return {};
  const configured = bindings.MAIL_FROM && bindings.MAIL_PROVIDER === "rer" && bindings.MAIL_API_KEY && bindings.MAIL_RELAY_URL && bindings.MAIL_SUBSCRIBE_SITE_KEY?.trim();
  const state = bindings.DB && configured ? await createRelayReadinessRepository(bindings.DB).state(await subscriberSenderIdentity(bindings)).catch(() => "unknown") : "unknown";
  return { subscriberMail: state === "proved" ? "relay-ready" : state === "unproved" ? "relay-waiting" : "relay-unknown" };
}

export async function withWorkerHealthIdentity(response: Response, bindings: HealthBindings) {
  // A Durable Object serving the preceding upload can still report that upload's sender and release.
  const { subscriberMail: _oldMail, ...health } = await response.json<{ subscriberMail?: string }>();
  return Response.json({
    ...health,
    buildVersion,
    ...(response.ok ? { ...deploymentHealth(bindings), ...await subscriberMail(bindings) } : {}),
  }, response);
}

export async function probeWorkerHealth(bindings: HealthBindings, execution: Pick<ExecutionContext, "waitUntil">, service: HealthService = healthServiceFor(bindings as AppBindings)) {
  const [health, schemaObservation] = await Promise.all([service.check(), observeSchema(bindings.DB)]);
  if (health.status === "ok") execution.waitUntil(service.publish());
  const ageMs = Math.max(0, Date.now() - Date.parse(schemaObservation.observedAt));
  return Response.json({ ...health, schemaObservation: { ...schemaObservation, ageMs } }, {
    status: health.status === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function answerHealth(bindings: HealthBindings, execution: Pick<ExecutionContext, "waitUntil">, service?: HealthService) {
  return withWorkerHealthIdentity(await probeWorkerHealth(bindings, execution, service), bindings);
}
