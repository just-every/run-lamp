# Lamp 1.11.73

Lamp verifies its managed relay after the installation owner signs in with a verified identity or an emailed sign-in link. Terminal-issued owner links grant access without verifying the mailbox.

### Upgrading from 1.11.72

Back up the installation and apply `migrations/core/0094_owner_mailboxes.sql` and `migrations/core/0095_terminal_link_mailbox.sql` in order before starting Lamp v1.11.73 with rer 0.2.189. To roll back, redeploy v1.11.72 using the existing database and settings.
