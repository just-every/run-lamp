import { completeStatuspageGroups } from "./statuspage-groups";
import { readComponentUptime, uptimeFilename, type StatuspageUptime } from "./component-uptime";
import { z } from "zod";
import { captureIdentities, type CaptureOverlap } from "./capture-identities";
import { readVisibility, visibilityFiles } from "./visibility";
import { isSubscriberExport, readSubscriberExport } from "./subscriber-export";
import { followerAddress, statuspageSubscriberAddress } from "./statuspage-subscribers";
import { readFileSource } from "../../../../modules/import-kit/src/readers/index.ts";
import type { SourceArtifact, SourceRecord } from "../../../../modules/import-kit/src/types.ts";

/** Saved Statuspage API responses: a resource array or one of its JSON pages,
 * named `<resource>.json` or `<resource>-<page>.json`. The API reader combines
 * subscriber pages into one array so Enterprise lists fit the file bound. */
export const namespace = "statuspage";
export const importLimits = { maxBytes: 8 * 1024 * 1024, maxRecords: 30_000, maxSubscriberRecords:25_000, maxOtherRecords:5_000, maxCsvRows:5_000, maxRecordBytes: 512 * 1024, files: 200 };
export const resources = ["component-groups", "components", "incidents", "incidents-scheduled", "subscribers", "incident-templates", "incident-template-groups"] as const;
export type Resource = (typeof resources)[number];
export type SavedFile = { name: string; text: string };

const id = z.string().min(1).max(64);
const time = z.string().datetime({ offset: true });
const text = z.string().max(20_000);
const componentStatus = z.enum(["operational", "under_maintenance", "degraded_performance", "partial_outage", "major_outage", ""]);
const incidentStatus = z.enum(["investigating", "identified", "monitoring", "resolved", "postmortem", "scheduled", "in_progress", "verifying", "completed"]);

const shapes = {
  group: { id, name: text, description: text.nullable().optional(), components: z.array(id), position: z.coerce.number().int(), created_at: time, updated_at: time.optional() },
  component: { id, name: text, description: text.nullable().optional(), group_id: id.nullable().optional(), group: z.boolean().optional(), start_date: z.iso.date().nullish(), position: z.number().int(), status: componentStatus, showcase: z.boolean().optional(), only_show_if_degraded: z.boolean().optional(), created_at: time, updated_at: time.optional() },
  update: { id, status: incidentStatus, body: text.nullable(), created_at: time, updated_at: time.nullish(), display_at: time.nullable().optional(), affected_components: z.array(z.object({ code: id, name: text.optional(), old_status: componentStatus.optional(), new_status: componentStatus })).nullable().optional() },
  incident: { id, name: text, status: incidentStatus, impact: z.string().optional(), created_at: time, started_at: time.nullish(), updated_at: time.optional(), metadata: z.unknown().optional(), resolved_at: time.nullable().optional(), scheduled_for: time.nullable().optional(), scheduled_until: time.nullable().optional(), scheduled_auto_in_progress: z.boolean().nullish(), scheduled_auto_completed: z.boolean().nullish(),
    scheduled_remind_prior: z.boolean().nullish(), auto_transition_deliver_notifications_at_start: z.boolean().nullish(), auto_transition_deliver_notifications_at_end: z.boolean().nullish(),
    auto_transition_to_maintenance_state: z.boolean().nullish(), auto_transition_to_operational_state: z.boolean().nullish(), postmortem_body: z.unknown().optional(), postmortem_published_at: z.unknown().optional(), components: z.array(z.object({ id })).optional(), incident_updates: z.array(z.unknown()) },
  template: { id, name: z.string(), title: z.string(), body: z.string(), group_id: id.nullable().optional(), group: z.object({ id, name: z.string() }).nullable().optional(), update_status: z.string(), should_send_notifications: z.boolean().nullable().optional(), components: z.array(z.object({ id, status: z.string() }).passthrough()), created_at: time.optional() },
  templateGroup: { id, name: z.string() },
  subscriber: { id, incident_id: id.nullable().optional(), mode: z.string(), email: z.string().max(320).nullish(),
    endpoint: z.string().max(2048).nullish(), phone_number: z.string().max(100).nullish(), phone_country: z.string().max(10).nullish(),
    display_phone_number: z.string().max(100).nullish(), page_access_user_id: id.nullish(), purge_at: time.nullish(), quarantined_at: time.nullable().optional(), components: z.array(id).nullable().optional(), created_at: time.optional() },
};
// Undocumented fields pass through to the retained source; only these are read.
export const sourceSchemas = {
  group: z.object(shapes.group).passthrough(),
  component: z.object(shapes.component).passthrough(),
  update: z.object(shapes.update).passthrough(),
  incident: z.object(shapes.incident).passthrough(),
  subscriber: z.object(shapes.subscriber).passthrough(),
  template: z.object(shapes.template).passthrough(),
  templateGroup: z.object(shapes.templateGroup).passthrough(),
};

