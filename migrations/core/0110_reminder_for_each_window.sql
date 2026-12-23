-- A window that moves after its reminder needs another for its new start. The
-- reminder's own insert admits one per window as last changed; the other
-- lifecycle notices stay unique.
DROP INDEX maintenance_notices_one_transition_idx;
CREATE UNIQUE INDEX maintenance_notices_one_transition_idx ON maintenance_notices(maintenance_id, kind)
  WHERE kind IN ('scheduled', 'started', 'completed');
