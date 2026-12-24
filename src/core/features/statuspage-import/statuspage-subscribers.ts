import { sha256 } from "../../../../modules/import-kit/src/d1/index.ts";
import { smsCallingCodes, smsCountries, validateSmsPhone } from "../sms/phone";
import { hasSafeWebhookDestination, normalizeEmail } from "../subscribers/destination";
import type { OwnedPageSubscriber } from "./ownership.repository";
import type { Mapped, Row, Snapshot, stableId } from "./rows";
import type { SourceSubscriber } from "./source";
import { notCarried } from "./stopped-subscribers";

const labels = { email: "Email", sms: "SMS / phone", webhook: "Webhook" } as const;

export function smsNumber(source: Pick<SourceSubscriber, "phone_number" | "phone_country" | "display_phone_number">) {
  // The documented display field includes the international prefix, even when
  // phone_number is a national number such as 202-555-0105.
  const compact = (value: string | null | undefined) => (value ?? "").replace(/[\s().-]/gu, "");
  const supplied = compact(source.phone_number);
  const display = compact(source.display_phone_number);
  const country = source.phone_country?.trim().toUpperCase();
  const international = supplied.startsWith("+") ? supplied : display.startsWith("+") ? display
    : (country === "US" || country === "CA") && /^1?\d{10}$/u.test(supplied) ? `+1${supplied.slice(-10)}` : "";
  try { validateSmsPhone(international, country ? [country] : smsCountries); }
  catch { return ""; }
  const prefix = Object.values(smsCallingCodes).find(code => international.startsWith(`+${code}`))!;
  const national = international.slice(prefix.length + 1);
  // A national-format field can contain its trunk or calling prefix. Compare
  // the complete number before relying on the formatted destination.
  const spellings = [international, national, `0${national}`, `${prefix}${national}`];
  if ([supplied, display].some(value => value && !spellings.includes(value))) return "";
  return international;
}

function validEmail(value: string | null | undefined) {
  const address = normalizeEmail(value ?? "");
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/u.test(address) ? address : "";
}

export function statuspageSubscriberAddress(source: SourceSubscriber) {
  if (source.mode === "email") return validEmail(source.email);
  if (source.mode === "sms") return smsNumber(source);
  if (source.mode === "webhook" && source.endpoint && hasSafeWebhookDestination(source.endpoint)) return new URL(source.endpoint).href;
  return "";
}

