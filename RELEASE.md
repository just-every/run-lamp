# Lamp 1.11.69

- **Move in from Atlassian Statuspage with your rer agent.** Carry page settings, components and groups, incident and maintenance history, and uptime. Lamp reads the original subscriber CSV and preserves email, SMS and webhook consent and component choices. Pending and inactive people stay held. The move sends no notifications.
- Catch-up honors consent withdrawals for the original page when switching between the subscriber CSV and the Management API.

### Upgrading from 1.11.68

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.69` and run `rer install`. Apply the bundled Statuspage extension migrations before starting the Worker. To roll back, redeploy `v1.11.68`.
