import { inactiveReason, type Exclusion } from "./sorry/subscribers";
import { mergeComponentUptime, type StatuspageUptime } from "./component-uptime";
import type { OwnedPageSubscriber, SourceSubscriberHere } from "./ownership.repository";
import { mapStatuspageSubscriber, reconcileStatuspageSubscribers } from "./statuspage-subscribers";
import { keepStopped, type Stops } from "./stopped-subscribers";
import type { PublishedIncidentComponentChange } from "../../shared/incident-component-changes";
import { mapPageSettings, type ImportedPageSettings } from "./page-settings";
import { defaultMaintenanceAutomation } from "../maintenance/automation.repository";
import { validImportEmail } from "../subscribers/destination";
import { planSubscriberCapacity, type SubscriberCounts } from "../subscribers/limits";
import { attachPostmortem } from "./postmortems";
import { mapTemplates } from "./templates";
import { mostSevereState, type ComponentState, type IncidentLifecycle } from "../../shared/domain";
import { sha256 } from "../../../../modules/import-kit/src/d1/index.ts";
import type { NativeStatuspageUpdate } from "./imported-update.repository";
import type { SourceData, SourceIncident, SourceSubscriber, SubscriberList } from "./source";

export type Row = Record<string, string | number | null>;
export type EntityKind = "page" | "group" | "component" | "incident" | "maintenance" | "subscriber" | "template" | "update-template";
export interface NativeValue { tables: Record<string, Row[]> }
/** `channels`: on a subscriber, every channel the source row had (Email, SMS / phone, Slack and so on), so the report counts
 * by channel what arrived subscribed, stayed inactive or could not be represented. */
export interface Accounting { exclusion?: Exclusion; kind: string; sourceId: string; name: string; outcome: "imported" | "changed" | "skipped" | "rejected" | "kept-private"; reason: string; sourceOnlyFields?: string[]; channels?: string[]; subscriberState?: "active" | "pending" | "deactivated" }
/** A source subscriber mode as the report's channel label. */
export const subscriberChannel = (mode: string) => ({ email: "Email", sms: "SMS / phone", webhook: "Webhook", slack: "Slack", teams: "Microsoft Teams" } as Record<string, string>)[mode] ?? mode;
export interface Snapshot {
  page?: ImportedPageSettings;
  ownedPageSubscribers?: Map<string, OwnedPageSubscriber>;
  ownedPageSubscribersByDestination?: Map<string, OwnedPageSubscriber>;
  /** Everybody earlier imports of the same page brought, whatever their state here. */
  sourceSubscribers?: SourceSubscriberHere[];
  /** Those of them whose record the source's complete list no longer names, by address. */
  formerRecords?: Map<string, SourceSubscriberHere>;
  /** Who of them stopped news. Sorry's inactive intake keeps opt-outs of its own. */
  stops?: Stops;
  savedUptime?: Record<string, StatuspageUptime[]>;
  savedClaims?: Record<string, Claim[]>;
  smsCountries?: string[];
  subscriberCounts: SubscriberCounts;
  incidentIncludeReport?: boolean;
  maxGroupOrder: number;
  maxComponentOrder: number;
  lastReference: { INC: number; SCH: number };
  allocated: Set<string>;
  /** The public reference of each incident and maintenance window already here. */
  references: Map<string, string>;
  /** The display order of each component and group already here. */
  orders: Map<string, number>;
  /** Explicit page positions of standalone components already here. */
  pageOrders: Map<string, number>;
  /** Each subscribed address, with its subscriber when an active import created it. */
  destinations: Map<string, string | null>;
  countedDestinations?: Set<string>;
  // Only the explicit inactive intake distinguishes its own holds from
  // local opt-outs. Never treat another import's deactivation as our hold.
  sorryHolds?: Map<string, { destination: string; mode: string; choices: string }>;
  /** Each template name, with its template when an active import created it. */
  templateNames?: Map<string, string | null>;
  /** How often each source record was kept by an undo and then deleted here, by `kind:sourceId`. */
  deletedAfterUndo?: Map<string, number>;
}
export interface Mapped { historyHash?: string; kind: EntityKind; sourceId: string; retainedSourceId?: string; value?: NativeValue; accounting: Accounting[]; subscriberCapacity?: { overLimit: boolean; summaries: string[] } }

/** Each native table group an imported entity owns, keyed by its owning column. */
export const entityTables: Record<EntityKind, Record<string, string>> = {
  page: { statuspage_import_page_values: "id" },
  group: { component_groups: "id" },
  component: { components: "id", component_claim_events: "component_id", component_state_history: "component_id" },
  incident: { incidents: "id", incident_components: "incident_id", incident_updates: "incident_id", incident_reports: "incident_id" },
  maintenance: { maintenance: "id", maintenance_components: "maintenance_id" },
  template: { incident_templates: "id", incident_template_components: "template_id" },
  "update-template": { incident_templates: "id", incident_template_components: "template_id" },
  subscriber: { subscribers: "id", subscriber_components: "subscriber_id", incident_subscriptions: "subscriber_id" },
};

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** A canonical ULID whose time part is the source record's own time and whose
 * random part is derived from its source identity, so a re-plan names the
 * same native records. */
export function stableId(key: string, at: string, namespace = "statuspage") {
  let time = Math.max(0, Date.parse(at) || 0), prefix = "";
  for (let index = 0; index < 10; index += 1) { prefix = CROCKFORD[time % 32] + prefix; time = Math.floor(time / 32); }
  const digest = sha256(`${namespace}:${key}`);
  let suffix = "";
  for (let index = 0; index < 16; index += 1) suffix += CROCKFORD[parseInt(digest.slice(index * 2, index * 2 + 2), 16) % 32];
  return prefix + suffix;
}

