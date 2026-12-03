# Lamp 1.11.68

- An agent can publish the company's first status page from setup answers. The company's offers become components before the owner opens Lamp. The owner goes straight to Overview unless the company requested browser review.
- **Operator alert email waits quietly while no mail sender is connected.** Lamp no longer queues an operator alert email it cannot send; before, every alert added a failing Operator alert dispatch to Overview's Follow-ups. Alerts already held that way now show there as one line, “Mail is off: N operator alerts held since …”, and are sent once a mail sender is connected. Slack and Teams operator alerts are unchanged.

### Upgrading from 1.11.66

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.68` and run `rer install`. Use the same environment and input file for an existing deployment. This release adds no migrations. To roll back, redeploy `v1.11.66`.
