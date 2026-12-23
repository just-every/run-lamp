import type { Hono } from "hono";
import type { AppEnv } from "../../app/types";
import { ulidSchema } from "../../shared/ids";
import type { DryRunService } from "./service";

/** The operator middleware limits these reads to Owners and Admins. */
export function registerDryRunRoutes(app: Hono<AppEnv>, service: Pick<DryRunService, "read">) {
  app.get("/api/app/dry-runs/:id", async context => {
    context.header("Cache-Control", "no-store");
    const id = context.req.param("id");
    if (id !== "latest" && !ulidSchema.safeParse(id).success) return context.json({ error: "Dry run not found." }, 404);
    const report = await service.read(id === "latest" ? null : id);
    return report || id === "latest" ? context.json({ report }) : context.json({ error: "Dry run not found." }, 404);
  });
}