/** How a follower of one incident is addressed in Lamp, after `incident:<native incident ID>:`. */
export function followerAddress(mode: string, address: string) {
  const hash = btoa(String.fromCharCode(...sha256(address).match(/../gu)!.map(pair => parseInt(pair, 16)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  return `${mode}:${hash}`;
}

export const cohortOf = (source: SourceSubscriber) => source.sourceCohort === "unsubscribed" ? "unsubscribed"
  : source.quarantined_at || source.purge_at || source.sourceCohort === "quarantined" ? "quarantined" : source.sourceCohort ?? "active";

/** Statuspage lets one destination hold several page records. Settle the ones
 * whose own dates and states leave one reading, without widening consent, and
 * name every other pair together so that one review can reconcile them all. */
export function reconcileStatuspageSubscribers(subscribers: SourceSubscriber[]): SourceSubscriber[] {
  const destinations = new Map<string, SourceSubscriber[]>();
  for (const source of subscribers) {
    const address = source.incident_id || source.page_access_user_id ? "" : statuspageSubscriberAddress(source);
    if (address) destinations.set(`${source.mode}:${address}`, [...destinations.get(`${source.mode}:${address}`) ?? [], source]);
  }
  const settled = new Map<SourceSubscriber, SourceSubscriber>();
  const conflicts: string[] = [];
  const at = (source: SourceSubscriber) => Date.parse(source.created_at ?? "");
  for (const records of destinations.values()) {
    const choices = (source: SourceSubscriber) => JSON.stringify([cohortOf(source), source.components ? [...new Set(source.components)].sort() : null, source.mode === "webhook" ? validEmail(source.email) : null]);
    if (records.every(source => choices(source) === choices(records[0]))) continue;
    const of = (cohort: string) => records.filter(source => cohortOf(source) === cohort);
    const active = of("active"), former = of("unsubscribed"), pending = of("unconfirmed");
    // Someone who subscribed again after leaving is subscribed. Without both dates that is a guess, so it stays a conflict.
    const current = active.filter(source => former.every(left => at(source) > at(left)));
    const known = active.length + former.length + pending.length === records.length
      && active.every(source => Array.isArray(source.components) && !source.component_matrix) && (!active.length || current.length);
    if (!known) {
      const [first] = records, other = records.find(source => choices(source) !== choices(first))!;
      conflicts.push(`Subscriber records ${first.id} and ${other.id} have the same destination but disagree on state, scope or contact.`);
      continue;
    }
    const latest = (rows: SourceSubscriber[]) => rows.reduce((kept, row) => at(row) > at(kept) ? row : kept);
    const kept = latest(current.length ? current : former.length ? former : pending);
    for (const source of records) if (source !== kept) settled.set(source, { ...source, supersededBy: kept.id });
    settled.set(kept, { ...kept, standsFor: records.filter(source => source !== kept).map(source => source.id),
      ...(current.length ? { components: current.some(source => !source.components!.length) ? [] : [...new Set(current.flatMap(source => source.components!))] } : {}) });
  }
  if (conflicts.length) throw new Error(`${conflicts.join(" ")} Reconcile the source records and review again.`);
  return subscribers.map(source => settled.get(source) ?? source);
}

export function mapStatuspageSubscriber(
  source: SourceSubscriber, components: Map<string, {id: string}>, snapshot: Snapshot,
  asOf: string, identify: typeof stableId, seen: Map<string, { sourceId: string; choices: string }>,
  suppliedPageSubscribers: ReadonlySet<string>, incident?: Row,
): Mapped {
  const incidentScope = Boolean(source.incident_id);
  const sourceId = incidentScope ? `incident:${source.incident_id}:${source.id}` : source.id;
  const mode = source.mode;
  const label = labels[mode as keyof typeof labels] ?? mode;
  const name = `${incidentScope ? "Incident " : ""}${label} subscriber`;
  const item = { kind: "subscriber" as const, sourceId, name, channels: [label] };
  const prior = incidentScope ? undefined : snapshot.ownedPageSubscribers?.get(sourceId);
  const skip = (reason: string): Mapped => ({ kind: "subscriber", sourceId, accounting: [{ ...item, outcome: "skipped", reason }] });
  function suspendOrSkip(reason: string, owned = prior, retainedSourceId?: string): Mapped {
    if (!owned) return skip(reason);
    // A catch-up skip retains its previous target. Explicitly suspend the
    // import-owned address when the new response can no longer authorize it.
    // The door checks the previous native revision before applying this change.
    const { sourceId: _sourceId, sms_kind, webhook_format, ...recipient } = owned;
    const deactivation = source.sourceCohort === "unsubscribed" ? "Unsubscribed at Statuspage"
      : source.sourceCohort === "quarantined" || source.quarantined_at || source.purge_at ? "Quarantined at Statuspage"
      : notCarried;
    return { kind: "subscriber", sourceId, retainedSourceId, accounting: [{ ...item, outcome: "changed", subscriberState: "deactivated",
      reason: `${reason} The previously imported page subscription is deactivated.` }], value: { tables: {
      subscribers: [{ ...recipient, ...(sms_kind ? { sms_kind } : {}), ...(webhook_format !== "lamp" ? { webhook_format } : {}),
        state: "deactivated", selection_mode: "selected", deactivation_reason: deactivation,
        deactivated_at: source.quarantined_at ? new Date(source.quarantined_at).toISOString() : asOf, updated_at: asOf }],
      subscriber_components: [],
      ...(sms_kind ? { sms_subscriptions: [{ subscriber_id: owned.id, page_name: "", opt_in_wording: "", pending_since: "" }] } : {}),
    } } };
  }
  if (source.supersededBy) return skip(`Same destination as subscriber ${source.supersededBy}, whose record is the current one.`);
  if (incidentScope && (!incident || incident.lifecycle === "Resolved")) return skip("Only an unresolved incident imported into Lamp can retain incident subscribers.");
  if (source.page_access_user_id) return suspendOrSkip("Audience-specific access cannot be preserved on this public page.");
  if (mode !== "email" && mode !== "webhook" && mode !== "sms") return suspendOrSkip(`Statuspage does not export a usable ${mode} destination for Lamp.`);
  const email = validEmail(source.email);
  const address = statuspageSubscriberAddress(source);
  const contact = mode === "webhook" ? source.endpoint : address;
  if (!contact) return suspendOrSkip(mode === "email" ? "No valid email address." : mode === "sms" ? "No unambiguous international phone number matches a supported source country." : "Missing webhook endpoint.");
  if (!address) return suspendOrSkip("A Statuspage webhook needs a public HTTPS endpoint and a valid contact email.");
  const since = source.created_at ?? "1970-01-01T00:00:00.000Z";
  let id = !source.created_at && prior ? prior.id : identify(`subscriber:${sourceId}`, since);
  let destination = address, retainedSourceId: string | undefined;
  if (incident) destination = `incident:${incident.id}:${followerAddress(mode, address)}`;

  const cohort = cohortOf(source);
  const state = cohort === "active" ? "active" : cohort === "unconfirmed" ? "pending" : "deactivated";
  const missingWebhookContact = mode === "webhook" && !email;
  const webhookContactRequired = "A Statuspage webhook needs a public HTTPS endpoint and a valid contact email.";
  if (missingWebhookContact && state !== "deactivated") return suspendOrSkip(webhookContactRequired);
  const selected = [...new Set(source.components ?? [])];
  const available = selected.filter(code => components.has(code));
  const unknownScope = !incidentScope && (!Array.isArray(source.components) || !!source.component_matrix && !selected.length);
  const missingComponents = available.length !== selected.length;
  const choices = JSON.stringify([mode, cohort, unknownScope ? null : [...selected].sort(), mode === "webhook" ? email : null]);
  const previous = seen.get(destination);
  if (previous && previous.choices !== choices) throw new Error(`Subscriber records ${previous.sourceId} and ${sourceId} have the same destination but disagree on state, scope or contact. Reconcile the source records and review again.`);
  if (!previous) seen.set(destination, { sourceId, choices });
  const duplicate = (of: string) => `Duplicate of subscriber ${of} with the same destination, state and choices.`;
  if (state === "deactivated" && !incidentScope && !prior) {
    const owned = snapshot.ownedPageSubscribersByDestination?.get(address);
    if (owned && subscriberMode(owned) === mode && snapshot.destinations.get(address) === owned.id) {
      // Give the exact source record precedence, even when it appears later.
      // If neither row has that ID, the first identical withdrawal carries it.
      if (suppliedPageSubscribers.has(owned.sourceId)) return skip(duplicate(owned.sourceId));
      if (previous) return skip(duplicate(previous.sourceId));
      // The CSV has no vendor ID. Keep the lineage's source key so the door
      // treats this as a replacement and enforces the prior native revision.
      return suspendOrSkip("Statuspage withdrew consent for this destination.", owned, owned.sourceId);
    }
  }
  if (missingWebhookContact) return suspendOrSkip(webhookContactRequired);
  // A first-time quarantined follower is skipped. Catch-up must deactivate
  // the follow this source previously imported. Check contradictory copies
  // first, even if the quarantined row would otherwise be skipped.
  if (incident && (source.quarantined_at || source.purge_at) && snapshot.destinations.get(destination) !== id) {
    return skip("Quarantined incident follower at the source.");
  }
  if (state !== "deactivated" && unknownScope && !(state === "pending" && source.component_matrix)) return suspendOrSkip("Missing component choices; whole-page consent cannot be inferred.");
  if (state !== "deactivated" && missingComponents) return suspendOrSkip("A selected component is missing; preferences cannot be broadened.");
  if (mode === "sms" && state !== "deactivated") {
    try { validateSmsPhone(address, snapshot.smsCountries); }
    catch { return suspendOrSkip("This SMS country is disabled in Lamp. Enable the country in SMS settings and review the saved responses again."); }
  }
  // Someone who left and subscribed again has a new record there and one row here. The new record takes that row over;
  // the door refuses it when the person changed that row in Lamp.
  const earlier = state === "active" && !previous && !prior ? incidentScope ? snapshot.formerRecords?.get(destination) : snapshot.ownedPageSubscribersByDestination?.get(destination) : undefined;
  if (earlier && subscriberMode(earlier) === mode && snapshot.destinations.get(destination) === earlier.id
      && (incidentScope || !suppliedPageSubscribers.has(earlier.sourceId) || source.standsFor?.includes(earlier.sourceId))) {
    id = earlier.id; retainedSourceId = earlier.sourceId;
  }
  if ((previous || snapshot.destinations.has(destination)) && snapshot.destinations.get(destination) !== id) {
    const reason = previous ? duplicate(previous.sourceId)
      : "This destination already has a subscription in the same scope.";
    return state === "deactivated" || prior && prior.destination !== destination ? suspendOrSkip(reason) : skip(reason);
  }
  snapshot.destinations.set(destination, id);

  const reason = state === "deactivated" ? `${cohort[0].toUpperCase()}${cohort.slice(1)} at Statuspage` : null;
  const sourceCreated = source.created_at ? new Date(source.created_at).toISOString() : prior?.created_at ?? asOf;
  // The native pending clock controls confirmations and erasure. A fresh
  // window preserves the pending record through the move without mailing it.
  const created = state === "pending" ? asOf : sourceCreated;
  const details = [state === "active" ? "Carried as subscribed with the same scope. Import sends nothing."
    : state === "pending" ? "Retained as pending. Lamp’s 72-hour confirmation window starts at import; original creation stays in the source. No invitation sent."
    : `${reason}. Retained as deactivated.`];
  if (source.standsFor) details.push(`Also stands for ${source.standsFor.join(", ")} with the same destination${state === "active" ? "; choices of the current records are combined" : ""}.`);
  if (unknownScope || missingComponents) details.push("Component choices were missing or no longer available. No whole-page selection was inferred.");
  if (source.purge_at) details.push("The source purge deadline is retained as history; Lamp does not schedule that deletion.");
  return { kind: "subscriber", sourceId, retainedSourceId, accounting: [{ ...item, outcome: "imported", reason: details.join(" "), subscriberState: state }], value: { tables: {
    subscribers: [{ id, channel: mode === "email" ? "email" : "webhook", destination, contact_email: mode === "webhook" ? email : null,
      ...(mode === "webhook" ? { webhook_format: "statuspage" } : {}), ...(mode === "sms" ? { sms_kind: 1 } : {}),
      state, selection_mode: (selected.length || unknownScope) && !incident ? "selected" : "all", ...(incident ? { event_kinds_json: '["incidents"]', preferences_set: 1 } : {}),
      token_hash: sha256(`statuspage-import-subscriber:${sourceId}:${contact}`), deactivation_reason: reason,
      deactivated_at: reason && source.quarantined_at && cohort === "quarantined" ? new Date(source.quarantined_at).toISOString() : null,
      created_at: created, updated_at: asOf }],
    subscriber_components: (incident ? [] : available).map(code => ({ id: identify(`subscriber-component:${sourceId}:${code}`, since), subscriber_id: id, component_id: components.get(code)!.id, created_at: created, updated_at: asOf })),
    ...(incident ? { incident_subscriptions: [{ subscriber_id: id, incident_id: incident.id, destination: address, include_report: snapshot.incidentIncludeReport === false ? 0 : 1,
      resolution_at: null, resolution_delivered_at: null, ended_at: null, final_event_id: null, created_at: created }] } : {}),
    ...(mode === "sms" ? { sms_subscriptions: [{ subscriber_id: id, page_name: "", opt_in_wording: "", pending_since: "" }] } : {}),
  } } };
}

function subscriberMode(row: OwnedPageSubscriber) {
  return row.sms_kind ? "sms" : row.channel;
}
