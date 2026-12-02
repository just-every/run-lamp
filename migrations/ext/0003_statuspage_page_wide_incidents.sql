-- Only a visibility-verified public Statuspage capture with no component
-- selection may publish a page-wide incident. Existing incidents keep their
-- normal attachment-based visibility.
ALTER TABLE incidents ADD COLUMN statuspage_page_wide INTEGER NOT NULL DEFAULT 0 CHECK(statuspage_page_wide IN (0,1));
