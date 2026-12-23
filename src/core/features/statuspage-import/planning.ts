import { sorryIntake } from './sorry/intake.ts';
import { subscriberReconciliation, type SubscriberReconciliation } from "./sorry/subscriber-report";
import type { SorryRead } from "./sorry/read";
import type { SorryField } from "./sorry/schema";
import { noteSourceOnlyFields } from "./statuspage-field-notes";
import { cutoverFromPlan, type CutoverPreview } from "./cutover";
import { resolvePublicAddresses, sourcePublicAddresses } from "./public-addresses";
import { canonicalJson, sha256, type ImportPlan, type SourceRecord, type TargetEffect } from "../../../../modules/import-kit/src/d1/index.ts";
import { sourceIdentity } from "../../../../modules/import-kit/src/provenance/identity.ts";
import type { ImportMapping, Json, PlanEntry, SourceBundle } from "../../../../modules/import-kit/src/types.ts";
import { mapDepartures, mapSource, type Accounting, type EntityKind, type NativeValue, type Snapshot } from "./rows";
import { entityTables } from "./rows";
import { moveInPlan } from './door-plan';
import type { SubscriberChangeCounts, SubscriberChanges } from "./subscriber-changes";
import { namespace, type ReadSource, type SubscriberList } from "./source";
import { isIntentionalParentGroup, sorryRowReconciliation, type RowReconciliation } from "./reconciliation";

const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Json;
/** Every source string well formed: a lone surrogate in an export reads as U+FFFD,
 * as D1 stores and returns it, instead of reaching native rows as invalid UTF-8. */
const wellFormed = <T>(value: T): T => typeof value === "string" ? value.toWellFormed() as T
  : Array.isArray(value) ? value.map(wellFormed) as T
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, wellFormed(item)])) as T : value;

export interface MoveInDraft {
  namespace: string;
  source: SourceBundle;
  entries: PlanEntry[];
  mapping: ImportMapping;
}

