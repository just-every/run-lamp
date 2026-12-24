import type { D1UndoEffect, TargetRow } from "../../../../modules/import-kit/src/d1/index.ts";
import { loadPlans } from "../../../../modules/import-kit/src/d1/plans.ts";
import type { Mapped, NativeValue, Row } from "./rows";
import type { SourceSubscriber } from "./source";
import { inactiveReason } from "./sorry/subscribers.ts";

/** A subscription a later copy could not carry, for example because its components were missing. Nobody stopped it. */
export const notCarried = "Source subscription cannot be carried";
const nobodyStopped = [inactiveReason, notCarried, "incident-follow-ended"];
/** The reasons a copy writes when the old service is where somebody stopped. */
const stoppedThere = /^(?:Left|Unsubscribed|Quarantined) at /u;
/** The ones of them that are the person's own doing. A quarantine ends when the old service lifts it. */
const leftThere = /^(?:Left|Unsubscribed) at /u;

const tablesOf = (row: TargetRow) => (row.value as unknown as NativeValue).tables;
const sqlText = (values: string[]) => values.map(value => `'${value}'`).join(",");

/** Subscriber `alias` gets no news because somebody stopped it: the person, the old service, the owner, an agent or a
 * failing address. */
export const stoppedSql = (alias: string) => `(${alias}.state='deactivated' AND ${alias}.destination NOT LIKE 'deleted:%' AND coalesce(${alias}.deactivation_reason,'') NOT IN (${sqlText(nobodyStopped)}))`;

function stopped(row: TargetRow | undefined): row is TargetRow {
  const subscriber = row && tablesOf(row).subscribers?.[0];
  return subscriber?.state === "deactivated" && !nobodyStopped.includes(String(subscriber.deactivation_reason ?? ""));
}

/** The row without its component choices, which go with a component the same undo removes. */
function withoutChoices(row: TargetRow, revision = row.revision): TargetRow {
  const { subscriber_components: _choices, ...tables } = tablesOf(row) as Record<string, Row[]>;
  return { ...row, revision, value: { tables } as never };
}

/** What an undo does with a subscriber who is stopped now, or null when it treats them like any other record, as it
 * does whom this same import brought already stopped: taking them back subscribes nobody.
 * - `stays`: the undo steps back to the copy before, and the subscription stays stopped as it is;
 * - `kept`: no copy is left before this one, so the stopped subscription itself is kept;
 * - `ends`: they followed one incident until they left there, and the subscription goes with that incident. */
export function stopInUndo(effect: D1UndoEffect, current: TargetRow | undefined): { does: "stays" | "kept" | "ends"; here: TargetRow; after?: TargetRow } | null {
  if (effect.expected.targetKind !== "subscriber" || !stopped(current)) return null;
  const here = withoutChoices(current), before = effect.provenance.before;
  if (before) return { does: "stays", here, after: withoutChoices(current, before.revision) };
  if (stopped(effect.expected)) return null;
  const { subscribers: [subscriber], incident_subscriptions: follow } = tablesOf(current);
  return { does: follow?.length && stoppedThere.test(String(subscriber.deactivation_reason)) ? "ends" : "kept", here };
}

/** Somebody this source brought earlier who is stopped here now. `held`: an import that was not undone still brings them. */
interface StoppedHere { id: string; reason: string | null; since: string; held: number }
export interface Stops { people: Map<string, StoppedHere>; /** Every record an import that stands has read there. */ seen: Set<string> }

const recordId = (row: { id: string; incident_id?: string | null }) => row.incident_id ? `incident:${row.incident_id}:${row.id}` : row.id;

