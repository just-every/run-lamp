-- Old notices can carry an operator ID for either a person or a sponsored agent.
ALTER TABLE maintenance_notices ADD COLUMN operator_publication INTEGER NOT NULL DEFAULT 0 CHECK(operator_publication IN (0,1));
ALTER TABLE component_notification_events ADD COLUMN operator_publication INTEGER NOT NULL DEFAULT 0 CHECK(operator_publication IN (0,1));

CREATE VIEW lamp_operator_public_events AS
  SELECT 'maintenance-notice' AS kind,id FROM maintenance_notices WHERE operator_publication=1
  UNION ALL SELECT 'component-change',id FROM component_notification_events WHERE operator_publication=1
  UNION ALL SELECT 'incident-update',u.id FROM incident_updates u JOIN audit_entries a ON a.id=u.id||'-audit'
    WHERE a.entity_type='incident-update' AND a.entity_id=u.id AND a.action='published'
      AND json_extract(a.payload_json,'$.publicationOrigin')='operator'
  UNION ALL SELECT 'incident-report',r.id FROM incident_reports r JOIN audit_entries a ON a.id=r.id||'-publish-'||r.published_at
    WHERE a.entity_type='incident-report' AND a.entity_id=r.id AND a.action='published'
      AND a.operator_id IS NOT NULL AND r.published_at IS NOT NULL;

CREATE VIEW lamp_operator_channel_posts AS
  SELECT x.id,x.subscriber_id AS destination_id,
    CASE x.kind WHEN 'component' THEN 'component.changed' WHEN 'maintenance' THEN 'maintenance.notice' END AS event
  FROM channel_subscriber_events x JOIN lamp_operator_public_events o ON o.id=x.event_id
    AND o.kind=CASE x.kind WHEN 'component' THEN 'component-change' WHEN 'maintenance' THEN 'maintenance-notice' END
  UNION ALL
  SELECT p.id,p.destination_id,'incident.update'
  FROM delivery_channel_posts p JOIN lamp_operator_public_events o ON o.id=p.incident_update_id AND o.kind='incident-update';