export function draftMoveIn(read: ReadSource, snapshot: Snapshot, operatorId: string, asOf: string): MoveInDraft {
  const namespace = read.namespace ?? "statuspage";
  const addresses = new Map<string, string>();
  for (const record of read.records.filter((record) => record.kind === "incident" || record.kind === "maintenance")) {
    for (const { path } of sourcePublicAddresses(record.sourceId, (record.payload as Record<string, unknown>).shortlink, namespace, read.publicAddresses?.[`${record.kind}:${record.sourceId}`])) {
      const identity = `${record.kind}:${record.sourceId}`;
      const existing = addresses.get(path);
      if (existing && existing !== identity) throw new Error(`Public address ${path} conflicts between ${existing} and ${identity}.`);
      addresses.set(path, identity);
    }
  }
  const lists = read.subscriberLists ?? [], here = snapshot.sourceSubscribers ?? [];
  const present = new Set(lists.flatMap(list => list.people.map(row => row.sourceId)));
  snapshot.formerRecords = new Map(here.filter(row => !present.has(row.sourceId)).map(row => [row.destination, row]));
  let mapped = mapSource(wellFormed(read.data), snapshot, operatorId, asOf, namespace);
  // One subscription here has one entry: the record that now stands for it, or its departure, speaks for the other rows too.
  const standing = new Map(mapped.filter(entry => entry.retainedSourceId).map(entry => [`${entry.kind}:${entry.retainedSourceId}`, entry]));
  const departed = new Map<string, SubscriberList["artifact"]>();
  for (const { list, ...entry } of mapDepartures(here, lists, read.sourceInfo?.label ?? "Statuspage", asOf)) {
    const key = `${entry.kind}:${entry.sourceId}`;
    if (standing.has(key)) continue;
    standing.set(key, entry); departed.set(key, list.artifact);
  }
  mapped = mapped.filter(entry => {
    const stands = standing.get(`${entry.kind}:${entry.sourceId}`);
    if (stands && !entry.value) stands.accounting.push(...entry.accounting);
    return !stands || entry.value;
  });
  mapped.push(...[...departed.keys()].map(key => standing.get(key)!));
  const byKey = new Map(mapped.map(entry => [`${entry.kind}:${entry.sourceId}`, entry]));
  for (const item of read.accounting ?? []) {
    const key = `${item.kind}:${item.sourceId}`;
    const entry = byKey.get(key), stands = standing.get(key);
    if (stands && departed.has(key)) stands.accounting[0].reason = `${item.reason} The subscription imported earlier is deactivated.`;
    else if (stands) stands.accounting.push(item);
    else if (entry) {
      // The reader knows every channel a source row had; the native mapping knows only the one it carries.
      if (entry.accounting.some(row => row.outcome === "rejected" || row.outcome === "skipped")) {
        if (item.channels) entry.accounting = entry.accounting.map(row => ({ ...row, channels: item.channels }));
        continue;
      }
      const reason = [...entry.accounting.map(row => row.reason), item.reason].join(" ");
      const channels = item.channels ?? entry.accounting.find(row => row.channels)?.channels;
      // A reader's remark on a record that arrives whole does not undo what the mapping changed.
      const outcome = item.outcome === "imported" ? entry.accounting[0].outcome : item.outcome;
      entry.accounting = [{ ...item, outcome, reason, ...(channels ? { channels } : {}) }];
    } else {
      const unhandled = { kind: item.kind as EntityKind, sourceId: item.sourceId, accounting: [item] };
      mapped.push(unhandled);
      byKey.set(key, unhandled);
    }
  }
  if (read.data.page) {
    for (const record of read.records) {
      const item = byKey.get(`${record.kind}:${record.sourceId}`)?.accounting.find(row => row.kind === record.kind);
      if (item) noteSourceOnlyFields(item, record);
    }
  }
  for (const [key, overlap] of read.overlaps ?? []) {
    const entry = byKey.get(key);
    const item = entry?.accounting.find(item => item.kind === entry.kind);
    if (!item) continue;
    if (item.outcome === "imported") item.outcome = "changed";
    if (overlap.rows) item.reason += ` ${overlap.rows} identical extra source row${overlap.rows === 1 ? "" : "s"} counted once under ID ${item.sourceId}.`;
    if (overlap.updates.size) item.reason += ` Repeated identical update IDs counted once: ${[...overlap.updates].join(", ")}.`;
  }
  const sorry = namespace === "sorry" ? read as SorryRead : undefined;
  const fields = new Map<string, SorryField[]>();
  for (const original of sorry?.fieldLedger ?? []) {
    const field = { ...original };
    const owner = byKey.get(`${field.kind}:${field.sourceId}`);
    if (read.data.inactiveSorryPage && field.kind === "subscriber" && (field.target === "subscribers.destination" || field.target === "subscriber eligibility")) {
      field.reason = "Email preferences are retained inactive. No consent to send is inferred.";
      field.action = "Review the private subscriber breakdown.";
    }
    // A row skipped by consent, preferences, validation or native capacity
    // cannot claim that any of its fields were carried into native data.
    if (owner && !owner.value && field.outcome !== "deleted") {
      field.outcome = "refused"; delete field.target;
      field.reason = owner.accounting.map(item => item.reason).join(" ");
      field.action = field.kind === "subscriber" ? "Check the subscriber breakdown. Respect exclusions and opt-outs before reviewing again."
        : "Fix the source row or recreate it separately, then review a fresh dry run.";
    }
    if (field.target === "components.display_order" && owner?.value?.tables.components?.[0]?.page_order !== undefined) {
      field.target = "components.page_order";
      field.reason = "Relative page order is carried over in Lamp's positions.";
    }
    if (field.kind === "group" && field.target === "component_groups.name") {
      const full = read.data.groups.find(row => row.id === field.sourceId)?.name ?? "";
      if (Array.from(full).length > 120) {
        field.outcome = "changed";
        field.reason = "The flattened group name is shortened to 120 Unicode code points; full source names remain retained.";
        field.action = "Review the shortened group name before importing.";
      }
    }
    const key = owner ? field.kind + ":" + field.sourceId : "metadata";
    const ledger = fields.get(key);
    if (ledger) ledger.push(field);
    else fields.set(key, [field]);
  }
  // Intern repeated explanations once. A thousand subscriber rows must not
  // duplicate a full paragraph for every path throughout retained plan chunks.
  const fieldFiles = sorry?.artifacts.map(file => file.name) ?? [];
  type FieldRule = Pick<SorryField, "outcome" | "reason" | "action" | "target">;
  const fieldRules: FieldRule[] = [], ruleIds = new Map<string, number>();
  const packFields = (rows: SorryField[] = [], metadata = false) => rows.map(field => {
    const { outcome, reason, action, target } = field;
    const rule = { outcome, reason, action, ...(target ? { target } : {}) };
    const key = JSON.stringify(rule);
    let id = ruleIds.get(key);
    if (id === undefined) { id = fieldRules.length; ruleIds.set(key, id); fieldRules.push(rule); }
    return metadata ? [fieldFiles.indexOf(field.file), field.path, id, field.kind, field.sourceId] : [fieldFiles.indexOf(field.file), field.path, id];
  });
  // Parent memberships are part of the reviewed preference. An unchanged
  // parent id can resolve to different leaves in a later capture.
  const preferences = new Map(read.data.inactiveSorryPage
    ? read.data.subscribers.map(row => [row.id, row.components]) : []);
  const raw = new Map(read.records.map((record) => [`${record.kind}:${record.sourceId}`, record.payload]));
  const records: SourceRecord[] = [];
  const effects = new Map<string, TargetEffect>();
  const storedKeys = new Set<string>();
  for (const entry of mapped) {
    const key = `${entry.kind}:${entry.sourceId}`;
    const sourceId = entry.retainedSourceId ?? entry.sourceId;
    const storedKey = `${entry.kind}:${sourceId}`;
    if (storedKeys.has(storedKey)) throw new Error(`Multiple source records claim the same Statuspage subscription ${sourceId}. Reconcile the source records and review again.`);
    storedKeys.add(storedKey);
    // Someone who left is evidenced by the list that no longer names them.
    const origin = read.origins.get(key) ?? departed.get(key)!;
    const uptime = entry.kind === "component" ? read.data.statuspageUptime?.[entry.sourceId] : undefined;
    const payload = json({
      raw: raw.get(key),
      ...(entry.kind === "subscriber" && preferences.has(entry.sourceId) ? { selectedComponents: preferences.get(entry.sourceId) } : {}),
      ...(entry.historyHash ? { historyHash: entry.historyHash } : {}),
      ...(uptime ? { statuspageUptime: uptime } : {}),
      ...(sorry ? { fieldLedger: packFields(fields.get(key)) } : {}),
      accounting: entry.accounting,
      ...(read.publicAddresses ? { publicAddresses: read.publicAddresses[key] ?? [] } : {}),
    });
    records.push({ namespace, kind: entry.kind, sourceId, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: origin.sha256, location: { artifact: origin.name } });
    if (entry.value) {
      const owner = Object.keys(entityTables[entry.kind])[0];
      const row = entry.value.tables[owner][0];
      if (namespace === "statuspage" && (entry.kind === "group" || entry.kind === "component" || entry.kind === "incident" || entry.kind === "maintenance")) {
        row.statuspage_id = entry.sourceId;
        const shortlink = (raw.get(key) as { shortlink?: unknown } | undefined)?.shortlink;
        if ((entry.kind === "incident" || entry.kind === "maintenance") && typeof shortlink === "string" && shortlink) row.statuspage_shortlink = shortlink;
      }
      effects.set(storedKey, { targetKind: entry.kind, targetId: String(row.id), value: json(entry.value) });
    }
  }
  // The review instant and the source's file identities, so a report can be rebuilt from the plan alone.
  const identity = sha256(canonicalJson(read.artifacts.map((artifact) => ({ name: artifact.name, sha256: artifact.sha256 })).sort((a, b) => a.name.localeCompare(b.name))));
  const metadata = json({ ...(sorry ? { fieldLedger: packFields(fields.get("metadata"), true), fieldLedgerDictionary: { files: fieldFiles, rules: fieldRules }, fieldMetadata: sorry.fieldMetadata } : {}), raw: { asOf, ...(read.data.inactiveSorryPage ? { subscriberMode: "inactive" } : {}), subscriberCapacity:{overLimit:mapped.some(row=>row.subscriberCapacity?.overLimit),summaries:mapped.flatMap(row=>row.subscriberCapacity?.summaries ?? [])}, ...(read.sourceInfo ? { sourceInfo: read.sourceInfo } : {}) }, accounting: [] });
  records.push({ namespace, kind: "metadata", sourceId: identity, payload: metadata, payloadHash: sha256(canonicalJson(metadata)), artifactHash: read.artifacts[0].sha256, location: { artifact: read.artifacts[0].name } });
  const mapping: ImportMapping = {
    version: "1",
    map: (source) => {
      const accounting = (source.payload as unknown as { accounting: Accounting[] }).accounting;
      const effect = effects.get(`${source.kind}:${source.sourceId}`);
      const rejected = accounting.find((item) => item.outcome === "rejected" && item.kind === source.kind);
      return {
        effects: effect ? [effect] : [],
        // A Sorry parent shown once as its children's group is the deliberate mapping, explained by the report's reconciliation; it is not unmapped.
        unmapped: accounting.filter((item) => (item.outcome === "skipped" || item.outcome === "changed") && !isIntentionalParentGroup(item)).map((item) => ({ field: item.kind, reason: item.reason })),
        ...(rejected ? { rejection: rejected.reason } : {}),
      };
    },
  };
  const entries = records.map((source): PlanEntry => {
    const { effects, unmapped, rejection } = mapping.map(source);
    return { source, identity: sourceIdentity('lamp', namespace, source.kind, source.sourceId), effects,
      unmapped: unmapped?.length || effects.length || rejection ? unmapped ?? [] : [{ reason: 'Source object has no native mapping; parsed record retained. Original availability is reported separately.' }],
      ...(rejection ? { rejection } : {}) };
  });
  return { namespace, source: { records, artifacts: read.artifacts, diagnostics: [] }, entries, mapping };
}

