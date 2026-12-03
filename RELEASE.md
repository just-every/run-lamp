# Lamp 1.11.70

- **1.11.67** holds operator alert email while the sender is off and shows the held count in Follow-ups.
- **1.11.68** sends one digest per active operator for alerts held more than 24 hours once a sender is connected.
- **1.11.69** moves Atlassian Statuspage data and subscriber consent into Lamp through an authorized rer agent. Pending and inactive subscribers stay held, and catch-up preserves withdrawals.
- **1.11.70** verifies the configured sender in hosted smoke with one message to the installation owner.

### Upgrading from 1.11.66

Back up your data and source changes and exercise a restored copy. Update to `v1.11.70` and run `rer install`. Apply the bundled Statuspage migrations `migrations/ext/0001_statuspage_page_settings.sql`, `migrations/ext/0002_statuspage_component_records.sql`, `migrations/ext/0003_statuspage_page_wide_incidents.sql`, `migrations/ext/0004_statuspage_update_presentation.sql`, and `migrations/ext/0005_statuspage_public_identifiers.sql` before starting the Worker. To roll back, redeploy `v1.11.66`.
