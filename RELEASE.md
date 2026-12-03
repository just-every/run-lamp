# Lamp 1.11.72

Lamp can move a company's data and subscribers in from Atlassian Statuspage, verify its owner-mail sender, and publish the first status page from the company's setup answers without another owner step. This release uses rer 0.2.188 so agents can run larger catch-ups under standing approval.

### Upgrading from 1.11.66

Back up your data and source changes and exercise a restored copy. Update to `v1.11.72` and run `rer install`. Apply `migrations/ext/0001_statuspage_page_settings.sql`, `migrations/ext/0002_statuspage_component_records.sql`, `migrations/ext/0003_statuspage_page_wide_incidents.sql`, `migrations/ext/0004_statuspage_update_presentation.sql`, and `migrations/ext/0005_statuspage_public_identifiers.sql` before starting the Worker. To roll back, redeploy `v1.11.66`.
