# Lamp 1.11.65

- The app host’s `/health` reports the deployment identity of the Worker serving the request as soon as the new version starts serving.
- Updated the bundled rer CLI to 0.2.180. Custom domains get three minutes to become ready. A backup restore now marks restored teammates who are waiting for a fresh invite as deactivated, so they no longer receive operator alert email.

### Upgrading from 1.11.64

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.65` and run `rer install`. Use the same environment and input file for an existing deployment. This release adds no migrations. To roll back, redeploy `v1.11.64`.