export type CountKind = EntityKind | "postmortem";
export type Counts = Record<CountKind, { read: number; imported: number; changed: number; skipped: number; rejected: number; "kept-private": number }>;
/** Account separately for active, inactive and unrepresented channel subscriptions. */
export interface SubscriberChannelCount { channel: string; read: number; carried: number; inactive?: number; notCarried: number }
export function subscriberChannelCounts(items: Accounting[], inactiveSorry = false): SubscriberChannelCount[] {
  const counts = new Map<string, SubscriberChannelCount>();
  for (const item of items) {
    if (item.kind !== "subscriber") continue;
    for (const channel of item.channels ?? []) {
      const count = counts.get(channel) ?? { channel, read: 0, carried: 0, notCarried: 0 };
      count.read += 1;
      if ((inactiveSorry && channel !== "Email") || (item.outcome !== "imported" && item.outcome !== "changed")) count.notCarried += 1;
      else if (item.subscriberState === "pending" || item.subscriberState === "deactivated") count.inactive = (count.inactive ?? 0) + 1;
      else if (item.subscriberState === "active" || channel === "Email") count.carried += 1;
      else count.notCarried += 1;
      counts.set(channel, count);
    }
  }
  return [...counts.values()].sort((a, b) => Number(b.channel === "Email") - Number(a.channel === "Email") || a.channel.localeCompare(b.channel));
}

