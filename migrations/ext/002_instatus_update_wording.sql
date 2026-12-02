-- A published Instatus message must travel with the incident. Native backups
-- intentionally leave behind the private source journal and its replay grants.
ALTER TABLE incident_updates ADD COLUMN imported_message TEXT;
