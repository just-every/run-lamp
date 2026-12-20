import { canonicalJson, sha256 } from "../../../../../modules/import-kit/src/d1/index.ts";
import type { SourceArtifact, SourceRecord } from "../../../../../modules/import-kit/src/types.ts";
import type { Accounting } from "../rows.ts";
import type { ReadSource, SavedFile, SourceData } from "../source.ts";
import { exclusions, subscriberChoices } from "./subscribers.ts";
import { normalizeSorryComponents } from "./groups.ts";
import { retainedSorry, sorrySubscriberChannels } from "./json.ts";
import { normalizeSorryNotice } from "./notices.ts";
import { accessFields, agree, readSorryComponentFiles, readSorryFiles } from "./saved.ts";
import { SorryReadError } from "./errors.ts";
import { noticeSchema, publicUrl, updateSchema, type ObjectValue, type SorryField } from "./schema.ts";

function restricted(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(restricted);
  if (!value || typeof value !== "object") return false;
  const raw = value as ObjectValue;
  if (raw.private === true || raw.password_enabled === true || raw.sso_enabled === true || raw.published === false || raw.draft === true || raw.access_mode && !["public", "unrestricted"].includes(String(raw.access_mode)) || ["audiences", "audience_ids", "allowed_ips", "ip_allowlist"].some((field) => Array.isArray(raw[field]) ? (raw[field] as unknown[]).length > 0 : Boolean(raw[field]))) return true;
  return Object.values(raw).some(restricted);
}

function assertUnrestricted(value: unknown) {
  if (restricted(value)) throw new SorryReadError("restricted", "Private, unpublished, password-protected or audience-scoped Sorry history cannot become a public Lamp page.");
}

export interface SorryRead extends ReadSource {
  namespace: "sorry";
  fieldLedger: SorryField[];
  fieldMetadata: import("../../../../../modules/import-kit/src/types.ts").Json;
  accounting: Accounting[];
  publicAddresses: Record<string, string[]>;
  sourceInfo: { label: string; pageId: string; publicUrl: string };
}
export interface SorryReadOptions { subscriberMode?: 'inactive' | 'live'; pageId?: string; publicAccessAcknowledged?: boolean; publicUrl?: string }

function sourceRecord(kind: string, sourceId: string, raw: unknown, origin: SourceArtifact): SourceRecord {
  const payload = retainedSorry(raw);
  return { namespace: "sorry", kind, sourceId, payload, payloadHash: sha256(canonicalJson(payload)), artifactHash: origin.sha256, location: { artifact: origin.name } };
}

function componentData(saved: Awaited<ReturnType<typeof readSorryComponentFiles>>, accounting: Accounting[]) {
  assertUnrestricted(saved.page);
  for (const { raw } of saved.components) assertUnrestricted(raw);
  const { groups, components } = normalizeSorryComponents(saved.components.map(({ raw }) => raw), accounting);
  const groupIds = new Set(groups.map(group => group.id));
  const records = saved.components.map(({ raw, origin }) => sourceRecord(groupIds.has(raw.id) ? "group" : "component", raw.id, raw, origin));
  return { groups, components, records };
}

export async function readSorryComponentSnapshot(files: SavedFile[]) {
  const saved = await readSorryComponentFiles(files);
  return { isPublic: saved.isPublic, pageId: saved.page.id, records: componentData(saved, []).records };
}

/** Public snapshots have no subscriber authority. Both modes require owner
 * confirmation of unrestricted publication; authentication never implies it. */
