import { companyContent } from "./company-content";
import { createFirstRunRepository } from "./first-run.repository";

export async function applyCompanyPage(db: D1Database, content: Record<string, unknown>, confirmPublication: () => Promise<void>) {
  const repository = createFirstRunRepository(db);
  let phase = await repository.phase();
  if (phase === "owner") return;

  // If publication failed after staging the catalogue, publish the saved
  // version even if this start carries different company answers.
  if (phase !== "catalogue") {
    const page = companyContent(content);
    if (page.components.length || (page.supportEmail && phase === "new")) {
      await repository.stage(page);
      phase = await repository.phase();
    }
  }
  if (phase !== "catalogue" && phase !== "contact") return;
  await confirmPublication();
  if (phase === "catalogue") await repository.complete();
}
