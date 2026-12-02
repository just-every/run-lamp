import { firstRunSchema } from "../overview/first-run-input";
import { createOverviewRepository } from "../overview/repository";
import type { OverviewService } from "../overview/service";
import { createSetupRepository } from "./repository";

/** Only a verified installer, the native owner or the installation scheduler can
 * run the answers that the installer stored with its own database authority. */
export async function finishInstallerFirstRun(db: D1Database, overview: OverviewService, sessionOwner?: () => Promise<string | undefined>) {
  const setup = createSetupRepository(db);
  const pending = await setup.pendingFirstRun();
  if (!pending || (sessionOwner && pending.ownerId !== await sessionOwner())) return;

  const repository = createOverviewRepository(db);
  const attempt = crypto.randomUUID();
  if (!await repository.claimFirstRun(attempt)) return;
  try {
    // Re-read inside the shared lease. A person may have finished setup, or
    // the installer may have revised the pending answers, while we waited.
    const current = await setup.pendingFirstRun();
    if (current?.ownerId === pending.ownerId) {
      await overview.finishFirstRun(attempt, null, firstRunSchema.parse(JSON.parse(current.layout)));
    }
  } finally {
    await repository.releaseFirstRun(attempt);
  }
}
