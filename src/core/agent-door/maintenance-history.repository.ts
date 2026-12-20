import { publicMaintenance } from "../features/public-snapshot/archive.repository";
import type { MaintenanceState } from "../shared/domain";
import type { HistoryWindow } from "./history-window";
import { historyCoverage } from "./history-window.repository";

type Cursor = { maintenance_id: string; published_at: string; notice_id: string };
interface Row {
  id: string; reference: string; title: string; current_state: MaintenanceState;
  starts_at: string; ends_at: string; recorded_completed_at: string | null; schedule_overlaps: number;
  notice_id: string | null; kind: string; body: string; published_at: string;
}

// A reschedule overwrites the dates, but its public wording and publication
// instant survive. Seek notices independently of the retained schedule. For
// overlapping work include context even if nothing was posted in the interval.
export async function maintenanceHistory(db: D1Database, publicOrigin: string, window: HistoryWindow, limit: number, cursor?: Cursor) {
  const coverage = await historyCoverage(db, window);
  if (!coverage.current_component_state) return { coverage, maintenance: [], next_cursor: null };
  const { results } = await db.prepare(`
    WITH attached AS (
      SELECT DISTINCT m.id, m.reference, m.title, m.state AS current_state,
        m.starts_at, m.ends_at, m.completed_at AS recorded_completed_at,
        (julianday(m.starts_at)<julianday(?3) AND julianday(m.ends_at)>julianday(?2)) AS schedule_overlaps,
        ((m.state='In progress' OR m.completed_at>?2) AND EXISTS (
          SELECT 1 FROM maintenance_notices started WHERE started.maintenance_id=m.id
            AND started.kind='started' AND started.published_at<?3)) AS running
      FROM maintenance_components a JOIN maintenance m ON m.id=a.maintenance_id
      JOIN components c ON c.id=a.component_id AND c.internal=0
      WHERE a.component_id=?1 AND a.maintenance_id>=?4 AND ${publicMaintenance}
    ), records AS (
      -- Each match contributes at least one row, except possibly the
      -- cursor's own window. Bound parents before expanding their notices.
      SELECT * FROM attached r WHERE schedule_overlaps OR running
        OR EXISTS (SELECT 1 FROM maintenance_notices WHERE maintenance_id=r.id AND published_at>=?2 AND published_at<?3)
        OR EXISTS (SELECT 1 FROM import_maintenance_updates WHERE maintenance_id=r.id AND published_at>=?2 AND published_at<?3)
      ORDER BY id LIMIT (?7+1)
    ), events AS (
      SELECT r.id, n.id AS notice_id, n.kind, n.published_at
      FROM records r CROSS JOIN maintenance_notices n ON n.maintenance_id=r.id
      WHERE n.published_at>=CASE WHEN r.id=?4 THEN max(?2,?5) ELSE ?2 END AND n.published_at<?3
      UNION ALL
      SELECT r.id, n.id, 'imported', n.published_at
      FROM records r CROSS JOIN import_maintenance_updates n ON n.maintenance_id=r.id
      WHERE n.published_at>=CASE WHEN r.id=?4 THEN max(?2,?5) ELSE ?2 END AND n.published_at<?3
      UNION ALL
      SELECT r.id, n.id, n.kind, n.published_at
      FROM records r JOIN maintenance_notices n ON n.id=(
        SELECT id FROM maintenance_notices WHERE maintenance_id=r.id AND published_at<?2
        ORDER BY published_at DESC,id DESC LIMIT 1)
      WHERE r.schedule_overlaps OR r.running
      UNION ALL
      SELECT r.id, n.id, 'imported', n.published_at
      FROM records r JOIN import_maintenance_updates n ON n.id=(
        SELECT id FROM import_maintenance_updates WHERE maintenance_id=r.id AND published_at<?2
        ORDER BY published_at DESC,id DESC LIMIT 1)
      WHERE r.schedule_overlaps OR r.running
    ), page AS (
      SELECT r.*, e.notice_id, e.kind, e.published_at
      FROM records r LEFT JOIN events e ON e.id=r.id
      WHERE (r.id,COALESCE(e.published_at,''),COALESCE(e.notice_id,''))>(?4,?5,?6)
      ORDER BY r.id,e.published_at,e.notice_id LIMIT ?7
    )
    SELECT page.*, CASE WHEN kind='imported'
      THEN (SELECT body FROM import_maintenance_updates WHERE id=page.notice_id)
      ELSE (SELECT body FROM maintenance_notices WHERE id=page.notice_id) END AS body
    FROM page ORDER BY id,published_at,notice_id`)
    .bind(window.component_id, window.from, window.to, cursor?.maintenance_id ?? "",
      cursor?.published_at ?? "", cursor?.notice_id ?? "", limit + 1).all<Row>();
  const page = results.slice(0, limit);
  const last = page.at(-1);
  return {
    coverage,
    next_cursor: results.length > limit && last ? {
      window, maintenance_id: last.id, published_at: last.published_at ?? "", notice_id: last.notice_id ?? "",
    } : null,
    maintenance: page.map(row => ({
      id: row.id, reference: row.reference, title: row.title, current_state: row.current_state,
      public_url: `${publicOrigin}/maintenance/${encodeURIComponent(row.reference)}`,
      starts_at: row.starts_at, ends_at: row.ends_at, recorded_completed_at: row.recorded_completed_at,
      schedule_overlaps: !!row.schedule_overlaps,
      notice: row.notice_id ? {
        id: row.notice_id, kind: row.kind, body: row.body, published_at: row.published_at,
        timing: row.published_at < window.from ? "before_window" : "in_window",
      } : null,
    })),
  };
}
