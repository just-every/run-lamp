import type { D1Sql, TargetRow } from "../../../../modules/import-kit/src/d1/index";
import type { ImportedPageSettings } from "./page-settings";
import type { NativeValue } from "./rows";

export function readImportPageSettings(db: D1Database) {
  return db.prepare(`SELECT p.id, page_name, tagline, timezone, accent_color, theme, email_branding, before_json
    FROM page_settings p LEFT JOIN statuspage_import_page_baselines b ON b.id=p.id WHERE p.id='default'`).first<ImportedPageSettings>();
}

const setPresentation = "UPDATE page_settings SET page_name=?,tagline=?,timezone=?,accent_color=?,theme=?,email_branding=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id='default'";

/** The kit checks the current presentation and records its marker in the
 * same D1 transaction. Never replace or erase the native settings singleton. */
export function writeImportPageSettings(row: TargetRow): D1Sql[] {
  const value = (row.value as unknown as NativeValue).tables.statuspage_import_page_values[0];
  return [
    { sql: "INSERT INTO statuspage_import_page_baselines(id,before_json) SELECT 'default',? WHERE NOT EXISTS (SELECT 1 FROM statuspage_import_page_baselines WHERE id='default')", params: [value.before_json] },
    { sql: setPresentation, params: [value.page_name, value.tagline, value.timezone, value.accent_color, value.theme, value.email_branding] },
    { sql: "INSERT INTO statuspage_import_page_targets(id,revision) VALUES('default',?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision", params: [row.revision!] },
  ];
}

export function undoImportPageSettings(): D1Sql[] {
  return [
    { sql: `UPDATE page_settings SET (page_name,tagline,timezone,accent_color,theme,email_branding)=(
        SELECT json_extract(before_json,'$.page_name'),json_extract(before_json,'$.tagline'),json_extract(before_json,'$.timezone'),
        json_extract(before_json,'$.accent_color'),json_extract(before_json,'$.theme'),json_extract(before_json,'$.email_branding')
        FROM statuspage_import_page_baselines WHERE id='default'), updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id='default'` },
    { sql: "DELETE FROM statuspage_import_page_targets WHERE id='default'" },
    { sql: "DELETE FROM statuspage_import_page_baselines WHERE id='default'" },
  ];
}