/** Count children independently on each side of the reviewed mapping. An
 * overlapping parent appearing in both Statuspage collections counts once.
 * A rejected parent's updates were read but have no corresponding native effect. */
function statuspageChildCounts(plan: ImportPlan) {
  const counts = { uptimeRanges: { read: 0, carried: 0 }, incidentUpdates: { read: 0, carried: 0 }, maintenanceUpdates: { read: 0, carried: 0 } };
  for (const entry of plan.entries) {
    if (entry.erased) continue;
    const kind = entry.source.kind;
    if (kind !== "component" && kind !== "incident" && kind !== "maintenance") continue;
    const payload = entry.source.payload as { raw?: { incident_updates?: unknown[] }; statuspageUptime?: unknown[] };
    if (kind === "component") counts.uptimeRanges.read += payload.statuspageUptime?.length ?? 0;
    else counts[kind === "incident" ? "incidentUpdates" : "maintenanceUpdates"].read += payload.raw?.incident_updates?.length ?? 0;
    for (const effect of entry.effects) {
      const { tables } = effect.value as unknown as NativeValue;
      if (effect.targetKind === "component") {
        for (const component of tables.components) {
          if (typeof component.statuspage_uptime_json !== "string") continue;
          const stored = new Set((JSON.parse(component.statuspage_uptime_json) as Json[]).map(canonicalJson));
          counts.uptimeRanges.carried += (payload.statuspageUptime ?? []).filter(row => stored.has(canonicalJson(row as Json))).length;
        }
      } else if (effect.targetKind === "incident") counts.incidentUpdates.carried += tables.incident_updates.length;
      else if (effect.targetKind === "maintenance") counts.maintenanceUpdates.carried += tables.import_maintenance_updates?.length ?? 0;
    }
  }
  return counts;
}

export interface MoveInReport { /** For an upload of a source imported before: how the two lists differ. The names are the owner's alone. */ subscriberChangeCounts?: SubscriberChangeCounts; subscriberChanges?: SubscriberChanges; subscriberReconciliation?: SubscriberReconciliation; childCounts?: ReturnType<typeof statuspageChildCounts>; subscriberChannels: SubscriberChannelCount[]; limits:string[]; state: string; asOf: string; fingerprint: string; counts: Counts; items: Accounting[]; fieldLedger?: SorryField[]; /** How source rows arrive as native records (Sorry parents shown as groups). */ reconciliation?: RowReconciliation; cutover: CutoverPreview; unavailableAddresses: string[] }

