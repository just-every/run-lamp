-- Import custody owns the changed public presentation, never the settings
-- singleton. Keep its original presentation until the last untouched undo.
CREATE TABLE statuspage_import_page_targets (
  id TEXT PRIMARY KEY NOT NULL REFERENCES page_settings(id),
  revision TEXT NOT NULL
);
CREATE TABLE statuspage_import_page_baselines (
  id TEXT PRIMARY KEY NOT NULL REFERENCES page_settings(id),
  before_json TEXT NOT NULL CHECK(json_valid(before_json))
);
CREATE VIEW statuspage_import_page_values AS
  SELECT p.id, page_name, tagline, timezone, accent_color, theme, email_branding, b.before_json
  FROM page_settings p JOIN statuspage_import_page_baselines b ON b.id=p.id;

-- A first apply must still match the presentation reviewed by the owner,
-- even if the settings changed between the last review check and the batch.
CREATE TRIGGER statuspage_page_baseline_guard BEFORE INSERT ON statuspage_import_page_baselines
WHEN NOT EXISTS (SELECT 1 FROM page_settings p WHERE p.id=NEW.id
  AND p.page_name=json_extract(NEW.before_json,'$.page_name') AND p.tagline=json_extract(NEW.before_json,'$.tagline')
  AND p.timezone=json_extract(NEW.before_json,'$.timezone') AND p.accent_color=json_extract(NEW.before_json,'$.accent_color')
  AND p.theme=json_extract(NEW.before_json,'$.theme') AND p.email_branding=json_extract(NEW.before_json,'$.email_branding'))
BEGIN SELECT RAISE(ABORT, 'Page settings changed since review'); END;