export type SourceGroup = z.infer<z.ZodObject<typeof shapes.group>>;
export type SourceComponent = z.infer<z.ZodObject<typeof shapes.component>>;
export type SourceUpdate = z.infer<z.ZodObject<typeof shapes.update>> & {
  /** Null when a provider omitted the authored state and normalization only
   * projected lifecycle from the notice's times. */
  authored_status?: null;
};
export type SourceIncident = Omit<z.infer<z.ZodObject<typeof shapes.incident>>, "incident_updates" | "status"> & {
  status: z.infer<z.ZodObject<typeof shapes.incident>>["status"] | "cancelled";
  incident_updates: SourceUpdate[];
  /** Only the public Statuspage reader supplies these names. An empty list is a general notice. */
  former_components?: string[];
};
export type SubscriberCohort = "active" | "unconfirmed" | "quarantined" | "unsubscribed" | "inactive" | "suspended";
export type SourceSubscriber = z.infer<z.ZodObject<typeof shapes.subscriber>> & {
  sourceCohort?: SubscriberCohort;
  /** When they confirmed there, where the source says so. */
  confirmed_at?: string;
  component_matrix?: boolean;
  /** Set by reconcileStatuspageSubscribers: the record that stands for this one's destination. */
  supersededBy?: string;
  /** Set by reconcileStatuspageSubscribers: the records this one stands for. */
  standsFor?: string[];
};
export type SourceTemplate = z.infer<z.ZodObject<typeof shapes.template>>;
export type SourceTemplateGroup = z.infer<z.ZodObject<typeof shapes.templateGroup>>;
export interface SorrySourceTemplate {
  id: string; kind: "notice" | "update"; name: string; subject?: string; body: string;
  component_id?: string | null; created_at: string; updated_at?: string;
}
export interface SourceData {
  statuspageUptime?: Record<string, StatuspageUptime[]>;
  page?: Record<string, unknown>;
  inactiveSorryPage?: string;
  sorryTemplates?: SorrySourceTemplate[];
  templates?: SourceTemplate[]; templateGroups?: SourceTemplateGroup[]; groups: SourceGroup[]; components: SourceComponent[]; incidents: SourceIncident[]; maintenance: SourceIncident[]; subscribers: SourceSubscriber[];
  /** Group headings and ungrouped components use a shared position on the source page. */
  sharedComponentPositions?: true;
  /** Read from the page's public feeds: an incident's listed components state nothing themselves, so only an update's
   * explicit states make claims, and an incident with none stays history that names its listed components. A component
   * with an empty created_at began, as far as Lamp knows, with the import. */
  publicFeed?: true;
}
/** A refusal in Lamp's own words, naming records by ID and never repeating a source value, so any reader of a dry run
 * may see it. */
export class SourceRefusal extends Error {}
/** A saved list that holds everybody who subscribes to the page now, or who follows one incident now. Whoever it does
 * not name has left there, and so has somebody it names only as unsubscribed: readers leave those out of `people`. */
