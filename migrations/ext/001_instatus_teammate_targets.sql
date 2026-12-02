-- One journal marker per active operator the Instatus move-in creates.
CREATE TABLE statuspage_import_teammate_targets (
  id TEXT PRIMARY KEY REFERENCES oa_operators(id) ON DELETE CASCADE,
  revision TEXT NOT NULL
);
