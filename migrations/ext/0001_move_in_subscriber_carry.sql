-- Relay receipts have the same lifetime and archive policy as the import door job.
-- Store counts and a position in the native journal. The address stays in its subscription.
CREATE TABLE ik_door_subscriber_carry (
  job_id TEXT PRIMARY KEY NOT NULL REFERENCES ik_jobs(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  cursor INTEGER NOT NULL DEFAULT -1,
  carried INTEGER NOT NULL DEFAULT 0,
  already_confirmed INTEGER NOT NULL DEFAULT 0,
  skipped_invalid INTEGER NOT NULL DEFAULT 0,
  skipped_left INTEGER NOT NULL DEFAULT 0,
  skipped_duplicate INTEGER NOT NULL DEFAULT 0,
  remaining INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','local','failed','complete')),
  error_code TEXT,
  message TEXT,
  retry_at TEXT,
  lease_id TEXT,
  lease_until TEXT
);

CREATE VIEW ik_door_subscriber_carry_candidates AS
SELECT p.job_id, p.ordinal, COALESCE(i.destination, s.destination) AS email
FROM ik_provenance p
JOIN subscribers s ON s.id = p.target_id
LEFT JOIN incident_subscriptions i ON i.subscriber_id = s.id
WHERE p.destination = 'lamp' AND p.target_kind = 'subscriber' AND p.reversed = 0
  AND s.channel = 'email' AND s.state = 'active' AND i.ended_at IS NULL;

-- Record new work in the same commit that completes the import. Opening an older
-- import never enrolls subscribers, and a lost apply response can be recovered.
CREATE TRIGGER ik_door_subscriber_carry_completed AFTER UPDATE OF state ON ik_jobs
WHEN NEW.destination = 'lamp' AND OLD.state <> 'completed' AND NEW.state = 'completed'
BEGIN
  INSERT INTO ik_door_subscriber_carry(job_id, source, remaining)
    SELECT NEW.id, COALESCE((SELECT namespace FROM ik_door_plans WHERE job_id = NEW.id), NEW.namespace), count(*)
    FROM ik_door_subscriber_carry_candidates WHERE job_id = NEW.id HAVING count(*) > 0;
END;

-- Keep the reason for each refused attempt even when a later retry succeeds.
CREATE TABLE ik_door_subscriber_carry_failures (
  id INTEGER PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES ik_door_subscriber_carry(job_id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  remaining INTEGER NOT NULL
);
CREATE INDEX ik_door_subscriber_carry_failure_job ON ik_door_subscriber_carry_failures(job_id, id);

CREATE TRIGGER ik_door_subscriber_carry_refused AFTER UPDATE OF state ON ik_door_subscriber_carry
WHEN NEW.state = 'failed' AND OLD.lease_id IS NOT NULL AND NEW.lease_id IS NULL
BEGIN
  INSERT INTO ik_door_subscriber_carry_failures(job_id, message, remaining)
    VALUES (NEW.job_id, NEW.message, NEW.remaining);
END;
