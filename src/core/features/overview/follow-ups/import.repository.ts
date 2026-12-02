/** A subscriber list the owner added in Subscribers (CSV) waits for its confirmations; a move-in's carried
 * subscribers arrive subscribed and have nothing to follow up. */
export const importFollowUpsSql = `
SELECT 'imported-invitation:' || s.id AS id,'imported-invitation' AS kind,
  'Subscriber confirmation expires' AS title,o.id AS owner_id,o.display_name AS owner_name,
  strftime('%Y-%m-%dT%H:%M:%fZ',s.created_at,'+72 hours') AS due_at,
  'The subscriber confirms, unsubscribes, or the pending invitation expires.' AS stop_condition,
  CASE WHEN julianday(s.created_at,'+72 hours')<=julianday(c.now) THEN 'The subscription confirmation has expired and awaits removal.' END AS failure_message,
  CASE WHEN julianday(s.created_at,'+72 hours')<=julianday(c.now) THEN strftime('%Y-%m-%dT%H:%M:%fZ',s.created_at,'+72 hours') END AS failure_at,
  '/app/subscribers' AS link,json_array(s.id,s.created_at,julianday(s.created_at,'+72 hours')<=julianday(c.now)) AS occurrence
FROM subscribers s JOIN subscriber_intake a ON a.subscriber_id=s.id
LEFT JOIN oa_operators o ON o.id=a.operator_id AND o.status='active'
CROSS JOIN follow_up_clock c
WHERE s.state='pending' AND NOT EXISTS(SELECT 1 FROM ik_provenance p WHERE p.destination='lamp' AND p.target_kind='subscriber' AND p.target_id=s.id AND p.reversed=0)`;
