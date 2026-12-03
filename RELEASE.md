# Lamp 1.11.66

- Native deploy reuses the brand accent colour saved by `rer setup` in the checkout when `LAMP_ACCENT_COLOR` is omitted, and defaults to `#2563eb` when neither command specifies one.
- Overview checks the public page through its Worker on workers.dev hosting. When Lamp cannot complete a check, it says the page could not be verified. A page that returns an error still shows as not answering.

### Upgrading from 1.11.65

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.66` and run `rer install`. Use the same environment and input file for an existing deployment. This release adds no migrations. To roll back, redeploy `v1.11.65`.
