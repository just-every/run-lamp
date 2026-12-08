-- Captured from a8690af9 with one component and the same owner as agent sponsor.
-- POST /api/app/maintenance created SCH-1. Under signed /1 policy, authenticated
-- MCP lamp.maintenance.schedule created SCH-2 and SCH-3. The owner then used
-- PUT /api/app/maintenance/:id/window on SCH-3. Only setup and maintenance
-- records are retained. Inserting oa_operators projects the operator identity.
INSERT INTO oa_operators (id, email, display_name, role, status, version, created_at) VALUES
  ('01J00000000000000000000091', 'synthetic-lamp-owner@example.test', 'Synthetic Lamp owner', 'owner', 'active', 1, 1796687897377);

INSERT INTO oa_bootstrap (singleton, claim_id, claimed_at) VALUES
  (1, '01J00000000000000000000091', 1796687897377);

INSERT INTO page_settings (id, page_name, tagline, accent_color, timezone, hostname, footer_credit_enabled, created_at, updated_at, logo_key, logo_content_type, widget_allowed_origins, mail_from_address, ai_tone_instructions, feed_id, wording_blocked_terms, wording_friendly_length, email_branding, template, widget_appearance, theme, theme_assets, history_min_incident_minutes) VALUES
  ('default', 'Synthetic Lamp follow-ups', 'Durable obligation fixture', '#16794C', 'UTC', 'status.example.test', 1, '2026-10-01', '2026-10-01', NULL, NULL, '[]', 'synthetic-lamp-sender@example.test', '', 'synthetic-lamp-feed-1', '[]', 160, '{}', 'default', '{"variant":"banner","position":"bottom-right","background":"#ffffff","color":"#182d24","hideOperational":false}', '{}', '{}', 0);

INSERT INTO setup_readiness (step, evidence_key, checked_at) VALUES
  ('first-run', 'complete', '2026-10-01');

INSERT INTO components (id, group_id, name, description, internal, display_order, note, created_at, updated_at, only_show_if_degraded, uptime_start_date, region, page_order, statuspage_uptime_json, statuspage_showcase, statuspage_id) VALUES
  ('01M99F39A0AAXD50PMH591KT4J', NULL, 'Database', '', 0, 0, '', '2026-12-07T23:58:17.920Z', '2026-12-07T23:58:17.920Z', 0, NULL, NULL, NULL, NULL, NULL, NULL);

INSERT INTO maintenance (id, reference, title, state, starts_at, ends_at, completed_at, created_by_operator_id, created_at, updated_at, affected_audience, customer_impact, public_hidden, statuspage_id, statuspage_shortlink) VALUES
  ('01M99F39E0ZTJNX59K2HSJNXPJ', 'SCH-1', 'Owner schedule', 'Scheduled', '2026-12-10T23:58:18.036Z', '2026-12-11T02:58:18.036Z', NULL, '01J00000000000000000000091', '2026-12-07T23:58:18.048Z', '2026-12-07T23:58:18.048Z', 'Developers', 'Delayed sync', 0, NULL, NULL),
  ('01M99F39HDDMKP3K1M7DKBMG91', 'SCH-2', 'Agent schedule', 'Scheduled', '2026-12-10T23:58:18.036Z', '2026-12-11T02:58:18.036Z', NULL, '01J00000000000000000000091', '2026-12-07T23:58:18.157Z', '2026-12-07T23:58:18.157Z', 'Developers', 'Delayed sync', 0, NULL, NULL),
  ('01M99F39MHFBM07AB557JNMFTV', 'SCH-3', 'Owner rescheduled', 'Scheduled', '2026-12-10T23:58:18.036Z', '2026-12-11T02:58:18.036Z', NULL, '01J00000000000000000000091', '2026-12-07T23:58:18.257Z', '2026-12-07T23:58:18.348Z', 'Developers', 'Delayed sync', 0, NULL, NULL);