export interface SubscriberList { artifact: SourceArtifact; incidentId?: string; people: Array<{ sourceId: string; address: string }> }
export interface ReadSource { subscriberLists?: SubscriberList[];overlaps?: Map<string, CaptureOverlap>; namespace?: string; accounting?: import("./rows").Accounting[]; publicAddresses?: Record<string, string[]>; sourceInfo?: { label: string; pageId: string; publicUrl: string }; records: SourceRecord[]; artifacts: SourceArtifact[]; data: SourceData; origins: Map<string, SourceArtifact> }

const cohortFile = /^subscribers-(active|unconfirmed|quarantined|unsubscribed)(?:-\d{1,3})?\.json$/u;
/** Statuspage returns the same Subscriber shape for every state. Only the
 * filtered request that supplied the file establishes confirmation. Its
 * default listing contains active subscriptions. */
export function subscriberCohort(file: string): SubscriberCohort {
  return (cohortFile.exec(file)?.[1] ?? "active") as SubscriberCohort;
}
const incidentSubscriberFile = /^incident-subscribers-([A-Za-z0-9_-]{1,64})\.json$/u;
const fileName = /^(component-groups|components|incidents-scheduled|incidents|subscribers|incident-templates|incident-template-groups)(?:-(\d{1,3}))?\.json$/u;

function resourceOf(name: string): Resource {
  if (incidentSubscriberFile.test(name) || cohortFile.test(name)) return "subscribers";
  const match = fileName.exec(name);
  if (!match) throw new Error(`${name}: name each saved response <resource>.json or <resource>-<page>.json, where resource is one of ${resources.join(", ")}.`);
  return match[1] as Resource;
}

/** An incident carrying a maintenance window is scheduled maintenance, from
 * whichever list it was saved. */
function isMaintenance(incident: { scheduled_for?: string | null; impact?: string }) {
  return Boolean(incident.scheduled_for) || incident.impact === "maintenance";
}

