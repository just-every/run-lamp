import { createComponentRepository } from "../features/components/repository";
import { isPublicComponentShown } from "../features/public-snapshot/component-visibility";
import { mostSevereState } from "../shared/domain";
import type { HistoryWindow } from "./history-window";

export async function historyCoverage(db: D1Database, window: HistoryWindow) {
  const id = window.component_id;
  const component = await db.prepare(`SELECT only_show_if_degraded FROM components c
    WHERE id=? AND internal=0 AND NOT EXISTS (SELECT 1 FROM vendor_dependencies v WHERE v.component_id=c.id)`)
    .bind(id).first<{ only_show_if_degraded: number }>();
  const claims = component ? await createComponentRepository(db).listCurrentClaims([id]) : [];
  const state = mostSevereState(claims.map(claim => claim.state));
  const visible = component && isPublicComponentShown({ onlyShowIfDegraded: !!component.only_show_if_degraded, state });
  return {
    window, current_component_state: visible ? state : null,
    history_limit: visible
      ? "Current public records only. Timeline dates can be backdated. Earlier wording, visibility, attachments and schedules may be unavailable. No proof of uptime, receipt or individual impact."
      : "Public history unavailable for this component.",
  };
}
