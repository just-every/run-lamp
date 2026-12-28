import type { D1Sql } from "../../../../../modules/import-kit/src/d1/index";
import { assertion, sql } from "../../../../../modules/import-kit/src/door/store";
import { stableId, type Row } from "../rows";
import type { ReadSource } from "../source";
import { normalizeEmail } from "../../subscribers/destination";
import { emailDecisions } from "./email-decisions";
import { digest, unchanged } from "./preference-mapping.repository";
import { memberHash } from "./preference-batch";

async function loadMembers(db: D1Database, batches: string[]) {
  const members = (await db.prepare("SELECT * FROM sorry_preference_members WHERE batch_id IN (SELECT value FROM json_each(?)) ORDER BY subscriber_id").bind(JSON.stringify(batches)).all<Row>()).results;
  const byId = new Map(members.map(m => [String(m.subscriber_id), m.value_hash]));
  const keys = [...byId.keys()];
  const load = async (table: string, column: string) => (await db.prepare(`SELECT * FROM ${table} WHERE ${column} IN
    (SELECT value FROM json_each(?)) ORDER BY id`).bind(JSON.stringify(keys)).all<Row>()).results;
  const rows = await load("subscribers", "id"), links = await load("subscriber_components", "subscriber_id");
  const selected = new Map<string, Row[]>();
  for (const link of links) {
    const key = String(link.subscriber_id);
    selected.set(key, [...selected.get(key) ?? [], link]);
  }
  const current = rows.map(row => memberHash(row, selected.get(String(row.id)) ?? []));
  const matching = rows.map(row => String(row.id)).filter((key, i) => byId.get(key) === current[i]);
  const guards = [
    ...unchanged("sorry_preference_members", "batch_id", batches, members),
    ...unchanged("subscribers", "id", keys, rows),
    ...unchanged("subscriber_components", "subscriber_id", keys, links),
  ];
  return { keys, load, rows, selected, matching, guards, current };
}

/** Reversal uses its own native ownership witness even after source expiry.
 * Keep edited records and every subscriber with dependent work. */
export async function unchangedMembers(db: D1Database, id: string) {
  const { keys, load, matching, guards } = await loadMembers(db, [id]);
  const tables = ["subscriber_tokens", "subscriber_intake", "incident_subscriptions", "subscriber_chat_destinations",
    "sms_consents", "sms_inbound_events", "statuspage_import_invites", "sms_subscriptions", "sms_deliveries", "notification_deliveries", "component_notification_deliveries",
    "report_notification_deliveries", "channel_subscriber_events"];
  const markers = await load("statuspage_import_targets", "id");
  const cited = new Set(markers.map(marker => String(marker.id)));
  for (const table of tables) {
    const { results } = await db.prepare(`SELECT DISTINCT subscriber_id FROM ${table} WHERE subscriber_id IN
      (SELECT value FROM json_each(?))`).bind(JSON.stringify(keys)).all<{ subscriber_id: string }>();
    for (const row of results) cited.add(row.subscriber_id);
  }
  // A later delivery can prevent undo without changing an active subscription.
  const ids = matching.filter(key => !cited.has(key));
  guards.push(...unchanged("statuspage_import_targets", "id", keys, markers),
    ...tables.map(table => assertion(sql(`NOT EXISTS(SELECT 1 FROM ${table} WHERE subscriber_id IN (SELECT value FROM json_each(?)))`, JSON.stringify(ids)))),
  );
  return { ids, guards, matching: matching.length };
}

/** This is an addition, never a sync. Only members of active batches for
 * this page can be absent. Include locally edited members retained by undo. */
export async function reviewEarlierMembers(db: D1Database, source: ReadSource, components: Map<string, { id: string }>,
  prior: { activeBatches: string[]; withdrawn: Set<string> }, guards: D1Sql[]) {
  if (!prior.activeBatches.length) return;
  const members = await loadMembers(db, prior.activeBatches);
  guards.push(...members.guards);
  if (!members.rows.length) return;
  const decisions = emailDecisions(source);
  const byId = new Map(decisions.map(item => [stableId("subscriber:" + item.id, "1970-01-01T00:00:00.000Z", "sorry"), item]));
  const addresses = new Map<string, number>();
  for (const { email } of decisions) if (email) addresses.set(email, (addresses.get(email) ?? 0) + 1);

  const original = new Set(members.matching);
  const issues = { absent: 0, withdrawn: 0, disabled: 0, scope: 0, identity: 0, unresolved: 0 };
  let active = 0, editedHere = 0;
  for (const row of members.rows) {
    if (row.state !== "active") continue;
    active++;
    const id = String(row.id), email = normalizeEmail(String(row.destination));
    if (!original.has(id)) editedHere++;
    const choice = byId.get(id);
    if (!choice && !addresses.has(email)) issues.absent++;
    else if (!choice || choice.email !== email) issues.identity++;
    else if (choice.exclusion === "withdrawn") issues.withdrawn++;
    else if (choice.exclusion === "disabled" || choice.exclusion === "inactive") issues.disabled++;
    else if (choice.exclusion || addresses.get(email) !== 1 || prior.withdrawn.has(email)) issues.unresolved++;
    else {
      const expected = choice.components.map(key => components.get(key)?.id).sort();
      const actual = (members.selected.get(id) ?? []).map(link => link.component_id).sort();
      if (row.selection_mode !== (expected.length ? "selected" : "all") ||
          expected.length !== actual.length || expected.some((value, index) => value !== actual[index])) issues.scope++;
    }
  }
  const report = { active, editedHere, noLongerActive: members.rows.length - active, issues };
  // Equal totals must not let two swapped local choices pass approval.
  return { report, snapshot: digest([members.current, report]) };
}

export type EarlierImports = NonNullable<Awaited<ReturnType<typeof reviewEarlierMembers>>>["report"];
