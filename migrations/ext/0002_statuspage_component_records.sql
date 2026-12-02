-- Source-reported range totals are facts with no transition timestamps.
-- Keep them with the component so they survive a Lamp data export and restore.
ALTER TABLE components ADD COLUMN statuspage_uptime_json TEXT
  CHECK (statuspage_uptime_json IS NULL OR (json_valid(statuspage_uptime_json) AND json_type(statuspage_uptime_json) = 'array'));
ALTER TABLE components ADD COLUMN statuspage_showcase INTEGER CHECK (statuspage_showcase IN (0, 1));
ALTER TABLE component_groups ADD COLUMN description TEXT;