export async function readSorryResponses(files: SavedFile[], options: SorryReadOptions = {}): Promise<SorryRead> {
  const inactive = options.subscriberMode === "inactive";
  const saved = await readSorryFiles(files, options.pageId, options.publicUrl, inactive);
  if (inactive && saved.isPublic) throw new SorryReadError("invalid", "Public captures have no subscriber authority.");
  if (!options.publicAccessAcknowledged) throw new SorryReadError("invalid", "Confirm that this Sorry page and all supplied history are published and unrestricted, without private access or visitor SSO.");
  for (const { raw } of [...saved.notices, ...saved.details.values(), ...[...saved.updates.values()].flat()]) assertUnrestricted(raw);
  const accounting: Accounting[] = [];
  const { groups, components: normalizedComponents, records } = componentData(saved, accounting);
  const origins = new Map(records.map(({ kind, sourceId }, i) => [`${kind}:${sourceId}`, saved.components[i].origin]));
  const publicAddresses: Record<string, string[]> = {};
  const data: SourceData = { groups, components: normalizedComponents, incidents: [], maintenance: [], subscribers: [], sorryTemplates: [], sharedComponentPositions: true };
  if (inactive) data.inactiveSorryPage = saved.page.id;
  const components = new Set(data.components.map((row) => row.id));
  const children = new Map(data.groups.map(group => [group.id, group.components]));
  const leaves = (id: string): string[] => components.has(id) ? [id] : (children.get(id) ?? []).flatMap(leaves);
  const componentScope = new Map(saved.components.map(({ raw }) => [raw.id, leaves(raw.id)]));
  function add(kind: string, sourceId: string, raw: unknown, origin: SourceArtifact) {
    records.push(sourceRecord(kind, sourceId, raw, origin));
    origins.set(`${kind}:${sourceId}`, origin);
  }
  for (const [kind, rows] of [["notice", saved.noticeTemplates], ["update", saved.updateTemplates]] as const) {
    for (const { raw, origin } of rows) {
      const recordKind = kind === "notice" ? "template" : "update-template";
      add(recordKind, raw.id, raw, origin);
      data.sorryTemplates!.push({ id: raw.id, kind, name: raw.name, subject: raw.subject,
        body: raw.initial_comment ?? raw.content!, component_id: raw.component_id,
        created_at: raw.created_at, updated_at: raw.updated_at });
    }
  }
  for (const { raw: list } of saved.notices) {
    const kind = list.type === "planned" ? "maintenance" : "incident";
    const detail = saved.details.get(list.id);
    if (!detail) throw new SorryReadError("invalid", "Every Sorry notice requires its complete saved detail and update history; capture every detail before importing.");
    const row = noticeSchema.parse(detail.raw);
    agree(list, row, accessFields);
    const history = saved.updates.get(list.id)!;
    const updates = history.map(({ raw }) => updateSchema.parse(raw));
    const parsedUpdates = row.updates ?? updates;
    // Retain list facts as well: detail omissions must not discard supplied metadata.
    add(kind, row.id, { ...row, list, updates: parsedUpdates }, detail.origin);
    const addresses = [...new Set([list.url, list.link, row.url, row.link].filter((value): value is string => Boolean(value)))];
    for (const address of addresses) publicUrl(address);
    if (addresses.length) {
      publicAddresses[`${kind}:${row.id}`] = [...new Set(addresses.flatMap((address) => [address, new URL(`/notices/${row.id}`, address).href]))];
    }
    const incident = normalizeSorryNotice(row, parsedUpdates, saved.isPublic, componentScope, accounting);
    if (incident) (kind === "maintenance" ? data.maintenance : data.incidents).push(incident);
  }
  const choices = subscriberChoices(saved.subscribers.map(item => item.raw), componentScope, inactive);
  for (const [index, { row, components, exclusion }] of choices.entries()) {
    add("subscriber", row.id, row, saved.subscribers[index].origin);
    const otherChannels = Object.entries(row).filter(([key, value]) => key.startsWith("notify_by_") && key !== "notify_by_email" && value === true).map(([key]) => {
      const field = key.replace("notify_by_", "");
      return Object.hasOwn(sorrySubscriberChannels, field) ? sorrySubscriberChannels[field as keyof typeof sorrySubscriberChannels] : inactive ? "Other" : field;
    });
    const others = [...new Set([...otherChannels, ...Object.entries(sorrySubscriberChannels).filter(([field]) => Boolean(row[field])).map(([, label]) => label)])];
    const channels = [...(row.notify_by_email && row.email ? ["Email"] : []), ...others];
    const omitted = others.length ? ` ${others.join(", ")} channels were not carried; their values were not retained.` : "";
    if (exclusion) {
      accounting.push({ kind: "subscriber", sourceId: row.id, name: "Sorry subscriber", outcome: "skipped",
        reason: exclusions[exclusion][1] + omitted, channels, exclusion });
      continue;
    }
    data.subscribers.push({ id: row.id, mode: "email", email: row.email, components });
    accounting.push({ kind: "subscriber", sourceId: row.id, name: "Sorry subscriber", outcome: "changed", ...(inactive ? { subscriberState: "deactivated" as const } : {}),
      reason: (inactive ? "Email preference only. Consent to send is not assumed." : "From Sorry's enabled email preference.") + omitted, channels });
  }
  return { namespace: "sorry", fieldLedger: saved.fieldLedger, fieldMetadata: saved.fieldMetadata, records, artifacts: saved.artifacts, data, origins, accounting, publicAddresses,
    sourceInfo: { label: "Sorry", pageId: saved.page.id ?? options.pageId ?? new URL(saved.pageUrl).hostname, publicUrl: saved.pageUrl } };
}
