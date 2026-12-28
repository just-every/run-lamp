import type { D1UndoEffect, TargetRow } from "../../../../modules/import-kit/src/d1/index.ts";
import { loadPlans } from "../../../../modules/import-kit/src/d1/plans.ts";
import type { PlanEntry } from "../../../../modules/import-kit/src/types";
import type { Mapped, NativeValue, Row } from "./rows";
import type { SourceSubscriber } from "./source";
import { sorryIntake } from "./sorry/intake.ts";
import { inactiveReason, withdrawnEmail } from "./sorry/subscribers.ts";
import type { SorrySubscriber } from "./sorry/schema";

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
/** An address that a list copied earlier, also one undone since, shows as having left: when, and under which records. */
interface LeftThere { since: string; records: Set<string> }
export interface Stops {
  people: Map<string, StoppedHere>;
  left: Map<string, LeftThere>;
  /** Every record an import that stands has read there. */ seen: Set<string>;
  /** When each record began there, where a list says so. */ began: Map<string, number>;
}

interface RawSubscriber { id?: unknown; incident_id?: string | null; attributes?: RawSubscriber; email?: unknown; created_at?: string; confirmed_at?: string;
  unsubscribed?: unknown; unsubscribedAt?: string; deletedAt?: string; unsubscribed_at?: string; status?: unknown }
const recordId = (row: { id: string; incident_id?: string | null }) => row.incident_id ? `incident:${row.incident_id}:${row.id}` : row.id;
const beganAt = (row: { created_at?: string; confirmed_at?: string } | undefined) => Date.parse(row?.confirmed_at || row?.created_at || "");

/** The address an entry shows as having left there. Instatus and Better Stack mark such a row, and Lamp never carries it. */
function leaver(entry: PlanEntry, raw: RawSubscriber | undefined): { address: string; at?: unknown } | undefined {
  const effect = entry.effects.find(row => row.targetKind === "subscriber") as TargetRow | undefined;
  if (effect) {
    const { state, deactivation_reason: reason, destination, deactivated_at: at } = tablesOf(effect).subscribers[0];
    return state === "deactivated" && leftThere.test(String(reason ?? "")) ? { address: String(destination), at } : undefined;
  }
  const row = raw?.attributes ?? raw, at = row?.unsubscribedAt || row?.unsubscribed_at || row?.deletedAt;
  return row?.email && (at || row.unsubscribed === true || row.status === "unsubscribed") ? { address: String(row.email).trim().toLowerCase(), at } : undefined;
}

export async function readStops(db: D1Database, namespace: string, sorryPage?: string): Promise<Stops> {
  const jobs = "ik_jobs j LEFT JOIN ik_door_plans d ON d.job_id=j.id", ours = "j.destination='lamp' AND coalesce(d.namespace,j.namespace)=?";
  const { results } = await db.prepare(`SELECT s.id,s.deactivation_reason AS reason,coalesce(s.deactivated_at,s.updated_at) AS since,max(j.state='completed') AS held
    FROM ${jobs} JOIN ik_provenance p ON p.job_id=j.id JOIN subscribers s ON s.id=p.target_id
    WHERE ${ours} AND p.target_kind='subscriber' AND p.reversed=0 AND ${stoppedSql("s")} GROUP BY s.id`).bind(namespace).all<StoppedHere>();
  const stops: Stops = { people: new Map(results.map(row => [row.id, row])), left: new Map(), seen: new Set(), began: new Map() };
  const copies = (await db.prepare(`SELECT DISTINCT j.id,j.plan_json,j.state FROM ${jobs} WHERE ${ours} AND j.state IN ('completed','undone','rolled_back')`)
    .bind(namespace).all<{ id: string; plan_json: string; state: string }>()).results;
  const plans = await loadPlans(copies, db as never);
  for (const { id, state } of copies) {
    const plan = plans.get(id)!;
    if (sorryPage && sorryIntake(plan).pageId !== sorryPage) continue;
    const { entries } = plan;
    const { asOf } = (entries.find(entry => entry.source.kind === "metadata")?.source.payload as { raw?: { asOf?: string } } | undefined)?.raw ?? {};
    for (const entry of entries) {
      if (entry.erased || entry.source.kind !== "subscriber") continue;
      const { raw } = entry.source.payload as { raw?: RawSubscriber };
      const names = [entry.source.sourceId, ...raw?.id === undefined ? [] : [recordId({ id: String(raw.id), incident_id: raw.incident_id })]];
      const address = sorryPage && raw && withdrawnEmail(raw as SorrySubscriber);
      const began = beganAt(raw?.attributes ?? raw), gone = address ? { address, at: raw?.unsubscribed_at } : leaver(entry, raw);
      for (const name of names) {
        if (state === "completed") stops.seen.add(name);
        if (began) stops.began.set(name, began);
      }
      if (!gone) continue;
      const since = Date.parse(String(gone.at ?? "")) ? String(gone.at) : asOf ?? "", known = stops.left.get(gone.address);
      stops.left.set(gone.address, { since: known && Date.parse(known.since) > Date.parse(since) ? known.since : since, records: new Set([...known?.records ?? [], ...names]) });
    }
  }
  return stops;
}

/** Whether this record subscribed there after they had left: it began later, or it is a new one. A record that an
 * import read already, or that began before the one they left, is what an older list still says. */
function cameBack(sourceId: string, row: SourceSubscriber | undefined, since: string, left: LeftThere | undefined, stops: Stops) {
  const at = beganAt(row as { confirmed_at?: string; created_at?: string } | undefined), records = left?.records ?? new Set<string>();
  if (at > Date.parse(since)) return true;
  if (stops.seen.has(sourceId) || records.has(sourceId)) return false;
  return ![...records].some(record => at < stops.began.get(record)!);
}

/** A list saved before somebody stopped still names them. It never subscribes them again: only what they did there
 * since does, a new record or a later confirmation. A stop made in Lamp is the door's own conflict. */
export function keepStopped(planned: Mapped[], subscribers: SourceSubscriber[], stops: Stops, subscribed: ReadonlySet<string>) {
  const rows = new Map(subscribers.map(row => [recordId(row), row]));
  for (const entry of planned) {
    const native = entry.value?.tables.subscribers[0];
    if (!native || native.state === "deactivated" && !stops.people.has(String(native.id))) continue;
    const here = stops.people.get(String(native.id)), left = stops.left.get(String(native.destination));
    if (here?.held ? native.state === "deactivated" || !leftThere.test(here.reason ?? "") : !here && (!left || subscribed.has(String(native.destination)))) continue;
    // Whom an undo kept stopped has no copy left to return through.
    if ((!here || here.held) && cameBack(entry.sourceId, rows.get(entry.sourceId), here?.since ?? left!.since, left, stops)) continue;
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