export async function readSavedResponses(files: SavedFile[], expectedPageId?: string): Promise<ReadSource> {
  if (!files.length) throw new Error("Choose the saved Statuspage responses, or enter an API key.");
  if (files.length > importLimits.files) throw new Error(`Too many files (maximum ${importLimits.files}).`);
  const names = new Set<string>();
  let size = 0;
  for (const file of files) {
    if (names.has(file.name)) throw new Error(`Duplicate file: ${file.name}`);
    names.add(file.name);
    size += new TextEncoder().encode(file.text).length;
  }
  if (size > importLimits.maxBytes) throw new Error("Saved responses exceed the 8 MiB total limit.");
  const { artifacts: visibility, pageRecord } = await readVisibility(files, expectedPageId);
  const subscriberExports = files.filter(isSubscriberExport);
  const dataFiles = files.filter(file => !visibilityFiles.has(file.name) && !uptimeFilename.test(file.name) && !isSubscriberExport(file));
  if (subscriberExports.length && dataFiles.some(file => resourceOf(file.name) === "subscribers" && !incidentSubscriberFile.test(file.name))) {
    throw new Error("Choose the Statuspage subscriber CSV or the page subscriber API responses for this move.");
  }
  if (!dataFiles.some((file) => resourceOf(file.name) === "components")) throw new Error("Include components.json: every import starts from the page's components.");

  const data: SourceData = { templates: [], templateGroups: [], groups: [], components: [], incidents: [], maintenance: [], subscribers: [], sharedComponentPositions: true };
  data.page = pageRecord.payload as Record<string, unknown>;
  const records: SourceRecord[] = [pageRecord];
  const artifacts: SourceArtifact[] = [...visibility];
  const origins = new Map<string, SourceArtifact>();
  origins.set(`page:${pageRecord.sourceId}`, visibility[0]);
  const identities = captureIdentities(pageRecord.sourceId);
  const headings: Array<{ record: SourceRecord; artifact: SourceArtifact }> = [];
  for (const file of [...dataFiles].sort((a, b) => a.name.localeCompare(b.name))) {
    const resource = resourceOf(file.name);
    const followedIncident = incidentSubscriberFile.exec(file.name)?.[1];
    let read;
    try {
      // Every Statuspage list response is a JSON array; the reader parses its elements one by one.
      if (!file.text.trimStart().startsWith("[")) throw new Error("shape");
      read = await readFileSource({ namespace, name: file.name, bytes: new TextEncoder().encode(file.text), format: "json", parse: (raw) => {
        if (resource === "incident-templates") { const row = sourceSchemas.template.parse(raw); return { kind: "template", sourceId: row.id, payload: raw }; }
        if (resource === "incident-template-groups") { const row = sourceSchemas.templateGroup.parse(raw); return { kind: "template-group", sourceId: row.id, payload: raw }; }
        if (resource === "component-groups") { const row = sourceSchemas.group.parse(raw); return { kind: "group", sourceId: row.id, payload: raw }; }
        if (resource === "components") { const row = sourceSchemas.component.parse(raw); return { kind: row.group ? "group-component" : "component", sourceId: row.id, payload: raw }; }
        if (resource === "subscribers") {
          const row = sourceSchemas.subscriber.parse(raw);
          if (followedIncident && row.incident_id && row.incident_id !== followedIncident) throw new Error("Incident subscriber belongs to another incident.");
          const incidentId = followedIncident ?? row.incident_id;
          return { kind: "subscriber", sourceId: incidentId ? `incident:${incidentId}:${row.id}` : row.id, payload: raw };
        }
        const row = sourceSchemas.incident.parse(raw);
        row.incident_updates.forEach((update) => sourceSchemas.update.parse(update));
        return { kind: isMaintenance(row) ? "maintenance" : "incident", sourceId: row.id, payload: raw };
      } }, importLimits);
    } catch {
      throw new Error(`${file.name}: not an unchanged Statuspage ${resource} response (invalid JSON or an undocumented shape).`);
    }
    const artifact = read.artifacts[0];
    artifacts.push(artifact);
    for (const record of read.records) {
      if (!identities.include(record, file.name, record.kind === "subscriber" ? subscriberCohort(file.name) : undefined)) continue;
      if (record.kind === "group-component") {
        headings.push({ record, artifact });
        continue;
      }
      const key = `${record.kind}:${record.sourceId}`;
      origins.set(key, artifact);
      records.push(record);
      const raw = record.payload as Record<string, unknown>;
      if (record.kind === "template") data.templates!.push(sourceSchemas.template.parse(raw));
      else if (record.kind === "template-group") data.templateGroups!.push(sourceSchemas.templateGroup.parse(raw));
      else if (record.kind === "group") data.groups.push(sourceSchemas.group.parse(raw));
      else if (record.kind === "component") data.components.push(sourceSchemas.component.parse(raw));
      else if (record.kind === "subscriber") {
        const subscriber = sourceSchemas.subscriber.parse(raw);
        data.subscribers.push({ ...subscriber, sourceCohort: subscriberCohort(file.name), ...(followedIncident ? { incident_id: followedIncident } : {}) });
      }
      else {
        const incident = sourceSchemas.incident.parse(raw);
        const updates = incident.incident_updates.flatMap(rawUpdate => {
          const update = sourceSchemas.update.parse(rawUpdate);
          return identities.includeUpdate(update, rawUpdate, record, file.name) ? [update] : [];
        });
        const parsed = { ...incident, incident_updates: updates } as SourceIncident;
        (record.kind === "maintenance" ? data.maintenance : data.incidents).push(parsed);
      }
    }
  }
  completeStatuspageGroups(data, headings, records, origins);
  if (subscriberExports.length) {
    const components = new Set(data.components.map(component => component.id));
    for (const file of subscriberExports.sort((a, b) => a.name.localeCompare(b.name))) {
      const read = await readSubscriberExport(file, namespace, pageRecord.sourceId, components, importLimits);
      artifacts.push(read.artifact);
      for (const record of read.records) {
        const subscriber = record.payload as SourceSubscriber;
        if (!identities.include(record, file.name, subscriber.sourceCohort)) continue;
        origins.set(`subscriber:${record.sourceId}`, read.artifact);
        records.push(record);
        data.subscribers.push(subscriber);
      }
    }
  }
  const uptimeFiles = files.filter(file => uptimeFilename.test(file.name));
  let otherRecords = records.length - data.subscribers.length;
  if (uptimeFiles.length) {
    const uptime = await readComponentUptime(uptimeFiles, new Set(data.components.map(component => component.id)), { ...importLimits, maxRecords: importLimits.maxOtherRecords });
    otherRecords += uptime.count;
    data.statuspageUptime = uptime.byComponent;
    artifacts.push(...uptime.artifacts);
  }
  if(data.subscribers.length>importLimits.maxSubscriberRecords)throw new Error(`Import limit: ${importLimits.maxSubscriberRecords} subscriber records.`);
  if(otherRecords>importLimits.maxOtherRecords)throw new Error(`Import limit: ${importLimits.maxOtherRecords} other source records.`);
  const subscriberLists = artifacts.flatMap((artifact): SubscriberList[] => {
    const incidentId = incidentSubscriberFile.exec(artifact.name)?.[1];
    return incidentId ? [{ artifact, incidentId, people: data.subscribers.filter(row => row.incident_id === incidentId)
      .map(row => ({ sourceId: `incident:${incidentId}:${row.id}`, address: followerAddress(row.mode, statuspageSubscriberAddress(row)) })) }] : [];
  });
  return { records, artifacts, data, origins, subscriberLists, overlaps: identities.overlaps };
}

