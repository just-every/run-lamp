-- Existing and imported windows keep their notice behavior and review digests.
-- Agent-created windows carry this exclusion through future notices and restore.
CREATE TABLE maintenance_sms_disabled (
  maintenance_id TEXT PRIMARY KEY NOT NULL REFERENCES maintenance(id) ON DELETE CASCADE
);
