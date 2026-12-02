import type { z } from "zod";
import { subscriberChannel, type Accounting } from "../rows";
import type { SourceData, SourceIncident } from "../source";
import { schemas, sourceTime, type BetterPage, type BetterReport, type BetterSubscriber, type BetterUpdate } from "./schema";

const states: Record<string, string> = { operational: "operational", resolved: "operational", maintenance: "under_maintenance", degraded: "degraded_performance", downtime: "major_outage" };
const state = (value: string) => Object.hasOwn(states, value.toLowerCase())
  ? states[value.toLowerCase()] as SourceData["components"][number]["status"] : undefined;
const order = <T extends { id: string; attributes: { position: number } }>(a: T, b: T) =>
  a.attributes.position - b.attributes.position || a.id.localeCompare(b.id);
const channelLabel = (mode: unknown) => typeof mode === "string" && ["email", "sms", "phone", "slack", "webhook", "teams"].includes(mode)
  ? subscriberChannel(mode === "phone" ? "sms" : mode) : "Unsupported channel";

/** Normalize displayed records. Underlying monitor and page configuration stays in the saved responses. */
export function normalizeBetterStack(page: BetterPage, sections: z.infer<typeof schemas.section>[], components: z.infer<typeof schemas.component>[], reports: BetterReport[], updates: Map<string, BetterUpdate[]>, subscribers: BetterSubscriber[]): { data: SourceData; accounting: Accounting[] } {
  const data: SourceData = { groups: [], components: [], incidents: [], maintenance: [], subscribers: [], sharedComponentPositions: true };
  const accounting: Accounting[] = [{
    kind: "page", sourceId: page.id, name: "Better Stack page settings", outcome: "skipped",
    reason: "Lamp imports into this installation’s existing page. Company branding, page timezone, navigation, announcement, logo bytes, host and other source page settings require separate setup.",
  }];
  const sectionIds = new Set(sections.map(row => row.id));
  const displayed = new Map<string | null, typeof components>();
  for (const row of components) {
    const id = row.attributes.status_page_section_id;
    const key = id && sectionIds.has(id) ? id : null;
    const members = displayed.get(key) ?? [];
    members.push(row);
    displayed.set(key, members);
  }
  let position = 0;
  function addComponents(sectionId: string | null, groupId: string | null) {
    for (const row of (displayed.get(sectionId) ?? []).sort(order)) {
      const a = row.attributes;
      const status = state(a.status);
      const item = { kind: "component", sourceId: row.id, name: a.public_name };
      if (!status) {
        accounting.push({ ...item, outcome: "skipped", reason: "The source resource is paused, unmonitored or in a state Lamp cannot represent." });
        continue;
      }
      data.components.push({ id: row.id, name: a.public_name, description: a.explanation, position: position++, group_id: groupId, status, created_at: page.attributes.created_at });
      const notes: string[] = [];
      if (a.status_page_section_id && !sectionIds.has(a.status_page_section_id)) notes.push("Its source section is absent, so this component appears without a group.");
      if (a.resource_type !== "ManuallyTrackedItem") notes.push("Underlying integrations, availability aggregates, display widgets and monitoring rules remain at the source.");
      if ([a.mark_as_down_metadata_rule, a.mark_as_degraded_metadata_rule].some(rule => rule && typeof rule === "object" && "values" in rule && Array.isArray(rule.values) && rule.values.some(value => value?.item_id === null))) notes.push("A source monitor rule refers to a deleted or unavailable catalog entry.");
      if (notes.length) accounting.push({ ...item, outcome: "changed", reason: notes.join(" ") });
    }
  }
  addComponents(null, null);
  for (const row of [...sections].sort(order)) {
    const name = row.attributes.name;
    if (name?.trim()) {
      data.groups.push({ id: row.id, name, position: position++, created_at: page.attributes.created_at, components: [] });
    } else {
      accounting.push({ kind: "group", sourceId: row.id, name: "Section without a public heading", outcome: "skipped", reason: "Better Stack hid this section’s heading. Its components are carried together in their displayed position without adding a heading." });
    }
    addComponents(row.id, name?.trim() ? row.id : null);
  }
  const componentIds = new Set(data.components.map(row => row.id));
  for (const report of reports) {
    const a = report.attributes;
    const maintenance = a.report_type === "maintenance";
    const item = { kind: maintenance ? "maintenance" : "incident", sourceId: report.id, name: a.title };
    const timeline = [...(updates.get(report.id) ?? [])].sort((x, y) => Date.parse(x.attributes.published_at) - Date.parse(y.attributes.published_at) || x.id.localeCompare(y.id));
    if (maintenance && (!a.ends_at || Date.parse(a.ends_at) <= Date.parse(a.starts_at))) {
      accounting.push({ ...item, outcome: "skipped", reason: "The maintenance has no valid end after its start, which Lamp requires." });
      continue;
    }
    if (!maintenance && !timeline.length) {
      accounting.push({ ...item, outcome: "skipped", reason: "This report has no published updates for Lamp’s incident timeline." });
      continue;
    }
    const affected = [...a.affected_resources, ...timeline.flatMap(row => row.attributes.affected_resources)];
    const isRepresentable = (row: (typeof affected)[number]) => componentIds.has(row.status_page_resource_id) && state(row.status) !== undefined;
    const affectedIds = new Set(affected.filter(isRepresentable).map(row => row.status_page_resource_id));
    const allResolved = (row: BetterUpdate) => row.attributes.affected_resources.length > 0
      && row.attributes.affected_resources.every(affected => state(affected.status) === "operational");
    const resolved = !maintenance && (a.aggregate_state.toLowerCase() === "resolved" || a.ends_at !== null);
    const resolvedAt = resolved ? (a.ends_at ?? (timeline.findLast(allResolved) ?? timeline.at(-1))!.attributes.published_at) : null;
    const normalized: SourceIncident = {
      id: report.id, name: a.title, created_at: a.starts_at, status: maintenance ? "scheduled" : resolved ? "resolved" : "investigating",
      resolved_at: resolvedAt, ...(maintenance ? { scheduled_for: a.starts_at, scheduled_until: a.ends_at, impact: "maintenance" } : {}),
      components: [...affectedIds].map(id => ({ id })),
      incident_updates: timeline.map((row, index) => ({
        id: row.id, body: row.attributes.message, created_at: row.attributes.published_at,
        status: maintenance ? "in_progress" : (resolved && (allResolved(row) || index === timeline.length - 1)) ? "resolved" : "investigating",
        ...(maintenance ? { authored_status: null } : {}),
        affected_components: row.attributes.affected_resources.filter(isRepresentable).map(affected => ({ code: affected.status_page_resource_id, new_status: state(affected.status)! })),
      })),
    };
    (maintenance ? data.maintenance : data.incidents).push(normalized);
    const notes = [maintenance
      ? "Lamp projects the window state from the source’s start and end times and carries its history silently."
      : "Lamp projects an incident lifecycle from source states and carries its published timeline silently."];
    if (resolved && !a.ends_at) notes.push("The source gives a resolved state without an end time; Lamp uses the last resolved update, or the last published update when no update lists resolved resources.");
    if (affected.some(row => !isRepresentable(row))) {
      const missing = [...new Set(affected.filter(row => !isRepresentable(row)).map(row => row.status_page_resource_id))];
      notes.push(`Resource associations could not be carried for IDs ${missing.join(", ")} because the resource is absent or its state is unsupported.`);
    }
    if (timeline.some(row => /!\[[^\]]*\]\(|<img\b|https?:\/\/\S+\.(?:pdf|png|jpe?g|zip)\b/iu.test(row.attributes.message))) notes.push("Attachment and image references remain in the original message; no external bytes were copied.");
    accounting.push({ ...item, outcome: "changed", reason: notes.join(" ") });
  }
  const subscriberDestinations = new Map<string, string>();
  const conflicts = new Set<string>();
  for (const row of subscribers) {
    const address = row.attributes.email?.trim().toLowerCase();
    if (!address || !row.attributes.confirmed_at || !Array.isArray(row.attributes.status_page_resource_ids)) continue;
    const preferences = [...new Set(row.attributes.status_page_resource_ids)].sort().join(",");
    if (subscriberDestinations.has(address) && subscriberDestinations.get(address) !== preferences) conflicts.add(address);
    subscriberDestinations.set(address, preferences);
  }
  const carried = new Set<string>();
  for (const row of subscribers) {
    const a = row.attributes;
    let reason = "";
    const channel = a.channel ?? a.mode;
    const evidence = { ...row, ...a };
    const unsupportedDestination = ["phone", "phone_number", "sms", "slack", "slack_channel", "slack_webhook", "webhook", "webhook_url", "webhook_endpoint", "endpoint_url"].find(key => {
      const value = evidence[key]; return value !== undefined && value !== null && value !== false && value !== "" && (!Array.isArray(value) || value.length > 0);
    });
    if (channel !== undefined && channel !== "email") reason = "Unsupported Better Stack subscriber channel. Only confirmed email subscriptions can move.";
    else if (unsupportedDestination) reason = `Unsupported source destination evidence (${unsupportedDestination}); only confirmed email subscriptions can move.`;
    else if (a.unsubscribed_at || a.unsubscribed === true || a.status === "unsubscribed") reason = "Unsubscribed at the source; it was not carried.";
    else if (!a.confirmed_at || !sourceTime.safeParse(a.confirmed_at).success) reason = "Missing or invalid source confirmation; it was not carried.";
    else if (!Array.isArray(a.status_page_resource_ids)) reason = "Missing component preferences; the subscription cannot safely be broadened to all components.";
    else if (a.status_page_resource_ids.some((id) => !componentIds.has(id))) reason = "An explicitly selected displayed resource is missing; the subscription cannot safely be broadened.";
    const address = a.email?.trim().toLowerCase();
    if (!reason && address && conflicts.has(address)) reason = "Duplicate email addresses disagree on resource preferences; none of the conflicting subscriptions was activated.";
    if (!reason && address && carried.has(address)) reason = "A confirmed row with the same email and preferences was already carried.";
    if (reason) {
      const mode = channel !== undefined && channel !== "email" ? channel : unsupportedDestination?.split("_")[0] ?? "email";
      accounting.push({ kind: "subscriber", sourceId: row.id, name: "Email subscriber", outcome: "skipped", reason, channels: [channelLabel(mode)] });
    }
    else {
      if (address) carried.add(address);
      data.subscribers.push({ id: row.id, mode: "email", email: a.email, components: a.status_page_resource_ids ? [...new Set(a.status_page_resource_ids)] : a.status_page_resource_ids, created_at: a.created_at });
    }
  }
  return { data, accounting };
}
