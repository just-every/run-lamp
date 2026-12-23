import { DurableObject } from "cloudflare:workers";
import type { AppBindings } from "../../app/types";
import type { ReplayInput } from "../dry-run/replay";
import { isMoveInApi } from "./request-path";

/** One request can verify a complete saved plan before applying its next
 * bounded chunk. Give that work the SQLite Durable Object's CPU budget.
 * D1 and R2 still own every import record and lease. */
export class MoveInWorker extends DurableObject<AppBindings> {
  async fetch(request: Request) {
    const url = new URL(request.url);
    if (url.hostname !== this.env.LAMP_APP_HOST.trim().toLowerCase() || !isMoveInApi(url.pathname)) {
      return new Response("Not found.", { status: 404 });
    }
    const { fetchApplication } = await import("../../../server-fetch");
    return fetchApplication(request, this.env, {
      waitUntil: promise => this.ctx.waitUntil(promise),
    } as ExecutionContext, url, "app");
  }

  /** MOVE-002: a dry run gets an object of its own, reads nothing outside its
   * input and leaves nothing behind. */
  async dryRun(input: ReplayInput) {
    const { replay } = await import("../dry-run/replay");
    try { return await replay(this.ctx.storage, input); }
    finally { await this.ctx.storage.deleteAll(); }
  }
}
