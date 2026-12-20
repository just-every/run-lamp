-- Seek from the requested component, including on continuation pages.
CREATE INDEX incident_component_history ON incident_components(component_id, incident_id, published_at);
CREATE INDEX maintenance_component_history ON maintenance_components(component_id, maintenance_id);
-- UTC publications may have different fractional precision. Seek by instant.
CREATE INDEX incident_history_instant ON incident_updates(incident_id, julianday(published_at), created_at, id);
