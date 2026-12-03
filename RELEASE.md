# Lamp 1.11.71

- Lamp uses rer 0.2.187 to publish the company's first status page from setup answers, so the owner can open Overview directly unless the company requests a browser review. For upgrades from 1.11.66, back up first, run `rer install`, and apply `migrations/ext/0001_statuspage_page_settings.sql`, `migrations/ext/0002_statuspage_component_records.sql`, `migrations/ext/0003_statuspage_page_wide_incidents.sql`, `migrations/ext/0004_statuspage_update_presentation.sql`, `migrations/ext/0005_statuspage_public_identifiers.sql` before starting the Worker.
