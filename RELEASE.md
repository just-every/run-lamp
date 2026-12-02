# Lamp 1.11.65

- The app host’s `/health` reports the deployment identity of the Worker serving the request as soon as the new version starts serving.
- Updated the bundled rer CLI to 0.2.178, which gives custom domains three minutes to become ready.

### Upgrading from 1.11.64

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.65` and run `rer install`. Use the same environment and input file for an existing deployment. This release adds no migrations. To roll back, redeploy `v1.11.64`.
