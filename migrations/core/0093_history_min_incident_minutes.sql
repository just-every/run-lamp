-- Settings > Look: resolved incidents shorter than this many minutes stay out of the public History and the
-- bars' details; every figure, permalink, feed and notification still carries them. 0 (the default) shows all.
ALTER TABLE page_settings ADD COLUMN history_min_incident_minutes INTEGER NOT NULL DEFAULT 0 CHECK(history_min_incident_minutes BETWEEN 0 AND 1440);