/** The API-key path: GET only, from Statuspage's fixed API origin, following
 * pages until a short page. The key is used for these requests and never stored. */
export async function fetchSavedResponses(input: { pageId: string; apiKey: string; fetcher?: typeof fetch; origin?: string }): Promise<SavedFile[]> {
  if (!/^[a-z0-9]{6,32}$/u.test(input.pageId)) throw new Error("Enter the page ID shown on Statuspage's API info page.");
  if (!/^[A-Za-z0-9_-]{16,128}$/u.test(input.apiKey)) throw new Error("Enter the API key shown on Statuspage's API info page.");
  const origin = input.origin ?? "https://api.statuspage.io";
  const fetcher = input.fetcher ?? fetch;
  const files: SavedFile[] = [];
  let bytes=0;
  const unresolved = new Set<string>();
  const bounded=(body:string)=>{bytes+=new TextEncoder().encode(body).byteLength;if(bytes>importLimits.maxBytes)throw new Error("Saved responses exceed the 8 MiB total limit.");return body;};
  for (const [name, path] of [["page.json", ""], ["page-access-groups.json", "/page_access_groups"]]) {
    const response = await fetcher(new URL(`/v1/pages/${input.pageId}${path}`, origin), { method: "GET", redirect: "manual", headers: { Authorization: `OAuth ${input.apiKey}`, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error("Statuspage visibility could not be read. Check the key and page ID; the import was refused.");
    files.push({ name, text: bounded(await response.text()) });
  }
  await readVisibility(files, input.pageId);
  const perPage = 100;
  const paths: Partial<Record<Resource, string>> = { "incident-templates": "incident_templates", "component-groups": "component-groups", components: "components", incidents: "incidents", "incidents-scheduled": "incidents/scheduled" };
  // The management API exposes templates but no documented template-group read.
  // Group names can accompany saved responses or an embedded source group.
  for (const resource of resources.filter((resource) => resource !== "incident-template-groups" && resource !== "subscribers")) {
    const maxPages=Math.floor(importLimits.maxOtherRecords/perPage)+1;
    for (let page = 1; page <= maxPages; page += 1) {
      const url = new URL(`/v1/pages/${input.pageId}/${paths[resource]}`, origin);
      url.searchParams.set("page", String(page));
      url.searchParams.set(resource === "incidents" ? "limit" : "per_page", String(perPage));
      const response = await fetcher(url, { method: "GET", redirect: "manual", headers: { Authorization: `OAuth ${input.apiKey}`, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
      if (response.status === 401 || response.status === 403) throw new Error("Statuspage refused the API key. Check the key and the page ID.");
      if (!response.ok) throw new Error(`Statuspage answered ${response.status} for ${resource}.`);
      const body = bounded(await response.text());
      const rows = JSON.parse(body) as unknown;
      if (!Array.isArray(rows)) throw new Error(`Statuspage returned an undocumented ${resource} response.`);
      if (resource === "incidents") for (const raw of rows) {
        const row = sourceSchemas.incident.parse(raw);
        if (!isMaintenance(row) && !["resolved", "postmortem"].includes(row.status)) unresolved.add(row.id);
      }
      files.push({ name: page === 1 ? `${resource}.json` : `${resource}-${page}.json`, text: body });
      if (rows.length < perPage) break;
      if(page===maxPages)throw new Error(`Statuspage ${resource} exceeds the import limit; nothing was truncated.`);
    }
  }
  let subscriberCount = 0;
  for (const cohort of ["active", "unconfirmed", "quarantined", "unsubscribed"] as const) {
    const unsubscribed = cohort === "unsubscribed";
    const subscribers: unknown[] = [];
    // The subscriber search uses zero-based page offsets; the historical
    // unsubscribed endpoint uses the common page/per_page collection.
    for (let page = unsubscribed ? 1 : 0; ; page++) {
      const url = new URL(`/v1/pages/${input.pageId}/subscribers${unsubscribed ? "/unsubscribed" : ""}`, origin);
      if (!unsubscribed) url.searchParams.set("state", cohort);
      url.searchParams.set("page", String(page));
      url.searchParams.set(unsubscribed ? "per_page" : "limit", String(perPage));
      const response = await fetcher(url, { method: "GET", redirect: "manual", headers: { Authorization: `OAuth ${input.apiKey}`, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`Statuspage answered ${response.status} for ${cohort} subscribers.`);
      const rows: unknown = JSON.parse(bounded(await response.text()));
      if (!Array.isArray(rows)) throw new Error(`Statuspage returned an undocumented ${cohort} subscriber response.`);
      subscriberCount += rows.length;
      if (subscriberCount > importLimits.maxSubscriberRecords) throw new Error("Statuspage subscribers exceed the import limit; nothing was truncated.");
      subscribers.push(...rows);
      if (rows.length < perPage) break;
    }
    files.push({ name: cohort === "active" ? "subscribers.json" : `subscribers-${cohort}.json`, text: JSON.stringify(subscribers) });
  }
  // Incident followers have their own Statuspage resource. Only unresolved
  // incidents can still produce live updates after the move; resolved history
  // never resurrects a subscriber or sends a replay notification.
  for (const incidentId of unresolved) {
    if (!/^[A-Za-z0-9_-]{1,64}$/u.test(incidentId)) throw new Error("Statuspage returned an unsupported incident identity.");
    const subscribers: unknown[] = [];
    const maxPages = Math.floor(importLimits.maxSubscriberRecords / perPage) + 1;
    for (let page = 1; page <= maxPages; page++) {
      const url = new URL(`/v1/pages/${input.pageId}/incidents/${incidentId}/subscribers`, origin);
      url.searchParams.set("page", String(page));
      url.searchParams.set("per_page", String(perPage));
      const response = await fetcher(url, { method: "GET", redirect: "manual", headers: { Authorization: `OAuth ${input.apiKey}`, Accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
      if (!response.ok) throw new Error(`Statuspage answered ${response.status} for incident subscribers.`);
      const rows = JSON.parse(bounded(await response.text())) as unknown;
      if (!Array.isArray(rows)) throw new Error("Statuspage returned an undocumented incident-subscriber response.");
      subscribers.push(...rows);
      subscriberCount += rows.length;
      if (subscriberCount > importLimits.maxSubscriberRecords) throw new Error("Statuspage incident subscribers exceed the import limit; nothing was truncated.");
      if (rows.length < perPage) break;
      if (page === maxPages) throw new Error("Statuspage incident subscribers exceed the import limit; nothing was truncated.");
    }
    // An empty list is kept too: it is how the last follower's departure reads.
    files.push({ name: `incident-subscribers-${incidentId}.json`, text: JSON.stringify(subscribers) });
    if (files.length > importLimits.files) throw new Error("Statuspage responses exceed the saved-file import limit; nothing was truncated.");
  }
  return files;
}
