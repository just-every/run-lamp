-- Base portability checkpoint for operator agent-artifact redaction.
-- Existing local transfers may already have installed this bookkeeping schema.
CREATE TABLE IF NOT EXISTS rer_portability_state (
  id INTEGER PRIMARY KEY CHECK(id=1), source_identity TEXT NOT NULL, epoch INTEGER NOT NULL DEFAULT 0,
  import_job TEXT, applying INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS rer_portability_jobs (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, actor TEXT NOT NULL, phase TEXT NOT NULL,
  completed INTEGER NOT NULL DEFAULT 0, metadata TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS rer_portability_parts (
  job TEXT NOT NULL REFERENCES rer_portability_jobs(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL, sha256 TEXT NOT NULL, PRIMARY KEY(job,idx)
);
CREATE TABLE IF NOT EXISTS rer_portability_segments (
  job TEXT NOT NULL REFERENCES rer_portability_jobs(id) ON DELETE CASCADE,
  part INTEGER NOT NULL, segment INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(job,part,segment)
);
CREATE TABLE IF NOT EXISTS rer_portability_owned (
  job TEXT NOT NULL REFERENCES rer_portability_jobs(id) ON DELETE CASCADE,
  bucket TEXT NOT NULL, key TEXT NOT NULL, PRIMARY KEY(job,bucket,key)
);
CREATE TABLE IF NOT EXISTS rer_portability_journal (
  source TEXT NOT NULL, tombstone TEXT NOT NULL, PRIMARY KEY(source,tombstone)
);
CREATE TABLE IF NOT EXISTS rer_portability_epochs (source TEXT PRIMARY KEY, epoch INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS rer_portability_guard (value INTEGER NOT NULL CHECK(value=1));

-- A request admitted just before native erasure may still be in flight.
-- Fence late capture using the anonymous identity written by that transaction.
CREATE VIEW lamp_erased_agent_operators AS
  SELECT id FROM oa_operators WHERE status='inactive' AND email='deleted-' || lower(id) || '@operator.invalid';

CREATE TRIGGER lamp_agent_sponsor_erasure_insert BEFORE INSERT ON agent_door_agents
WHEN NEW.sponsor IN (SELECT id FROM lamp_erased_agent_operators)
BEGIN
  SELECT RAISE(IGNORE);
END;

CREATE TRIGGER lamp_agent_audit_erasure_insert BEFORE INSERT ON agent_door_audit
WHEN EXISTS (
  SELECT 1 FROM lamp_erased_agent_operators
  WHERE id=json_extract(NEW.row,'$.sponsor.id')
     OR id IN (SELECT value FROM json_each(NEW.row,'$.approval.by'))
)
BEGIN
  SELECT RAISE(ABORT,'lamp_agent_operator_erased');
END;

CREATE TRIGGER lamp_agent_approval_erasure_update BEFORE UPDATE OF approvals ON agent_door_approvals
WHEN EXISTS (
  SELECT 1 FROM json_each(NEW.approvals) AS mark
  WHERE json_extract(mark.value,'$.person') IN (SELECT id FROM lamp_erased_agent_operators)
)
BEGIN
  SELECT RAISE(ABORT,'lamp_agent_operator_erased');
END;

CREATE TRIGGER lamp_agent_review_erasure_update BEFORE UPDATE OF marked_by ON agent_door_reviews
WHEN NEW.marked_by IN (SELECT id FROM lamp_erased_agent_operators)
BEGIN
  SELECT RAISE(ABORT,'lamp_agent_operator_erased');
END;

CREATE TRIGGER lamp_agent_event_erasure_insert BEFORE INSERT ON agent_door_events
WHEN EXISTS (
  SELECT 1 FROM lamp_erased_agent_operators
  WHERE id IN (json_extract(NEW.event,'$.actor.person.id'),json_extract(NEW.event,'$.actor.for.id'))
)
BEGIN
  SELECT RAISE(IGNORE);
END;