INSERT INTO maintenance_components (id, maintenance_id, component_id, component_name, state, created_at, updated_at, detached_internal) VALUES
  ('01M99F39E1S8FGT887FG48H3DM', '01M99F39E0ZTJNX59K2HSJNXPJ', '01M99F39A0AAXD50PMH591KT4J', 'Database', 'Under maintenance', '2026-12-07T23:58:18.048Z', '2026-12-07T23:58:18.048Z', 0),
  ('01M99F39HEKKQYJ0HYG08ZMJBZ', '01M99F39HDDMKP3K1M7DKBMG91', '01M99F39A0AAXD50PMH591KT4J', 'Database', 'Under maintenance', '2026-12-07T23:58:18.157Z', '2026-12-07T23:58:18.157Z', 0),
  ('01M99F39MHPS1W9V4M6BWDKH6X', '01M99F39MHFBM07AB557JNMFTV', '01M99F39A0AAXD50PMH591KT4J', 'Database', 'Under maintenance', '2026-12-07T23:58:18.257Z', '2026-12-07T23:58:18.257Z', 0);

INSERT INTO maintenance_automation (maintenance_id, auto_start, auto_complete) VALUES
  ('01M99F39E0ZTJNX59K2HSJNXPJ', 1, 1),
  ('01M99F39HDDMKP3K1M7DKBMG91', 1, 1),
  ('01M99F39MHFBM07AB557JNMFTV', 1, 1);

INSERT INTO maintenance_notices (id, maintenance_id, kind, body, published_at, author_operator_id, created_at, updated_at) VALUES
  ('01M99F39E1Q773Y9THMZQMYZPZ', '01M99F39E0ZTJNX59K2HSJNXPJ', 'scheduled', 'SCH-1: Owner schedule

Who is affected: Developers

Customer impact: Delayed sync', '2026-12-07T23:58:18.048Z', '01J00000000000000000000091', '2026-12-07T23:58:18.048Z', '2026-12-07T23:58:18.048Z'),
  ('01M99F39HE2MX0HKNJ0HJDRZ2S', '01M99F39HDDMKP3K1M7DKBMG91', 'scheduled', 'SCH-2: Agent schedule

Who is affected: Developers

Customer impact: Delayed sync', '2026-12-07T23:58:18.157Z', '01J00000000000000000000091', '2026-12-07T23:58:18.157Z', '2026-12-07T23:58:18.157Z'),
  ('01M99F39MH7EBRAMFM1Q7TBRQP', '01M99F39MHFBM07AB557JNMFTV', 'scheduled', 'SCH-3: Owner rescheduled

Who is affected: Developers

Customer impact: Delayed sync', '2026-12-07T23:58:18.257Z', '01J00000000000000000000091', '2026-12-07T23:58:18.257Z', '2026-12-07T23:58:18.257Z'),
  ('01M99F39QCKS3VQZ21CH93JG57', '01M99F39MHFBM07AB557JNMFTV', 'rescheduled', 'SCH-3: Owner rescheduled

Who is affected: Developers

Customer impact: Delayed sync', '2026-12-07T23:58:18.348Z', '01J00000000000000000000091', '2026-12-07T23:58:18.348Z', '2026-12-07T23:58:18.348Z');

INSERT INTO maintenance_sms_disabled (maintenance_id) VALUES
  ('01M99F39HDDMKP3K1M7DKBMG91'),
  ('01M99F39MHFBM07AB557JNMFTV');

INSERT INTO audit_entries (id, entity_type, entity_id, action, operator_id, reason, payload_json, created_at, updated_at) VALUES
  ('01M99F39E1Q773Y9THMZQMYZPZ-audit', 'maintenance', '01M99F39E0ZTJNX59K2HSJNXPJ', 'notice-published', '01J00000000000000000000091', NULL, '{"kind":"scheduled"}', '2026-12-07T23:58:18.048Z', '2026-12-07T23:58:18.048Z'),
  ('01M99F39HE2MX0HKNJ0HJDRZ2S-audit', 'maintenance', '01M99F39HDDMKP3K1M7DKBMG91', 'notice-published', '01J00000000000000000000091', NULL, '{"kind":"scheduled"}', '2026-12-07T23:58:18.157Z', '2026-12-07T23:58:18.157Z'),
  ('01M99F39QEYZ855C67KBS45MHS', 'maintenance', '01M99F39MHFBM07AB557JNMFTV', 'notice-published', '01J00000000000000000000091', NULL, '{}', '2026-12-07T23:58:18.348Z', '2026-12-07T23:58:18.348Z'),
  ('01M99F39MH7EBRAMFM1Q7TBRQP-audit', 'maintenance', '01M99F39MHFBM07AB557JNMFTV', 'notice-published', '01J00000000000000000000091', NULL, '{"kind":"scheduled"}', '2026-12-07T23:58:18.257Z', '2026-12-07T23:58:18.257Z');