const componentStates: Record<string, ComponentState> = { "": "Operational", operational: "Operational", degraded_performance: "Degraded performance", partial_outage: "Partially unavailable", major_outage: "Major outage", under_maintenance: "Under maintenance" };
const impactStates: Record<string, ComponentState> = { none: "Operational", minor: "Degraded performance", major: "Partially unavailable", critical: "Major outage", maintenance: "Under maintenance" };
const lifecycles: Record<string, IncidentLifecycle> = { investigating: "Investigating", identified: "Identified", monitoring: "Monitoring", resolved: "Resolved", postmortem: "Resolved" };
// Cut by code points, as the schema's length() checks count, so a cut never
// splits a surrogate pair into text that D1 cannot store and read back.
const clip = (value: string, limit: number) => { const points = Array.from(value); return points.length > limit ? `${points.slice(0, limit - 1).join("")}…` : value; };
const at = (update: { display_at?: string | null; created_at: string }) => new Date(update.display_at ?? update.created_at).toISOString();
const iso = (value: string) => new Date(value).toISOString();
const bySourcePosition = (a: { id: string; position: number }, b: { id: string; position: number }) =>
  a.position - b.position || a.id.localeCompare(b.id);

export interface Claim { componentId: string; causeType: "standing-claim" | "incident" | "maintenance"; causeId: string | null; state: ComponentState | null; changedAt: string }

/** Plans every native record of one move-in. Retroactive: published times are
 * the source's times, state history is derived from those claims, and nothing
 * here queues a notification. */