/** The dry-run report, rebuilt from the reviewed plan so a saved job reports exactly what it applied. */
export function reportFromPlan(plan: ImportPlan, state = "dry run"): MoveInReport {
  plan = moveInPlan(plan);
  const items = plan.entries.flatMap(entry => {
    if (entry.erased) return [];
    const items = (entry.source.payload as { accounting?: Accounting[] }).accounting ?? [];
    // Catch-up can refuse a replacement after the source mapper described it.
    // Its final decision also applies to children owned by the refused target.
    const reason = entry.rejection?.startsWith("Native edit conflict") ? "Native edit conflict: it was changed in Lamp since the last import, so it stays as it is in Lamp." : entry.rejection;
    if ((plan.namespace === "statuspage" || plan.namespace === "instatus" || plan.namespace === "betterstack" || plan.namespace === "sorry" && entry.source.kind === "subscriber") && reason) {
      return items.map(item => item.outcome === "rejected" || item.outcome === "skipped" ? item
        : { ...item, outcome: "rejected" as const, reason });
    }
    return items;
  });
  const kinds = Object.keys(entityTables).filter(kind => !["page", "template", "update-template"].includes(kind) || kind === "template" && plan.namespace === "statuspage" || items.some(item => item.kind === kind));
  if (plan.namespace === "statuspage" || items.some(item => item.kind === "postmortem")) kinds.push("postmortem");
  const counts = Object.fromEntries((kinds as CountKind[]).map((kind) => [kind, { read: 0, imported: 0, changed: 0, skipped: 0, rejected: 0, "kept-private": 0 }])) as Counts;
  for (const item of items) { counts[item.kind as CountKind].read += 1; counts[item.kind as CountKind][item.outcome] += 1; }
  // Sorry parents become groups only. Count the native records the import
  // creates, including transformed records; Changed still discloses mappings.
  if (plan.namespace === "sorry") {
    for (const count of Object.values(counts)) count.imported = 0;
    for (const entry of plan.entries.filter(entry => !entry.erased)) for (const effect of entry.effects) {
      if (effect.targetKind in counts) counts[effect.targetKind as CountKind].imported += 1;
    }
  }
  const metadata = plan.entries.find((entry) => entry.source.kind === "metadata")?.source.payload as { raw?: { asOf?: string; subscriberCapacity?: { summaries: string[] } } } | undefined;
  const candidates = plan.entries.filter((entry) => !entry.erased && ["incident", "maintenance"].includes(entry.source.kind)).flatMap((entry) => entry.effects.map((effect) => ({ namespace: entry.source.namespace, sourceId: entry.source.sourceId, targetId: effect.targetId, targetKind: effect.targetKind, target: `${effect.targetKind}:${effect.targetId}`, publicAddresses: (entry.source.payload as { publicAddresses?: string[] }).publicAddresses, shortlink: (entry.source.payload as { raw?: { shortlink?: unknown } }).raw?.shortlink })));
  const { unavailable: unavailableAddresses } = resolvePublicAddresses(candidates);
  const limits=metadata?.raw?.subscriberCapacity?.summaries ?? [];
  const reconciliation = sorryRowReconciliation(plan);
  type PackedField = [number, string, number, string?, string?];
  const dictionary = (plan.entries.find(entry => entry.source.kind === "metadata")?.source.payload as {
    fieldLedgerDictionary?: { files: string[]; rules: Array<Pick<SorryField, "outcome" | "reason" | "action" | "target">> }
  } | undefined)?.fieldLedgerDictionary;
  const fieldLedger = plan.namespace === "sorry" ? plan.entries.flatMap(entry => entry.erased ? [] :
    ((entry.source.payload as { fieldLedger?: Array<SorryField | PackedField> }).fieldLedger ?? []).map(field => {
      if (!Array.isArray(field)) return field; // Earlier full-row ledger format.
      if (!dictionary?.rules[field[2]] || !dictionary.files[field[0]]) throw new Error("The saved field ledger is incomplete.");
      return { ...dictionary.rules[field[2]], file: dictionary.files[field[0]], path: field[1],
        kind: field[3] ?? entry.source.kind, sourceId: field[4] ?? entry.source.sourceId };
    })) : undefined;
  return { subscriberReconciliation: subscriberReconciliation(plan), ...(plan.namespace === "statuspage" ? { childCounts: statuspageChildCounts(plan) } : {}), ...(fieldLedger ? { fieldLedger } : {}), subscriberChannels: subscriberChannelCounts(items, sorryIntake(plan).inactive), limits, cutover: cutoverFromPlan(plan), unavailableAddresses, state, asOf: metadata?.raw?.asOf ?? "", fingerprint: plan.fingerprint, counts, items, ...(reconciliation ? { reconciliation } : {}) };
}
