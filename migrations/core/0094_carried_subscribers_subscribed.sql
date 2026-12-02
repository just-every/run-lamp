-- A move-in now carries a page's email subscribers across as subscribed (MOVE-002, MOVE-013). An earlier Lamp held a
-- Sorry or Business import's subscribers for cutover, or kept them pending an owner's invitation; that release and
-- invitation are gone, so the ones never mailed arrive subscribed now, as a new import would bring them. A subscriber
-- already sent an invitation was told it would hear nothing more unless it confirmed, so it keeps that pending state
-- and its 72-hour window. Only rows a completed import still holds change. The subscriber limit is kept: if these
-- rows would pass it, nothing changes.
UPDATE subscribers SET state = 'active', deactivation_reason = NULL, deactivated_at = NULL,
  updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE channel = 'email'
  AND (state = 'pending' OR (state = 'deactivated' AND deactivation_reason IN ('held for Sorry cutover', 'held for Business cutover')))
  AND id IN (SELECT p.target_id FROM ik_provenance p JOIN ik_jobs j ON j.id = p.job_id
    WHERE j.destination = 'lamp' AND j.state = 'completed' AND p.target_kind = 'subscriber' AND p.reversed = 0)
  AND NOT EXISTS (SELECT 1 FROM statuspage_import_invites i WHERE i.subscriber_id = subscribers.id AND i.sent_at IS NOT NULL)
  AND (SELECT COUNT(*) FROM subscribers WHERE state IN ('pending', 'active')
    OR (state = 'deactivated' AND deactivation_reason IN ('held for Sorry cutover', 'held for Business cutover'))) < 25000;
