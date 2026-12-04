# Lamp 1.11.74

Connect a Business agent to Lamp for private incident drafts, component and maintenance operations, and subscriber counts. A signed policy can require approval for actions that reach customers.

Owner deployments carry the saved Business pairing settings. Run Edit Run can verify the native owner and import-door status with a signed request. When a retry uses saved settings, Lamp checks the installed import setting and stops before upload if it cannot verify it. The owner can still explicitly change the setting.

### Upgrading from 1.11.73

Back up the installation. Run `rer install` and `rer deploy --dry-run` with the retained settings. This candidate uses a provisional rer 0.2.190 pin pending the published deploy-kit fix. Apply the additive migrations in order before starting Lamp v1.11.74: `0096_agent_door.sql`, `0097_business_settings.sql`, `0098_business_people.sql`, `0099_business_retired.sql`, `0100_maintenance_sms_policy.sql`, `0101_agent_erasure_checkpoint.sql`.

To roll back, pause agents and redeploy v1.11.73 with the existing database and settings. Leave the added schema in place. While on v1.11.73, postpone operator erasure and new archives until you roll forward. The older Worker cannot redact agent and Business records, and its archives can include private replay aliases.