export function mapSource(data: SourceData, snapshot: Snapshot, operatorId: string, asOf: string, namespace = "statuspage"): Mapped[] {
  const identify = (key: string, at: string) => stableId(key, at, namespace);
  // A record deleted here after an undo keeps its identity in the deletion's trace. The same record of a later copy
  // is a new one here, with an identity every further copy derives alike.
  const identifyRecord = (kind: "group" | "component" | "incident", sourceId: string) => {
    const times = snapshot.deletedAfterUndo?.get(`${kind}:${sourceId}`);
    return times ? (key: string, at: string) => stableId(key, at, `${namespace}:after-deletion-${times}`) : identify;
  };
  const results: Mapped[] = [];
  if (data.page) results.push(mapPageSettings(data.page, snapshot.page));
  const statuspage = namespace === "statuspage" && !data.publicFeed;
  const orderedGroups = [...data.groups].sort(bySourcePosition);
  const orderedComponents = [...data.components].sort(bySourcePosition);
  const groupIds = new Map(orderedGroups.map(group => [group.id, identifyRecord("group", group.id)(`group:${group.id}`, group.created_at)]));
  const nativeGroupId = (id: string | null | undefined) => id ? groupIds.get(id) ?? null : null;
  const pageEntries = orderedGroups.map(({ id, position }) => ({ kind: "group", id, position }));
  if (data.sharedComponentPositions) {
    for (const { id, position, group_id } of orderedComponents) {
      if (!group_id) pageEntries.push({ kind: "component", id, position });
    }
    pageEntries.sort(bySourcePosition);
  }
  let nextPageOrder = snapshot.maxGroupOrder;
  for (const order of snapshot.pageOrders.values()) nextPageOrder = Math.max(nextPageOrder, order);
  // Existing rows keep their native slots during catch-up. New entries use
  // the ordered slots after the current groups and positioned standalone rows.
  const pageOrder = new Map(pageEntries.map(({ kind, id }) => [`${kind}:${id}`, ++nextPageOrder]));
  for (const group of orderedGroups) {
    const id = groupIds.get(group.id)!;
    const name = clip(group.name, 120);
    results.push({ kind: "group", sourceId: group.id, value: { tables: { component_groups: [{ id, name, ...(statuspage && group.description != null ? { description: group.description } : {}), display_order: snapshot.orders.get(id) ?? pageOrder.get(`group:${group.id}`)!, created_at: statuspage ? iso(group.created_at) : asOf, updated_at: statuspage ? iso(group.updated_at ?? group.created_at) : asOf }] } },
      accounting: [{ kind: "group", sourceId: group.id, name: group.name, outcome: name === group.name ? "imported" : "changed", reason: name === group.name ? "Group and its order carried over." : "Group name shortened to 120 characters." }] });
  }

  const components = new Map<string, { id: string; name: string; created: string }>();
  const componentAccounting = new Map<string, Accounting[]>();
  for (const component of orderedComponents) {
    // A public feed may not say when a component began: its identity stays stable, and Lamp's record of it begins with this import.
    const begins = data.publicFeed === true && !component.created_at;
    components.set(component.id, { id: identifyRecord("component", component.id)(`component:${component.id}`, begins ? "1970-01-01T00:00:00.000Z" : component.created_at), name: clip(component.name, 120), created: iso(begins ? asOf : component.created_at) });
    const notes: string[] = [];
    if (component.group_id && !groupIds.has(component.group_id)) notes.push("its group was not in the saved responses, so it is ungrouped");
    if (clip(component.name, 120) !== component.name) notes.push("its name was shortened to 120 characters");
    if (clip(component.description ?? "", 500) !== (component.description ?? "")) notes.push("its description was shortened to 500 characters");
    const ranges = data.statuspageUptime?.[component.id];
    componentAccounting.set(component.id, [{ kind: "component", sourceId: component.id, name: component.name, outcome: notes.length ? "changed" : "imported", reason: (notes.length ? `Imported; ${notes.join("; ")}.` : "Component, description and order carried over.") + (ranges ? ` ${ranges.length} Statuspage uptime range(s) retained with their reported percentages and outage seconds.` : "") }]);
  }
  const claims: Claim[] = [];

  // A record this source already imported keeps its public reference when a
  // catch-up replaces it; only new records take the next free number.
  const references = (namespace: "INC" | "SCH") => {
    let next = snapshot.lastReference[namespace];
    return (id: string) => {
      const existing = snapshot.references.get(id);
      if (existing) return existing;
      do next += 1; while (snapshot.allocated.has(`${namespace}-${next}`));
      return `${namespace}-${next}`;
    };
  };
  const nextIncident = references("INC"), nextMaintenance = references("SCH");

  for (const incident of [...data.incidents].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id))) {
    const own = identifyRecord("incident", incident.id);
    const mapped = mapIncident(incident, components, claims, operatorId, asOf, nextIncident, own, namespace, data.publicFeed === true);
    attachPostmortem(mapped, incident, operatorId, asOf, own);
    results.push(mapped);
  }
  for (const window of [...data.maintenance].sort((a, b) => (a.scheduled_for ?? a.created_at).localeCompare(b.scheduled_for ?? b.created_at) || a.id.localeCompare(b.id))) {
    results.push(mapMaintenance(window, components, claims, operatorId, asOf, nextMaintenance, identify, namespace === "statuspage"));
  }

  // Components carry their whole derived history, so they are planned after
  // every claim is known; the plan still applies them before what cites them.
  const componentResults: Mapped[] = [];
  // Source reports present in this capture replace their old claims. All
  // other reports still exist in Lamp and continue contributing to uptime.
  const suppliedCauses = new Set(results.flatMap(row =>
    row.value && (row.kind === "incident" || row.kind === "maintenance")
      ? [row.value.tables[row.kind === "incident" ? "incidents" : "maintenance"][0].id] : []));
  orderedComponents.forEach((component, index) => {
    const native = components.get(component.id)!;
    const ranges = mergeComponentUptime(snapshot.savedUptime?.[native.id] ?? [], data.statuspageUptime?.[component.id] ?? []);
    const groupId = nativeGroupId(component.group_id);
    const placement = groupId === null ? (snapshot.orders.has(native.id)
      ? snapshot.pageOrders.get(native.id) : pageOrder.get(`component:${component.id}`)) : undefined;
    const retained = (snapshot.savedClaims?.[native.id] ?? []).filter(claim => !suppliedCauses.has(claim.causeId));
    const own = [...retained, ...claims.filter(claim => claim.componentId === native.id)];
    own.sort((a, b) => a.changedAt.localeCompare(b.changedAt) || (statuspage
      ? a.causeType.localeCompare(b.causeType) || (a.causeId ?? "").localeCompare(b.causeId ?? "") : 0));
    const historyHash = statuspage && own.length ? sha256(JSON.stringify(own.map(claim => [claim.causeType, claim.causeId, claim.changedAt, claim.state]))) : undefined;
    const currentClaims = new Map<string, ComponentState>();
    for (const claim of own) {
      if (claim.changedAt > asOf) break;
      const key = `${claim.causeType}:${claim.causeId}`;
      if (claim.state) currentClaims.set(key, claim.state); else currentClaims.delete(key);
    }
    const claimed = mostSevereState([...currentClaims.values()]);
    const reported = componentStates[component.status];
    // Preserve unexplained current degradation without leaving a competing standing
    // claim behind when an imported incident already accounts for that same state.
    const standing = component.status && reported !== "Operational" && (namespace !== "statuspage"
      || (statuspage && claimed !== reported && mostSevereState([reported, claimed]) === reported));
    if (standing) own.push({ componentId: native.id, causeType: "standing-claim", causeId: null, state: reported, changedAt: asOf });
    if (statuspage && claimed !== reported) {
      const note = componentAccounting.get(component.id)![0];
      note.outcome = "changed";
      note.reason += standing ? " The current source state is a standing claim from the import instant." : " The imported open records imply a more severe state than the component response; the public page follows those records.";
    }
    const created = [native.created, ...own.map((claim) => claim.changedAt)].sort()[0];
    const history = deriveHistory(native.id, created, own, operatorId, asOf, identify);
    componentResults.push({ kind: "component", historyHash, sourceId: component.id, accounting: componentAccounting.get(component.id)!, value: { tables: {
      components: [{ id: native.id, group_id: groupId, name: native.name, description: clip(component.description ?? "", 500), internal: 0, ...(component.only_show_if_degraded ? { only_show_if_degraded: 1 } : {}), display_order: snapshot.orders.get(native.id) ?? snapshot.maxComponentOrder + index + 1, ...(placement === undefined ? {} : { page_order: placement }), note: "",
        ...(statuspage && component.showcase !== undefined ? { statuspage_showcase: Number(component.showcase) } : {}),
        ...(ranges.length ? { statuspage_uptime_json: JSON.stringify(ranges) } : {}),
        ...(statuspage && component.start_date ? { uptime_start_date: component.start_date } : {}), created_at: statuspage ? native.created : created, updated_at: statuspage ? iso(component.updated_at ?? component.created_at) : asOf }],
      ...(standing ? { component_standing_claims: [{ id: identifyRecord("component", component.id)(`standing:${component.id}`, statuspage ? native.created : asOf), component_id: native.id, state: componentStates[component.status], operator_id: operatorId, created_at: asOf, updated_at: asOf }] } : {}),
      component_claim_events: history.events,
      component_state_history: history.history,
    } } });
  });

  const occupiedDestinations = snapshot.countedDestinations ?? new Set(snapshot.destinations.keys());
  const seenStatuspageDestinations = new Map<string, { sourceId: string; choices: string }>();
  const suppliedPageSubscribers = new Set(data.subscribers.filter(row => !row.incident_id).map(row => row.id));
  const subscribers = namespace === "statuspage" ? reconcileStatuspageSubscribers(data.subscribers) : data.subscribers;
  const subscriberResults = subscribers.map(subscriber => {
    if (namespace !== "statuspage") return mapSubscriber(subscriber, components, snapshot, asOf, identify, namespace, data.inactiveSorryPage);
    const incident = subscriber.incident_id ? results.find(row => row.kind === "incident" && row.sourceId === subscriber.incident_id)?.value?.tables.incidents?.[0] : undefined;
    return mapStatuspageSubscriber(subscriber, components, snapshot, asOf, identify, seenStatuspageDestinations, suppliedPageSubscribers, incident);
  });
  if (snapshot.stops) keepStopped(subscriberResults, data.subscribers, snapshot.stops, occupiedDestinations);
  {
    const candidates = subscriberResults.flatMap(row => {
      const native = row.value?.tables.subscribers[0];
      if (!native || native.state === "deactivated" || occupiedDestinations.has(String(native.destination))) return [];
      const channel = native.sms_kind === 1 ? "sms" as const : native.channel === "webhook" ? "webhook" as const : "email" as const;
      return [{ channel, row }];
    });
    const capacity = planSubscriberCapacity(snapshot.subscriberCounts, candidates);
    for(const item of capacity.refused) {
      delete item.row.value;
      item.row.accounting=[{...item.row.accounting[0],outcome:"rejected",reason:"over the subscriber limit"}];
    }
    if(subscriberResults.length) subscriberResults[0].subscriberCapacity={overLimit:capacity.refused.size>0,summaries:capacity.summaries};
  }
  const templates = mapTemplates(data, components, snapshot, operatorId, asOf, identify);
  const order: EntityKind[] = ["group", "component", "incident", "maintenance", "template", "update-template", "subscriber"];
  return [...results, ...componentResults, ...templates, ...subscriberResults].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

