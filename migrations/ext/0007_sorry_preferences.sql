-- Installation-private review and receipt. No second copy of source rows.
CREATE TABLE sorry_preference_batches (
  id TEXT PRIMARY KEY,
  installation TEXT NOT NULL,
  door_key TEXT NOT NULL,
  upload_id TEXT NOT NULL,
  bundle_hash TEXT NOT NULL,
  head_id TEXT NOT NULL,
  head_hash TEXT NOT NULL,
  mapping_hash TEXT NOT NULL,
  reviewed_at TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  original_json TEXT NOT NULL,
  operation_id TEXT UNIQUE,
  reversed INTEGER CHECK(reversed >= 0)
);
CREATE UNIQUE INDEX sorry_preference_upload ON sorry_preference_batches(installation,door_key,upload_id)
  WHERE operation_id IS NOT NULL;
CREATE TABLE sorry_preference_members (
  subscriber_id TEXT PRIMARY KEY REFERENCES subscribers(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL REFERENCES sorry_preference_batches(id),
  value_hash TEXT NOT NULL
);
CREATE INDEX sorry_preference_batch_members ON sorry_preference_members(batch_id);
