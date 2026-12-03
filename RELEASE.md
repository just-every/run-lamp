# Lamp 1.11.68

- **Alerts held while mail was off arrive as one summary.** When a mail sender is connected, operator alerts Lamp held for more than a day are no longer sent one by one: each current operator gets one email saying how many were held, between which times, with a link to Overview. Alerts held for less than a day send as usual. Operators removed since the alerts were raised get none of them, and an alert whose failure an operator dismissed on Overview is not sent. Held alerts are marked complete, not deleted. Lamp settles them within a minute of the sender being connected, even when nothing else is due.

### Upgrading from 1.11.67

Back up your data and source changes and exercise a restored copy before adopting. Update to `v1.11.68` and run `rer install`. Use the same environment and input file for an existing deployment. This release adds no migrations. To roll back, redeploy `v1.11.67`.
