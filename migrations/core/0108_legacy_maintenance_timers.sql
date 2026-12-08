-- An operator's existing schedule authorizes its next timer notices. Keep the
-- original announcement out of lamp_operator_public_events and its old outbox.
-- The mark is its own table, filled by one INSERT that reads only tables every
-- earlier backup holds: rer import replays it over such a backup as the live
-- upgrade ran it, where it refuses an UPDATE of maintenance_notices. A window an
-- agent created (maintenance_sms_disabled, written with the window) is excluded
-- where the mark is read, in the maintenance repository. 0105 has just added
-- operator_publication as 0 on every existing notice.
CREATE TABLE maintenance_legacy_operator_timers (
  notice_id TEXT PRIMARY KEY NOT NULL
);

INSERT INTO maintenance_legacy_operator_timers (notice_id)
SELECT n.id FROM maintenance_notices AS n
WHERE n.author_operator_id IS NOT NULL
  AND n.id IN (
    SELECT (SELECT last.id FROM maintenance_notices last
            WHERE last.maintenance_id = m.id AND last.kind IN ('scheduled', 'rescheduled')
            ORDER BY last.created_at DESC, last.id DESC LIMIT 1)
    FROM maintenance m WHERE m.state IN ('Scheduled', 'In progress')
  )
  AND (
    -- Legacy agent creates wrote the sponsor's operator ID, so a mark may name
    -- one; the repository's maintenance_sms_disabled check excludes it, and that
    -- row survives expiry and erasure of the agent's call/audit.
    (n.kind = 'scheduled' AND (
      EXISTS (SELECT 1 FROM audit_entries a WHERE a.id = n.id || '-audit'
              AND a.entity_type = 'maintenance' AND a.entity_id = n.maintenance_id
              AND a.action = 'notice-published' AND a.operator_id = n.author_operator_id
              AND a.created_at = n.created_at AND json_extract(a.payload_json, '$.kind') = 'scheduled')
      -- Before notice audits existed, native creation wrote the reference and
      -- title as the notice body in the window's creation transaction.
      OR EXISTS (SELECT 1 FROM maintenance m WHERE m.id = n.maintenance_id
                 AND m.created_by_operator_id = n.author_operator_id AND m.created_at = n.created_at
                 AND m.affected_audience IS NULL AND m.customer_impact IS NULL
                 AND n.body = m.reference || ': ' || m.title)
    ))
    -- Only the native operator could reschedule, extend or reinstate. The same
    -- operator may have taken over a window originally scheduled by an agent.
    OR (n.kind = 'rescheduled' AND EXISTS (
      SELECT 1 FROM audit_entries a WHERE a.entity_type = 'maintenance' AND a.entity_id = n.maintenance_id
        AND a.action = 'notice-published' AND a.operator_id = n.author_operator_id AND a.created_at = n.created_at
    ))
  );
