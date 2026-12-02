-- Public reader identities and redirect addresses travel with the native
-- records. Original files, subscriber data and import authority stay separate.
ALTER TABLE component_groups ADD COLUMN statuspage_id TEXT;
ALTER TABLE components ADD COLUMN statuspage_id TEXT;
ALTER TABLE incidents ADD COLUMN statuspage_id TEXT;
ALTER TABLE incidents ADD COLUMN statuspage_shortlink TEXT;
ALTER TABLE maintenance ADD COLUMN statuspage_id TEXT;
ALTER TABLE maintenance ADD COLUMN statuspage_shortlink TEXT;
ALTER TABLE incident_updates ADD COLUMN statuspage_id TEXT;
ALTER TABLE import_maintenance_updates ADD COLUMN statuspage_id TEXT;

CREATE INDEX statuspage_group_ids ON component_groups(statuspage_id) WHERE statuspage_id IS NOT NULL;
CREATE INDEX statuspage_component_ids ON components(statuspage_id) WHERE statuspage_id IS NOT NULL;
CREATE INDEX statuspage_incident_ids ON incidents(statuspage_id) WHERE statuspage_id IS NOT NULL;
CREATE INDEX statuspage_maintenance_ids ON maintenance(statuspage_id) WHERE statuspage_id IS NOT NULL;
CREATE INDEX statuspage_update_ids ON incident_updates(statuspage_id) WHERE statuspage_id IS NOT NULL;
CREATE INDEX statuspage_maintenance_update_ids ON import_maintenance_updates(statuspage_id) WHERE statuspage_id IS NOT NULL;