function mapIncident(incident: SourceIncident, components: Map<string, { id: string; name: string }>, claims: Claim[], operatorId: string, asOf: string, reference: (id: string) => string, identify: typeof stableId, namespace: string, publicFeed: boolean): Mapped {
  const statuspage = namespace === "statuspage";
  const independentImpact = statuspage || publicFeed;
  // The public reader checks scope before the owner's selection. A management
  // export must explicitly show an empty scope, regardless of extra fields.
  const formerNames = statuspage && publicFeed ? incident.former_components : undefined;
  const pageWide = formerNames !== undefined || (statuspage && !publicFeed && incident.components?.length === 0 &&
    incident.incident_updates.every(update => !update.affected_components?.length));
  const allowUnattached = pageWide || publicFeed || (namespace === "sorry" && incident.impact === "none");
  const wholeSourceText = statuspage || namespace === "sorry";
  const sourceEndedAt = ["betterstack", "sorry"].includes(namespace) || (statuspage && incident.status === "resolved") ? incident.resolved_at : null;
  const name = incident.name;
  const updates = [...incident.incident_updates].sort((a, b) => at(a).localeCompare(at(b)) || a.id.localeCompare(b.id));
  if (!updates.length) return { kind: "incident", sourceId: incident.id, accounting: [{ kind: "incident", sourceId: incident.id, name, outcome: "rejected", reason: "No published updates to carry." }] };
  if (statuspage && !publicFeed) {
    const referenced = [...(incident.components ?? []).map(component => component.id),
      ...updates.flatMap(update => (update.affected_components ?? []).map(component => component.code))];
    const missing = [...new Set(referenced.filter(id => !components.has(id)))];
    if (missing.length) return { kind: "incident", sourceId: incident.id, accounting: [{
      kind: "incident", sourceId: incident.id, name, outcome: "rejected",
      reason: `Its component scope cannot be preserved. Missing from components.json: ${missing.join(", ")}.`,
    }] };
  }
  const id = identify(`incident:${incident.id}`, incident.created_at);
  // The source's resolved state outranks the order of its update times: an update stamped after the resolution
  // cannot reopen the incident, so the resolution ends its component claims and its lifecycle stays Resolved.
  const resolvedUpdates = updates.filter((update) => lifecycles[update.status] === "Resolved");
  const lastLifecycle = updates.reduce<IncidentLifecycle>((current, update) => lifecycles[update.status] ?? current, "Investigating");
  const reopenedByLateUpdate = incident.status === "resolved" && lastLifecycle !== "Resolved";
  const sourceResolvedAt = reopenedByLateUpdate ? iso(incident.resolved_at ?? (resolvedUpdates.length ? at(resolvedUpdates[resolvedUpdates.length - 1]) : at(updates[updates.length - 1]))) : null;
  const claimEndsAt = sourceEndedAt ? iso(sourceEndedAt) : sourceResolvedAt;
  const notes = new Set<string>();
  if (statuspage && incident.metadata && Object.keys(incident.metadata).length) notes.add("metadata is retained in the source journal only; external attachments are not copied");
  const current = new Map<string, ComponentState>();
  const peak: ComponentState[] = [];
  // Statuspage impact is the recorded incident severity, not component evidence.
  for (const listed of independentImpact ? [] : incident.components ?? []) if (components.has(listed.id)) current.set(listed.id, impactStates[incident.impact ?? "minor"] ?? "Degraded performance");
  // A public feed's incident names its components even where no update states theirs.
  const listedNames = independentImpact ? (incident.components ?? []).flatMap((entry) => components.has(entry.id) ? [components.get(entry.id)!.name] : []) : [];
  const rows: Row[] = [];
  let lifecycle: IncidentLifecycle = "Investigating";
  let resolvedAt: string | null = null;
  for (const update of updates) {
    const changes: PublishedIncidentComponentChange[] = [];
    for (const affected of update.affected_components ?? []) {
      const component = components.get(affected.code);
      if (!component) {
        notes.add(`update ${update.id}: affected component ${affected.code} was absent from the saved components`);
        continue;
      }
      const newState = componentStates[affected.new_status];
      if (statuspage) {
        const previousState = affected.old_status ? componentStates[affected.old_status] : current.get(affected.code);
        if (previousState) changes.push({ componentId: component.id, name: affected.name || component.name, previousState, newState, internal: false });
        else notes.add(`update ${update.id}: no previous state for ${affected.code}; only its resulting state can be carried`);
      }
      current.set(affected.code, newState);
    }
    lifecycle = lifecycles[update.status] ?? lifecycle;
    const publishedAt = at(update);
    for (const [code, state] of current) {
      peak.push(state);
      // Better Stack's report end and message publication are independent.
      // Preserve its explicit affected states until the report ends, without
      // inventing a resolution message or moving a source message's timestamp.
      if (!claimEndsAt || publishedAt < claimEndsAt) claims.push({ componentId: components.get(code)!.id, causeType: "incident", causeId: id, state: !claimEndsAt && lifecycle === "Resolved" ? null : state, changedAt: publishedAt });
    }
    if (lifecycle === "Resolved") resolvedAt = publishedAt;
    const body = (update.body ?? "").trim() || name, points = Array.from(body);
    // Keep the bounded native wording at a word boundary. The full published
    // Statuspage message travels with the native update in a product backup.
    const prefix = points.slice(0, 250).join("");
    const boundary = body.length > prefix.length && !/\s/u.test(body[prefix.length] ?? "") ? prefix.search(/\s+\S*$/u) : prefix.length;
    const impact = wholeSourceText ? boundary > 0 ? prefix.slice(0, boundary).trimEnd() : "Imported update" : clip(body, 250);
    const details = wholeSourceText ? "" : points.length > 250 ? clip(points.slice(249).join(""), 500) : "";
    if (wholeSourceText && body !== impact) notes.add("long update text is retained in full with its imported history");
    if (!wholeSourceText && points.length > 749) notes.add("long update text was shortened to Lamp's update fields");
    const stated = [...current.keys()].map((code) => components.get(code)!.name);
    const names = formerNames ?? (stated.length ? stated : listedNames);
    const affectedAudience = clip(names.length ? `Customers using ${names.join(", ")}` : "All customers", 250);
    const createdAt = statuspage ? iso(update.created_at) : asOf;
    const updatedAt = statuspage ? iso(update.updated_at ?? update.created_at) : asOf;
    let presentation: NativeStatuspageUpdate | undefined;
    if (statuspage && !publicFeed) {
      const wording = update.body?.trim() ? update.body : name;
      const audienceCodes = stated.length ? [...current.keys()] : (incident.components ?? []).map(row => row.id);
      presentation = {
        status: update.status, incidentCreatedAt: iso(incident.created_at), createdAt,
        updatedAt: update.updated_at === null ? null : updatedAt, displayAt: update.display_at ? publishedAt : null,
        ...(wording !== impact ? { fullBody: wording } : {}),
        ...(!update.body?.trim() ? { blankBody: update.body } : {}),
        affectedAudience, audienceComponentIds: [...new Set(audienceCodes.map(code => components.get(code)!.id))],
      };
    }
    rows.push({ id: identify(`incident-update:${update.id}`, publishedAt), ...(statuspage ? { statuspage_id: update.id } : {}), incident_id: id, lifecycle, affected_audience: affectedAudience, customer_impact: impact, what_still_works: "", details, next_update_at: null, published_at: publishedAt, author_operator_id: operatorId, corrects_update_id: null, is_retroactive: 1,
      ...(changes.length ? { component_changes_json: JSON.stringify(changes) } : {}),
      ...(presentation ? { statuspage_update_json: JSON.stringify(presentation) } : {}),
      created_at: createdAt, updated_at: updatedAt });
  }
  if (reopenedByLateUpdate) { lifecycle = "Resolved"; resolvedAt = sourceResolvedAt; }
  if (claimEndsAt) for (const code of current.keys()) claims.push({ componentId: components.get(code)!.id, causeType: "incident", causeId: id, state: null, changedAt: claimEndsAt });
  if (independentImpact && incident.components?.some(component => !current.has(component.id))) notes.add("a listed component has no explicit state in the saved updates; no component claim was invented from the incident impact");
  // Keep the listed association even if Statuspage never recorded a change.
  // Operational is the neutral attachment value and creates no historical transition.
  if (statuspage) for (const listed of incident.components ?? []) {
    if (components.has(listed.id) && !current.has(listed.id)) current.set(listed.id, "Operational");
  }
  const firstPublished = at(updates[0]);
  const attached = [...current.entries()].map(([code, state]) => ({ id: identify(`incident-component:${incident.id}:${code}`, firstPublished), incident_id: id, component_id: components.get(code)!.id, component_name: components.get(code)!.name, state, relationship: "Primary", created_at: asOf, updated_at: asOf, published_at: firstPublished }));
  if (!attached.length && !allowUnattached) return { kind: "incident", sourceId: incident.id, accounting: [{ kind: "incident", sourceId: incident.id, name, outcome: "rejected", reason: independentImpact ? "No affected component with an explicit source state resolves in the saved responses; incident impact is not component-state evidence." : "It names no component in the saved responses; Lamp incidents attach at least one." }] };
  if (statuspage && lifecycles[incident.status]) lifecycle = lifecycles[incident.status];
  if (pageWide && lifecycle !== "Resolved") notes.add("Attach a component before publishing the next update in Lamp; its imported history remains page-wide");
  const title = clip(name, 250);
  if (title !== name) notes.add("the title was shortened to 250 characters");
  return { kind: "incident", sourceId: incident.id, value: { tables: {
    incidents: [{ id, reference: reference(id), title, lifecycle, ...(pageWide ? { statuspage_page_wide: 1 } : {}), opened_at: iso(incident.started_at ?? incident.created_at), resolved_at: lifecycle === "Resolved" ? (incident.resolved_at ? iso(incident.resolved_at) : resolvedAt) : null, created_by_operator_id: operatorId, deleted_at: null, deletion_reason: null, created_at: statuspage ? iso(incident.created_at) : asOf, updated_at: statuspage ? iso(incident.updated_at ?? incident.created_at) : asOf, peak_impact: mostSevereState(peak), ...(independentImpact && ["none", "minor", "major", "critical"].includes(incident.impact ?? "") ? { impact_override: incident.impact! } : {}) }],
    incident_components: attached,
    incident_updates: rows,
  } }, accounting: [{ kind: "incident", sourceId: incident.id, name, outcome: notes.size ? "changed" : "imported", reason: `${updates.length} update${updates.length === 1 ? "" : "s"} at their original times, notifying no one${notes.size ? `; ${[...notes].join("; ")}` : ""}.` }] };
}

