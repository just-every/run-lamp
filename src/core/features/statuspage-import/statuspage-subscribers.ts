import { sha256 } from "../../../../modules/import-kit/src/d1/index.ts";
import { smsCallingCodes, smsCountries, validateSmsPhone } from "../sms/phone";
import { hasSafeWebhookDestination, normalizeEmail } from "../subscribers/destination";
import type { Mapped, Row, Snapshot, stableId } from "./rows";
import type { SourceSubscriber } from "./source";

const labels = { email: "Email", sms: "SMS / phone", webhook: "Webhook" } as const;

function smsNumber(source: SourceSubscriber) {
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

export function mapStatuspageSubscriber(
  source: SourceSubscriber, components: Map<string, {id: string}>, snapshot: Snapshot,
  asOf: string, identify: typeof stableId, seen: Map<string, { sourceId: string; choices: string }>, incident?: Row,
): Mapped {
  const incidentScope = Boolean(source.incident_id);
  const sourceId = incidentScope ? `incident:${source.incident_id}:${source.id}` : source.id;
  const mode = source.mode;
  const label = labels[mode as keyof typeof labels] ?? mode;
  const name = `${incidentScope ? "Incident " : ""}${label} subscriber`;
  const item = { kind: "subscriber" as const, sourceId, name, channels: [label] };
  const skip = (reason: string): Mapped => ({ kind: "subscriber", sourceId, accounting: [{ ...item, outcome: "skipped", reason }] });
  if (incidentScope && (!incident || incident.lifecycle === "Resolved")) return skip("Only an unresolved incident imported into Lamp can retain incident subscribers.");
  if (source.page_access_user_id) return skip("Audience-specific access cannot be preserved on this public page.");
  if (mode !== "email" && mode !== "webhook" && mode !== "sms") return skip(`Statuspage does not export a usable ${mode} destination for Lamp.`);
  const email = validEmail(source.email);
  const contact = mode === "email" ? email : mode === "sms" ? smsNumber(source) : source.endpoint;
  if (!contact) return skip(mode === "email" ? "No valid email address." : mode === "sms" ? "No unambiguous international phone number matches a supported source country." : "Missing webhook endpoint.");
  if (mode === "webhook" && (!hasSafeWebhookDestination(contact) || !email)) return skip("A Statuspage webhook needs a public HTTPS endpoint and a valid contact email.");
  const since = source.created_at ?? "1970-01-01T00:00:00.000Z";
  const id = identify(`subscriber:${sourceId}`, since);
  const address = mode === "webhook" ? new URL(contact).href : contact;
  let destination = address;
  if (incident) {
    const digest = sha256(address);
    const hash = btoa(String.fromCharCode(...digest.match(/../gu)!.map(pair => parseInt(pair, 16)))).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
    destination = `incident:${incident.id}:${mode}:${hash}`;
    // The incident-specific list has no state filter. The quarantine
    // timestamp explicitly disqualifies this person from an active follow.
    if (source.quarantined_at || source.purge_at) return skip("Quarantined incident follower at the source.");
  }

  const cohort = source.sourceCohort === "unsubscribed" ? "unsubscribed"
    : source.quarantined_at || source.purge_at || source.sourceCohort === "quarantined" ? "quarantined" : source.sourceCohort ?? "active";
  const state = cohort === "active" ? "active" : cohort === "unconfirmed" ? "pending" : "deactivated";
  const selected = [...new Set(source.components ?? [])];
  const available = selected.filter(code => components.has(code));
  const unknownScope = !incidentScope && !Array.isArray(source.components);
  const missingComponents = available.length !== selected.length;
  const choices = JSON.stringify([mode, cohort, unknownScope ? null : [...selected].sort(), mode === "webhook" ? email : null]);
  const previous = seen.get(destination);
  if (previous && previous.choices !== choices) throw new Error(`Subscriber records ${previous.sourceId} and ${sourceId} have the same destination but disagree on state, scope or contact. Reconcile the source records and review again.`);
  seen.set(destination, { sourceId, choices });
  if (state !== "deactivated" && unknownScope) return skip("Missing component choices; whole-page consent cannot be inferred.");
  if (state !== "deactivated" && missingComponents) return skip("A selected component is missing; preferences cannot be broadened.");
  if (mode === "sms" && state !== "deactivated") {
    try { validateSmsPhone(address, snapshot.smsCountries); }
    catch { return skip("This SMS country is disabled in Lamp. Enable the country in SMS settings and review the saved responses again."); }
  }
  if (previous && snapshot.destinations.get(destination) !== id) return skip(`Duplicate of subscriber ${previous.sourceId} with the same destination, state and choices.`);
  if (snapshot.destinations.has(destination) && snapshot.destinations.get(destination) !== id) return skip("This destination already has a subscription in the same scope.");
  snapshot.destinations.set(destination, id);

  const reason = cohort === "quarantined" ? "Quarantined at Statuspage" : cohort === "unsubscribed" ? "Unsubscribed at Statuspage" : null;
  const sourceCreated = source.created_at ? new Date(source.created_at).toISOString() : asOf;
  // The native pending clock controls confirmations and erasure. A fresh
  // window preserves the pending record through the move without mailing it.
  const created = state === "pending" ? asOf : sourceCreated;
  const details = [state === "active" ? "Carried as subscribed with the same scope. Import sends nothing."
    : state === "pending" ? "Retained as pending. Lamp’s 72-hour confirmation window starts at import; original creation stays in the source. No invitation sent."
    : `${reason}. Retained as deactivated.`];
  if (unknownScope || missingComponents) details.push("Component choices were missing or no longer available. The opt-out remains in force and no whole-page selection was inferred.");
  if (source.purge_at) details.push("The source purge deadline is retained as history; Lamp does not schedule that deletion.");
  return { kind: "subscriber", sourceId, accounting: [{ ...item, outcome: "imported", reason: details.join(" "), subscriberState: state }], value: { tables: {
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