export async function readStops(db: D1Database, namespace: string): Promise<Stops> {
  const jobs = "ik_provenance p JOIN ik_jobs j ON j.id=p.job_id LEFT JOIN ik_door_plans d ON d.job_id=j.id";
  const ours = "p.destination='lamp' AND p.target_kind='subscriber' AND p.reversed=0 AND coalesce(d.namespace,j.namespace)=?";
  const { results } = await db.prepare(`SELECT s.id,s.deactivation_reason AS reason,coalesce(s.deactivated_at,s.updated_at) AS since,max(j.state='completed') AS held
    FROM ${jobs} JOIN subscribers s ON s.id=p.target_id WHERE ${ours} AND ${stoppedSql("s")} GROUP BY s.id`).bind(namespace).all<StoppedHere>();
  const people = new Map(results.map(row => [row.id, row])), seen = new Set<string>();
  if (!results.some(row => row.held && leftThere.test(row.reason ?? ""))) return { people, seen };
  const standing = (await db.prepare(`SELECT DISTINCT j.id,j.plan_json FROM ${jobs} WHERE ${ours} AND j.state='completed'`).bind(namespace).all<{ id: string; plan_json: string }>()).results;
  for (const plan of (await loadPlans(standing, db as never)).values()) for (const { erased, source } of plan.entries) {
    if (erased || source.kind !== "subscriber") continue;
    const raw = (source.payload as { raw?: { id?: unknown; incident_id?: string | null } }).raw;
    seen.add(source.sourceId);
    if (raw?.id !== undefined) seen.add(recordId({ id: String(raw.id), incident_id: raw.incident_id }));
  }
  return { people, seen };
}

/** A list saved before somebody stopped still names them. It never subscribes them again: only what they did there
 * since does, a new record or a later confirmation. A stop made in Lamp is the door's own conflict. */
export function keepStopped(planned: Mapped[], subscribers: SourceSubscriber[], stops: Stops) {
  const records = new Map(subscribers.map(row => [recordId(row), row]));
  for (const entry of planned) {
    const native = entry.value?.tables.subscribers[0], here = native && stops.people.get(String(native.id));
    if (!here) continue;
    if (here.held) {
      if (native.state === "deactivated" || !leftThere.test(here.reason ?? "") || !stops.seen.has(entry.sourceId)) continue;
      // A Statuspage download has no record IDs, so its confirmation date tells a return from an older list.
      const record = records.get(entry.sourceId) as { confirmed_at?: string; created_at?: string } | undefined;
      if (Date.parse(record?.confirmed_at || record?.created_at || "") > Date.parse(here.since)) continue;
    }
    delete entry.value;
    entry.accounting = [{ ...entry.accounting[0], outcome: "skipped", subscriberState: undefined,
      reason: "Stopped news, and stays stopped: this list still names them from before. They can subscribe again on this page." }];
  }
}

/** How many people of this import are stopped now and stay stopped when it is undone. */
export async function countStopped(db: D1Database, jobId: string): Promise<number> {
  const was = "json_extract(p.record_json,'$.before.value.tables.subscribers[0]";
  const { results } = await db.prepare(`SELECT s.id,${stoppedSql("s")} AS stopped,s.deactivation_reason AS reason,s.updated_at,j.plan_json,
      ${was}.state') AS was,${was}.deactivation_reason') AS was_reason,EXISTS(SELECT 1 FROM incident_subscriptions f WHERE f.subscriber_id=s.id) AS follows
    FROM ik_provenance p JOIN subscribers s ON s.id=p.target_id JOIN ik_jobs j ON j.id=p.job_id
    WHERE p.job_id=? AND p.target_kind='subscriber' AND (${stoppedSql("s")} OR ${was}.state')='deactivated')`)
    .bind(jobId).all<{ id: string; stopped: number; reason: string | null; updated_at: string; plan_json: string; was: string | null; was_reason: string | null; follows: number }>();
  // The same ways as `stopInUndo`: stopped since an earlier copy brought them, or since this one did.
  const since = results.filter(row => row.stopped && row.was), others = results.filter(row => !since.includes(row)
    && (row.stopped ? !(row.follows && stoppedThere.test(row.reason ?? "")) : !nobodyStopped.includes(row.was_reason ?? "")));
  if (!others.length) return since.length;
  const plan = (await loadPlans([{ id: jobId, plan_json: others[0].plan_json }], db as never)).get(jobId)!;
  const brought = new Map(plan.entries.flatMap(entry => entry.effects).filter(effect => effect.targetKind === "subscriber").map(effect => [effect.targetId, effect as never as TargetRow]));
  // Whom this import brought already stopped goes with it. Whom it brought back is stopped again, unless changed here since.
  return since.length + others.filter(row => {
    const effect = brought.get(row.id);
    return row.stopped ? !stopped(effect) : effect && tablesOf(effect).subscribers[0].updated_at === row.updated_at;
  }).length;
}
