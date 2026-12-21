import type { AppBindings } from "../../app/types";
import { createSnapshotBlobStore } from "../../platform/blobs/r2";
import { PRELAUNCH_ROBOTS_TAG } from "../prelaunch/policy";
import { wantsNativeSubscribeForm } from "../subscribers/public-subscribe-markup";
import { publicAssetTrafficObject } from "./publication-request-path";
import { countsAsVisit } from "../traffic-alerts/visitor";
import { createSnapshotReader, PUBLIC_SNAPSHOT_RENDERER_VERSION } from "./reader";
import { applyPublicHeaders, cacheResponse } from "./routes";

const artifact = "assets/logo";
const retained = new WeakMap<R2Bucket, { version: string; until: number }>();

export async function answerPublishedLogo(request: Request, bindings: AppBindings, execution: ExecutionContext, url: URL) {
  const bucket = bindings.SNAPSHOTS;
  const reader = createSnapshotReader(createSnapshotBlobStore(bindings));
  const [pointer, marker] = await Promise.all([reader.readPointer(), reader.staleMarker()]);
  if (!pointer || pointer.rendererVersion !== PUBLIC_SNAPSHOT_RENDERER_VERSION
    || (marker && marker.marker.revision > pointer.sourceRevision)) return null;

  // Preserve the existing validator so revalidations work across the upgrade.
  const tag = `"${encodeURIComponent(pointer.version)}/${encodeURIComponent(artifact)}/${encodeURIComponent(bindings.LAMP_APP_HOST)}"`;
  const matches = !wantsNativeSubscribeForm(request) && request.headers.get("If-None-Match")?.split(",").some(value => {
    const validator = value.trim().replace(/^W\//, "");
    return validator === "*" || validator === tag;
  });
  const key = `snapshots/${pointer.version}/${artifact}`;
  const streamed = !matches && request.method !== "HEAD";
  const body = streamed ? await bucket.get(key) : null;
  const object = streamed ? body : await bucket.head(key);
  if (!object) return null;

  // The paced R2 traffic counter can run longer than the image response.
  if (countsAsVisit(request)) execution.waitUntil(bindings.SNAPSHOT_CACHE.getByName(publicAssetTrafficObject).countPublicAssetRead(Date.now()));
  const headers = new Headers({
    "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
    "Content-Disposition": "attachment",
    "ETag": "W/" + tag,
    "X-Lamp-Snapshot-Generated-At": pointer.generatedAt,
    "X-Lamp-Snapshot-Version": pointer.version,
    "X-Lamp-Snapshot-Retained": "true",
  });
  if (pointer.prelaunch) headers.set("X-Robots-Tag", PRELAUNCH_ROBOTS_TAG);
  applyPublicHeaders(headers, url.origin);
  if (matches) return new Response(null, { status: 304, headers });
  const response = new Response(body?.body, { headers });
  const last = retained.get(bucket);
  if (response.body && (last?.version !== pointer.version || last.until <= Date.now())) {
    const copy = response.clone();
    execution.waitUntil((async () => {
      try {
        const cache = await caches.open("lamp-public-snapshot-fallback").catch(() => null);
        if (await cacheResponse(cache, new Request(url.origin + "/assets/logo"), copy, pointer.withdrawals)) {
          retained.set(bucket, { version: pointer.version, until: Date.now() + 15 * 60_000 });
        }
      } finally {
        await copy.body?.cancel();
      }
    })());
  }
  return response;
}
