import { entityTables, type Row } from "./rows";

/** A Business door move-in also records which source bundle its namespace was
 * read from, so a catch-up replaces that record instead of losing it. */
const sourceTables = { statuspage_import_sources: "id" };

/** Every native table an import target owns, keyed by its owning column. */
export const tablesOf = (kind: string): Record<string, string> => {
  if (kind === "source") return sourceTables;
  const tables = entityTables[kind as keyof typeof entityTables];
  if (!tables) throw new Error("Unsupported import native kind.");
  if (kind === "subscriber") return { ...tables, sms_subscriptions: "subscriber_id" };
  if (kind === "component") return { ...tables, component_standing_claims: "component_id" };
  if (kind === "maintenance") return { ...tables, import_maintenance_updates: "maintenance_id", maintenance_automation: "maintenance_id" };
  return tables;
};
// A missing child keeps the value hash of a journal that did not seal it.
export const optionalNativeTables = new Set([
  "import_maintenance_updates", "maintenance_automation", "component_standing_claims", "incident_reports", "incident_subscriptions", "sms_subscriptions",
]);

// Keep both automation fields in every fence, even for a sidecar-free journal.
export const fixedNativeColumns: Record<string, string[] | undefined> = {
  maintenance_automation: ["maintenance_id", "auto_start", "auto_complete"],
};

export const nativeKinds = [...Object.keys(entityTables), "source"];
/** Kinds newer than the shared marker table's kind check keep their own. */
const ownMarkers: Record<string, string> = { page: "statuspage_import_page_targets", template: "statuspage_import_template_targets", "update-template": "statuspage_import_update_template_targets", source: "statuspage_import_source_targets" };
export const markerTable = (kind: string) => ownMarkers[kind] ?? "statuspage_import_targets";
export const markerWhere = (kind: string) => kind in ownMarkers ? { sql: "id=?", params: [] as string[] } : { sql: "kind=? AND id=?", params: [kind] };
/** Every import marker as (kind, id, revision). */
export const allMarkers = ["SELECT kind,id,revision FROM statuspage_import_targets", ...Object.entries(ownMarkers).map(([kind, table]) => `SELECT '${kind}' AS kind,id,revision FROM ${table}`)].join(" UNION ALL ");

/** Defaults added after old import journals were sealed do not constitute an
 * owner edit: a native value equal to its default reads as absent. */
export const sealedDefaults: Record<string, Row> = {
  component_groups: { statuspage_id: null, description: null },
  components: { statuspage_id: null, statuspage_uptime_json: null, statuspage_showcase: null, only_show_if_degraded: 0, uptime_start_date: null, region: null, page_order: null },
  // Nullable vendor attribution leaves sealed component history unchanged.
  // An actual attributed source remains an edit protected by custody and undo.
  component_state_history: { source_name: null, source_url: null },
  // Additive subscriber intake, format and preference defaults leave sealed imports unchanged.
  // A real attribution, non-default format, preference choice or SMS marker remains an edit.
  subscribers: { created_by_operator_id: null, webhook_format: "lamp", event_kinds_json: '["incidents","maintenance","components"]', minimum_impact: null, chat_kind: null, preferences_set: 0, sms_kind: 0 },
  // Existing import journals predate per-update component snapshots. Empty
  // migration defaults are not an operator edit; real published changes are.
  incident_updates: { statuspage_id: null, statuspage_update_json: null, component_changes_json: "[]", component_snapshot_json: "[]", automation_attribution: null, automation_receipt_id: null },
  // Unapproved automation defaults do not turn imported templates into edits.
  incident_templates: { channels_json: "[]", resolved_update_json: null, kind: "incident", source_metadata_json: null },
  incidents: { statuspage_id: null, statuspage_shortlink: null, impact_override: null, public_hidden: 0, statuspage_page_wide: 0 },
  incident_components: { detached_internal: 0 },
  maintenance: { statuspage_id: null, statuspage_shortlink: null, affected_audience: null, customer_impact: null, public_hidden: 0 },
  import_maintenance_updates: { statuspage_id: null },
  maintenance_components: { detached_internal: 0 },
};
