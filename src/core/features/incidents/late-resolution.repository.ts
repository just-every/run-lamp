import { mostSevereState, type ComponentState } from "../../shared/domain";
import type { PublishedIncidentComponentChange } from "../../shared/incident-component-changes";

export interface ReleasedClaim {
  incidentId: string;
  componentId: string;
  /** When the incident let go of the component. */
  at: string;
  /** Only claims recorded by then count, so an earlier entry reads as it would have been written. */
  recordedAt?: string;
}

/** The state every other public claim left on each component at the time its incident ended, in the given order. */
export async function remainingStatesAt(db: D1Database, released: ReleasedClaim[]): Promise<ComponentState[]> {
  const { results } = await db.prepare(`SELECT position, state FROM (
      SELECT target.key AS position, event.state, row_number() OVER (
        PARTITION BY target.key, event.cause_type, event.cause_id ORDER BY event.changed_at DESC, event.created_at DESC, event.id DESC
      ) AS recency
      FROM json_each(?) target JOIN component_claim_events event ON event.component_id = json_extract(target.value, '$.componentId')
        AND event.changed_at <= json_extract(target.value, '$.at')
        AND event.created_at <= COALESCE(json_extract(target.value, '$.recordedAt'), event.created_at)
      WHERE NOT (event.cause_type = 'incident' AND event.cause_id IS json_extract(target.value, '$.incidentId'))
        AND NOT EXISTS (SELECT 1 FROM maintenance WHERE event.cause_type = 'maintenance' AND id = event.cause_id AND public_hidden = 1)
    ) WHERE recency = 1 AND state IS NOT NULL`).bind(JSON.stringify(released)).all<{ position: number; state: ComponentState }>();
  return released.map((_, index) => mostSevereState(results.filter(row => row.position === index).map(row => row.state)));
}

interface ResolutionRecord {
  incidentId: string;
  lifecycle: string;
  publishedAt: string;
  createdAt?: string;
  isRetroactive: boolean;
  componentChanges?: PublishedIncidentComponentChange[];
  componentSnapshot?: PublishedIncidentComponentChange[];
}

/** Until 1.11.132 a resolution entered late kept no remaining state, so it announced a recovery while another
 * problem held the component. The claims recorded by then still tell. Imported updates carry no snapshot and
 * keep the state changes their source reported. */
export async function projectLateResolutions<T extends ResolutionRecord>(db: D1Database, updates: T[]): Promise<T[]> {
  const silent = (update: T) => update.isRetroactive && update.lifecycle === "Resolved" && update.createdAt && update.componentSnapshot?.length
    ? (update.componentChanges ?? []).filter(change => change.componentId && change.newState === "Operational" && !change.remainingState) : [];
  const released = updates.flatMap(update => silent(update).map(change => ({ change,
    claim: { incidentId: update.incidentId, componentId: change.componentId!, at: update.publishedAt, recordedAt: update.createdAt } })));
  if (!released.length) return updates;
  const states = await remainingStatesAt(db, released.map(({ claim }) => claim));
  const remaining = new Map(released.map(({ change }, index) => [change, states[index]!]));
  return updates.map(update => silent(update).length
    ? { ...update, componentChanges: update.componentChanges!.map(change => remaining.has(change) ? { ...change, remainingState: remaining.get(change)! } : change) }
    : update);
}
