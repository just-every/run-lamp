import type { ImportPlan } from "../../../../modules/import-kit/src/types";
import { moveInPlan } from "./door-plan";
import { sourceSubscribers, statuspageSourcePage } from "./ownership.repository";
import type { Accounting, NativeValue } from "./rows";
import { subscriberCohort, type SourceSubscriber } from "./source";
import { cohortOf, statuspageSubscriberAddress } from "./statuspage-subscribers";
import { subscriptionsHere, type SubscriptionHere } from "./subscriber-changes.repository";

export interface ChangedPerson { address: string; note?: string }
/** The four ways the list there and the list here can differ since the last import. */
export const changeKinds = ["joined", "left", "leftHere", "onlyHere"] as const;
export type ChangeKind = typeof changeKinds[number];
export type SubscriberChanges = Record<ChangeKind, ChangedPerson[]>;
/** What anybody but the owner is told: how many, never who. */
export type SubscriberChangeCounts = Record<ChangeKind, number>;

interface Person { mode: string; address: string; subscribed: boolean }

/** A saved subscriber record as its service meant it: who, and whether they receive updates there. */
function personThere(namespace: string, raw: unknown, artifact: string): Person {
  if (namespace === "statuspage") {
    const row = raw as SourceSubscriber;
    return { mode: row.mode, address: statuspageSubscriberAddress(row), subscribed: cohortOf({ ...row, sourceCohort: row.sourceCohort ?? subscriberCohort(artifact) }) === "active" };
  }
  const row = (namespace === "betterstack" ? (raw as { attributes: Record<string, unknown> }).attributes : raw) as Record<string, unknown>;
  const gone = namespace === "betterstack" ? row.unsubscribed_at || row.unsubscribed === true || row.status === "unsubscribed" : row.unsubscribed === true || row.unsubscribedAt || row.deletedAt;
  const confirmed = namespace === "betterstack" ? row.confirmed_at : row.confirmed === true && row.approved !== false;
  return { mode: "email", address: String(row.email ?? "").trim().toLowerCase(), subscribed: Boolean(row.email && confirmed && !gone) };
}

/** Compare the reviewed upload with the subscriptions as they are now. Read when the owner asks and never saved: a
 * list kept with the plan would outlive somebody's erasure. Once the plan is `applied`, what it would change here is
 * done, and whoever differs since then did so in Lamp. */
export async function subscriberChanges(db: D1Database, reviewed: ImportPlan, applied = false): Promise<SubscriberChanges | null> {
  const plan = moveInPlan(reviewed), pageId = statuspageSourcePage(plan.entries);
  if (!pageId || !["statuspage", "instatus", "betterstack"].includes(plan.namespace)) return null;
  const here = await subscriptionsHere(db), byId = new Map(here.map(row => [row.id, row]));
  const byAddress = new Map(here.filter(row => !row.incident).map(row => [`${row.mode}:${row.address}`, row]));
  const imported = new Map((await sourceSubscribers(db, plan.namespace, pageId)).map(row => [row.sourceId, row.id]));
  const importedIds = new Set(imported.values());
  const changes: SubscriberChanges = { joined: [], left: [], leftHere: [], onlyHere: [] };
  const settled = new Set<string>();
  const note = (...parts: Array<string | null | undefined>) => { const text = parts.filter(Boolean).join(" · "); return text ? { note: text } : {}; };
  // Whoever copies this list to the old service by hand needs the choice as well, or somebody hears about everything.
  const onlyHere = (row: SubscriptionHere) => changes.onlyHere.push({ address: row.address, ...note(row.incident, importedIds.has(row.id) ? "changed in Lamp, so it stays" : "subscribed in Lamp", !row.incident && row.chosen?.length ? `only ${row.chosen.join(", ")}` : null) });

  const records = plan.entries.flatMap(entry => {
    if (entry.erased || entry.source.kind !== "subscriber") return [];
    const { raw, accounting = [] } = entry.source.payload as { raw?: unknown; accounting?: Accounting[] };
    const planned = (entry.effects[0]?.value as unknown as NativeValue | undefined)?.tables.subscribers[0];
    // Somebody who left is planned from the list that no longer names them, without a record of their own.
    const person = raw === undefined ? undefined : personThere(plan.namespace, raw, entry.source.location.artifact);
    return [{ entry, accounting, planned, person, rank: (person?.subscribed ? 0 : 2) + (planned ? 0 : 1) }];
  // One address can have several records there. The one that says it is subscribed, and that this import acts on, speaks.
  }).sort((a, b) => a.rank - b.rank);
  for (const { entry, accounting, planned, person } of records) {
    const follows = entry.source.sourceId.startsWith("incident:");
    const row = byId.get(imported.get(entry.source.sourceId) ?? "") ?? byId.get(String(planned?.id ?? ""))
      ?? (person && !follows ? byAddress.get(`${person.mode}:${person.address}`) : undefined);
    if (row && settled.has(row.id)) continue;
    if (row) settled.add(row.id);
    if (planned?.state === "deactivated" && !applied) {
      if (row && row.state !== "deactivated") changes.left.push({ address: row.address, ...note(row.incident, person?.subscribed ? "Lamp can't carry this subscription any more" : null) });
    } else if (person?.subscribed) {
      if (planned?.state === "active" && row?.state !== "active" && !applied) changes.joined.push({ address: person.address, ...note(row?.incident, row ? "came back" : null) });
      else if (row?.state === "deactivated") changes.leftHere.push({ address: person.address, ...note(row.incident, row.reason) });
      // An unchanged record whose subscription is no longer here at all.
      else if (!row && (!planned || applied) && !entry.rejection && accounting.some(item => item.kind === "subscriber" && item.outcome === "imported")) changes.leftHere.push({ address: person.address, note: "deleted in Lamp" });
    } else if (row?.state === "active") onlyHere(row);
  }
  // Instatus and Better Stack hand over everybody, so whoever is missing is not subscribed there. A Statuspage
  // upload can leave people out, and says who left.
  if (plan.namespace !== "statuspage") for (const row of here) if (row.mode === "email" && !row.incident && row.state === "active" && !settled.has(row.id)) onlyHere(row);
  for (const kind of changeKinds) changes[kind].sort((a, b) => a.address.localeCompare(b.address));
  return changes;
}

export const countChanges = (changes: SubscriberChanges) => Object.fromEntries(changeKinds.map(kind => [kind, changes[kind].length])) as SubscriberChangeCounts;
