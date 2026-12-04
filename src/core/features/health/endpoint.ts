import { version as buildVersion } from "../../../../package.json";
import { deploymentHealth } from "../../../base/deployment-health";
import type { AppBindings } from "../../app/types";
import { createSnapshotBlobStore } from "../../platform/blobs/r2";
import { createDependencyProber } from "../../platform/health";
import { createSnapshotReader, runningReleaseIdentity, PUBLIC_SNAPSHOT_RENDERER_VERSION } from "../public-snapshot/reader";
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

export type HealthBindings = Pick<AppBindings, "RER_DEPLOY_SOURCE" | "RER_DEPLOY_FINGERPRINT" | "RER_DEPLOY_VERSION" | "RER_VERSION"> & Partial<Pick<AppBindings, "DB" | "MAIL_RECIPIENTS">>;

/** With relay subscribers (MAIL_RECIPIENTS=subscribers), whether the public page takes them yet: relay-waiting until the
 * relay answers that the company's domain is proved (checked every five minutes), then relay-ready. A set-up agent reads
 * it before its subscribe, confirm and update check; other mail modes answer nothing here. */
async function subscriberMail(bindings: HealthBindings) {
  if (bindings.MAIL_RECIPIENTS !== "subscribers" || !bindings.DB) return {};
  const proved = await createRelayReadinessRepository(bindings.DB).proved().catch(() => undefined);
  return { subscriberMail: proved === undefined ? "relay-unknown" : proved ? "relay-ready" : "relay-waiting" };
}

export async function withWorkerHealthIdentity(response: Response, bindings: HealthBindings) {
  const health = await response.json<object>();
  // The Durable Object can still be serving from the preceding upload.
  return Response.json({
    ...health,
    buildVersion,
    ...(response.ok ? deploymentHealth(bindings) : {}),
  }, response);
}

export async function answerHealth(bindings: HealthBindings, execution: Pick<ExecutionContext, "waitUntil">, service: HealthService = healthServiceFor(bindings as AppBindings)) {
  const [health, schemaObservation, mail] = await Promise.all([service.check(), observeSchema(bindings.DB), subscriberMail(bindings)]);
  if (health.status === "ok") execution.waitUntil(service.publish());
  const ageMs = Math.max(0, Date.now() - Date.parse(schemaObservation.observedAt));
  const payload = { ...health, buildVersion, schemaObservation: { ...schemaObservation, ageMs } };
  return Response.json(health.status === "ok" ? { ...payload, ...mail, ...deploymentHealth(bindings) } : payload, {
    status: health.status === "ok" ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
