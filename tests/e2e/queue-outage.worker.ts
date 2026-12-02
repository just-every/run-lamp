import { createApp } from "../../src/core/app/server";
import { createHostDispatch, protectedPageAddress } from "../../src/core/app/host-dispatch";
import { protectedStatusPage } from "../../src/core/features/public-snapshot/protected-routes";
import type { AppBindings } from "../../src/core/app/types";
export { SnapshotCache } from "../../src/core/platform/blobs/snapshot-cache";

let outage = false;
let attempts = 0;

export function queueBindings(env: AppBindings): AppBindings {
  return outage ? { ...env, JOBS: new Proxy(env.JOBS, {
      get(target, key) {
        if (key === "send") return async () => {
          attempts++;
          throw new Error("Test-injected Queue transport outage");
        };
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) } : env;
}

export default {
  async fetch(request: Request, env: AppBindings, context: ExecutionContext) {
    const url = new URL(request.url);
    // Only the Queue send boundary is replaced during the injected outage.
    // Healthy sends and every storage operation use the real Worker bindings.
    const bindings = queueBindings(env);
    if (url.hostname === env.LAMP_APP_HOST && url.pathname === "/test/queue") {
      if (request.method === "GET") return Response.json({ attempts });
      if (request.method === "PUT") {
        outage = (await request.json<{ outage: boolean }>()).outage;
        return new Response(null, { status: 204 });
      }
    }
    const cancelEdge = (env as unknown as Record<string, string>).LAMP_TEST_CANCEL_EDGE;
    const runtime = createApp(bindings, cancelEdge ? request : undefined, { queuePublication: Boolean(cancelEdge) });
    // Observe preparation and hold/fail the rebuild through the journey's
    // existing outbound-edge seam. Native storage and grant checks stay real.
    const importEdge = (env as unknown as Record<string, string>).LAMP_TEST_IMPORT_WORK;
    if (importEdge) {
      const prepare = runtime.services.statuspageImport.prepareDoor;
      runtime.services.statuspageImport.prepareDoor = async (...args) => { await fetch(`${importEdge}/prepare`); return prepare(...args); };
      if (url.pathname === '/api/rer/import/apply') {
        const carry = runtime.services.statuspageImport.carryAfterApply;
        runtime.services.statuspageImport.carryAfterApply = async (...args) => {
          await fetch(`${importEdge}/before-business-carry`);
          return carry(...args);
        };
      }
      if (/^\/api\/(?:rer|operator)\/import\/(?:apply|undo)$/.test(url.pathname)) {
        const rebuild = runtime.services.publicSnapshots.rebuild;
        runtime.services.publicSnapshots.rebuild = async (...args) => {
          try { if (!(await fetch(`${importEdge}/rebuild`)).ok) throw new Error("Test-injected import snapshot failure"); await rebuild(...args); }
          finally { await fetch(`${importEdge}/finished`); }
        };
      }
    }
    if (url.hostname === env.LAMP_APP_HOST && url.pathname === "/test/rebuild" && request.method === "POST") {
      await runtime.services.publicSnapshots.rebuild();
      return new Response(null, { status: 204 });
    }
    const surface = createHostDispatch(env).surfaceFor(request);
    if (!surface) return new Response("Not found", { status: 404 });
    if (surface === "protected-page") return protectedStatusPage(request, bindings, context, runtime, protectedPageAddress(url.pathname)!);
    return runtime.app.fetch(request, bindings, context);
  },
};
