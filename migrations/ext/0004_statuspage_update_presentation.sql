-- These published fields belong to the product record. Native archives omit
-- the private import journal, and earlier journals keep their original seal.
ALTER TABLE incident_updates ADD COLUMN statuspage_update_json TEXT
  CHECK (statuspage_update_json IS NULL OR (json_valid(statuspage_update_json) AND json_type(statuspage_update_json) = 'object'));