function mapMaintenance(window: SourceIncident, components: Map<string, { id: string; name: string }>, claims: Claim[], operatorId: string, asOf: string, reference: (id: string) => string, identify: typeof stableId, statuspage: boolean): Mapped {
  const name = window.name;
  const startsAt = window.scheduled_for ? iso(window.scheduled_for) : null, endsAt = window.scheduled_until ? iso(window.scheduled_until) : null;
  if (!startsAt || !endsAt || endsAt <= startsAt) return { kind: "maintenance", sourceId: window.id, accounting: [{ kind: "maintenance", sourceId: window.id, name, outcome: "rejected", reason: "It has no valid scheduled window." }] };
  const id = identify(`maintenance:${window.id}`, startsAt);
  const attached = [...new Set([...(window.components ?? []).map((component) => component.id), ...window.incident_updates.flatMap((update) => (update.affected_components ?? []).map((affected) => affected.code))])].filter((code) => components.has(code));
  if (!attached.length) return { kind: "maintenance", sourceId: window.id, accounting: [{ kind: "maintenance", sourceId: window.id, name, outcome: "rejected", reason: "It names no component in the saved responses." }] };
  // A window already over is history, whatever its source status: importing it
  // as Scheduled would make Lamp announce its start and end now.
  const { scheduled_auto_in_progress: autoStart, scheduled_auto_completed: autoComplete } = window;
  const manualScheduled = window.status === "scheduled" && autoStart === false;
  const manualRunning = ["in_progress", "verifying"].includes(window.status) && autoComplete === false;
  const state = window.status === "cancelled" ? "Cancelled" : manualScheduled ? "Scheduled" : manualRunning ? "In progress"
    : endsAt <= asOf || window.status === "completed" ? "Completed" : startsAt <= asOf ? "In progress" : "Scheduled";
  const completedAt = state === "Completed" ? (window.resolved_at ? iso(window.resolved_at) : endsAt) : null;
  for (const code of attached) {
    if (state === "Scheduled" || state === "Cancelled") continue;
    claims.push({ componentId: components.get(code)!.id, causeType: "maintenance", causeId: id, state: "Under maintenance", changedAt: startsAt });
    if (completedAt) claims.push({ componentId: components.get(code)!.id, causeType: "maintenance", causeId: id, state: null, changedAt: completedAt });
  }
  const sourceState = ({ scheduled: "Scheduled", in_progress: "In progress", verifying: "In progress", completed: "Completed", cancelled: "Cancelled" } as Record<string, string>)[window.status];
  // A missing pair keeps the legacy no-sidecar value. When one switch is
  // provided, the other keeps the behavior it would have without a sidecar.
  const automation = autoStart != null || autoComplete != null ? [{
    maintenance_id: id,
    auto_start: Number(autoStart ?? defaultMaintenanceAutomation.autoStart),
    auto_complete: Number(autoComplete ?? defaultMaintenanceAutomation.autoComplete),
  }] : undefined;
  const notes: string[] = [];
  if (sourceState !== state) notes.push(`source status ${window.status} became ${state} at the review instant`);
  if (statuspage) {
    const sourceOnly = (["scheduled_remind_prior", "auto_transition_deliver_notifications_at_start", "auto_transition_deliver_notifications_at_end", "auto_transition_to_maintenance_state", "auto_transition_to_operational_state"] as const)
      .filter(field => window[field] != null);
    if (sourceOnly.length) notes.push(`Lamp applies its own reminder, notice and component policies; these per-window choices are journal-only: ${sourceOnly.join(", ")}`);
  }
  if (window.status === "verifying") notes.push("Verifying is an In progress window in Lamp; updates retain their original Verifying label");
  if (Array.from(name).length > 250) notes.push("the window title was shortened to 250 characters");
  if (statuspage && window.metadata && Object.keys(window.metadata).length) notes.push("metadata is retained in the source journal only; external attachments are not copied");
  for (const code of new Set([...(window.components ?? []).map(item => item.id), ...window.incident_updates.flatMap(update => (update.affected_components ?? []).map(item => item.code))])) {
    if (!components.has(code)) notes.push(`affected component ${code} was absent from the saved components`);
  }
  const history = window.incident_updates.map(update => {
    const changes = (update.affected_components ?? []).map(change =>
      statuspage ? { ...change, nativeId: components.get(change.code)?.id } : change);
    const metadata = statuspage ? {
      createdAt: iso(update.created_at),
      updatedAt: update.updated_at === null ? null : iso(update.updated_at ?? update.created_at),
      displayAt: update.display_at ? iso(update.display_at) : null,
      ...(update.body === null ? { bodyWasNull: true } : {}),
    } : {};
    return {
      id: identify(`maintenance-update:${update.id}`, at(update)), ...(statuspage ? { statuspage_id: update.id } : {}), maintenance_id: id,
      body: update.body ?? "", published_at: at(update),
      source_states: JSON.stringify({ status: update.authored_status === null ? null : update.status, components: changes, ...metadata }),
    };
  }).sort((a, b) => a.published_at.localeCompare(b.published_at) || a.id.localeCompare(b.id));
  const updated = window.updated_at ? iso(window.updated_at) : (history.at(-1)?.published_at ?? iso(window.created_at));
  return { kind: "maintenance", sourceId: window.id, value: { tables: {
    maintenance: [{ id, reference: reference(id), title: clip(name, 250), state, starts_at: startsAt, ends_at: endsAt, completed_at: completedAt, created_by_operator_id: operatorId, created_at: statuspage ? iso(window.created_at) : asOf, updated_at: statuspage ? updated : asOf }],
    ...(automation ? { maintenance_automation: automation } : {}),
    ...(history.length ? { import_maintenance_updates: history } : {}),
    maintenance_components: attached.map((code) => ({ id: identify(`maintenance-component:${window.id}:${code}`, startsAt), maintenance_id: id, component_id: components.get(code)!.id, component_name: components.get(code)!.name, state: "Under maintenance", created_at: asOf, updated_at: asOf })),
  } }, accounting: [{ kind: "maintenance", sourceId: window.id, name, outcome: notes.length ? "changed" : "imported", reason: [`${state} window with ${window.incident_updates.length} source updates. The import sends no notice.${["Scheduled", "In progress"].includes(state) ? ` Lamp tells its own subscribers when it ${state === "Scheduled" ? "starts and " : ""}ends, so turn the source's notices for it off when you switch over.` : ""}`, ...notes].join(" ") }] };
}

export function inactiveSubscriberId(pageId: string, sourceId: string) {
  return stableId(`inactive:${pageId}:${sourceId}`, "1970-01-01T00:00:00.000Z", "sorry");
}

/** Inactive intake uses the same atomic subscriber and choice target as live
 * imports, with a separate identity so a catch-up cannot switch modes. */
export function mapSubscriber(subscriber: SourceSubscriber, components: Map<string, { id: string }>, snapshot: Pick<Snapshot, "destinations" | "countedDestinations" | "sorryHolds" | "formerRecords">, asOf: string, identify: typeof stableId, namespace: string, inactivePage?: string): Mapped {
  const channels = [subscriberChannel(subscriber.mode)];
  const skip = (reason: string, exclusion?: Exclusion): Mapped => ({ kind: "subscriber", sourceId: subscriber.id, accounting: [{ kind: "subscriber", sourceId: subscriber.id, name: subscriber.email ? "Email subscriber" : `${subscriber.mode} subscriber`, outcome: "skipped", reason, channels, ...(namespace === "sorry" && exclusion ? { exclusion } : {}) }] });
  if (subscriber.mode !== "email") return skip(`Lamp carries email subscribers; ${subscriber.mode} subscribers subscribe again here.`);
  const email = validImportEmail(subscriber.email);
  if (!email) return skip("No valid email address.", "invalid");
  if (subscriber.quarantined_at) return skip("Quarantined at the source after delivery failures.");
  // Keyed on the source record alone, so every plan of it names the same native
  // subscriber; the one this source already imported is not someone else's.
  const since = subscriber.created_at ?? "1970-01-01T00:00:00.000Z";
  // Someone who left and subscribed again has a new record there and one row here. The new record takes that row over;
  // the door refuses it when the person changed that row in Lamp.
  const earlier = snapshot.formerRecords?.get(email), retainedSourceId = earlier && snapshot.destinations.get(email) === earlier.id ? earlier.sourceId : undefined;
  const id = inactivePage ? inactiveSubscriberId(inactivePage, subscriber.id) : retainedSourceId ? earlier!.id : identify(`subscriber:${subscriber.id}`, since);
  const held = snapshot.sorryHolds?.get(id)?.destination;
  if (held && held !== email) return skip("The stored inactive subscription has another address. Review the source identity.", "mismatch");
  const existing = snapshot.destinations.get(email);
  if (namespace === "sorry" && existing !== undefined && snapshot.countedDestinations && !snapshot.countedDestinations.has(email)
      && !(existing && snapshot.sorryHolds?.has(existing))) {
    return skip("This subscription is deactivated in Lamp. Preserve the opt-out.", "optedOut");
  }
  if (existing !== undefined && (existing !== id || (inactivePage && held !== email))) return skip("This address already has a subscription here.", "existing");
  snapshot.destinations.set(email, id);
  if (subscriber.components?.some((code) => !components.has(code))) return skip("A selected component is missing; preferences cannot be broadened.");
  snapshot.formerRecords?.delete(email); // A second record of this address is a duplicate.
  const selected = subscriber.components ?? [];
  return { kind: "subscriber", sourceId: subscriber.id, retainedSourceId, value: { tables: {
    subscribers: [{ id, channel: "email", destination: email, contact_email: null, state: inactivePage ? "deactivated" : "active",
      selection_mode: selected.length ? "selected" : "all",
      token_hash: inactivePage ? sha256(`inactive:${id}`) : sha256(`${namespace}-import-subscriber:${subscriber.id}:${email}`),
      deactivation_reason: inactivePage ? inactiveReason : null, deactivated_at: inactivePage ? asOf : null, created_at: asOf, updated_at: asOf }],
    subscriber_components: selected.map((code) => ({ id: identify(`subscriber-component:${subscriber.id}:${code}`, since), subscriber_id: id, component_id: components.get(code)!.id, created_at: asOf, updated_at: asOf })),
  } }, accounting: [{ kind: "subscriber", sourceId: subscriber.id, name: "Email subscriber", outcome: "imported", reason: inactivePage ? "Retained inactive with the reviewed component choices. No invitations or updates." : "Carried as subscribed, with the same component choices. Import sends them nothing; each later update has an unsubscribe link.", channels }] };
}

/** Someone an earlier import brought whom the source's complete list no longer names, by record or by address, left
 * there. The door checks the native revision, so a subscription changed in Lamp since is a conflict, not a change. */
export function mapDepartures(owned: SourceSubscriberHere[], lists: SubscriberList[], source: string, asOf: string): Array<Mapped & { list: SubscriberList }> {
  const covering = new Map(lists.map(list => [list.incidentId, { list, records: new Set(list.people.map(row => row.sourceId)), addresses: new Set(list.people.map(row => row.address)) }]));
  return owned.flatMap(row => {
    const followed = /^incident:([^:]+):/u.exec(row.sourceId)?.[1], now = covering.get(followed);
    const { sourceId, sms_kind, webhook_format, follow, state, deactivation_reason: _reason, ...recipient } = row;
    // A follower's address in Lamp names Lamp's own incident first.
    const address = followed ? row.destination.split(":").slice(2).join(":") : row.destination;
    if (!now || state === "deactivated" || now.records.has(sourceId) || now.addresses.has(address)) return [];
    const mode = sms_kind ? "sms" : row.channel, channel = subscriberChannel(mode);
    return [{
      list: now.list, kind: "subscriber" as const, sourceId, value: { tables: {
        subscribers: [{ ...recipient, ...(sms_kind ? { sms_kind } : {}), ...(webhook_format === "lamp" ? {} : { webhook_format }),
          state: "deactivated", selection_mode: "selected", deactivation_reason: `Left at ${source}`, deactivated_at: asOf, updated_at: asOf }],
        subscriber_components: [],
        ...(follow ? { incident_subscriptions: [follow] } : {}),
        ...(sms_kind ? { sms_subscriptions: [{ subscriber_id: row.id, page_name: "", opt_in_wording: "", pending_since: "" }] } : {}),
      } }, accounting: [{ kind: "subscriber", sourceId, name: `${followed ? "Incident " : ""}${channel} subscriber`, outcome: "changed" as const, subscriberState: "deactivated" as const, channels: [channel],
        reason: `${followed ? `No longer follows this incident at ${source}.` : `No longer among this page's subscribers at ${source}.`} The subscription imported earlier is deactivated.` }],
    }];
  });
}

/** The aggregate state timeline for one new component: an Operational
 * standing claim at creation, then each imported claim at its source time. */
function deriveHistory(componentId: string, created: string, claims: Claim[], operatorId: string, asOf: string, identify: typeof stableId) {
  const standing: Claim = { componentId, causeType: "standing-claim", causeId: null, state: "Operational", changedAt: created };
  const all = [standing, ...claims];
  const events: Row[] = all.map((claim, index) => ({ id: identify(`claim:${componentId}:${index}`, claim.changedAt), component_id: componentId, cause_type: claim.causeType, cause_id: claim.causeId, state: claim.state, changed_at: claim.changedAt, created_at: asOf, updated_at: asOf }));
  const history: Row[] = [{ id: identify(`history:${componentId}:0`, created), component_id: componentId, previous_state: "Operational", new_state: "Operational", cause_type: "standing-claim", cause_id: null, operator_id: operatorId, supersedes_history_id: null, changed_at: created, created_at: asOf, updated_at: asOf }];
  const active = new Map<string, ComponentState>();
  let previous: ComponentState = "Operational";
  const times = [...new Set(claims.map((claim) => claim.changedAt))].sort();
  for (const time of times) {
    const now = claims.filter((claim) => claim.changedAt === time);
    for (const claim of now) {
      const key = `${claim.causeType}:${claim.causeId}`;
      if (claim.state) active.set(key, claim.state); else active.delete(key);
    }
    const next = mostSevereState([...active.values()]);
    if (next !== previous) {
      const cause = now[now.length - 1];
      history.push({ id: identify(`history:${componentId}:${history.length}`, time), component_id: componentId, previous_state: previous, new_state: next, cause_type: cause.causeType, cause_id: cause.causeId, operator_id: operatorId, supersedes_history_id: null, changed_at: time, created_at: asOf, updated_at: asOf });
      previous = next;
    }
  }
  return { events, history };
}
