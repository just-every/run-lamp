# Lamp 1.11.77

Lamp 1.11.77 starts on the first try behind a proxy or without internet access. Building the local Run site no longer asks GitHub for the latest release, so `npx -y @runeditrun/rer dev just-every/run-lamp` reaches the one-click owner entry in a sandbox that reaches the internet only through `HTTPS_PROXY`. The Run site deployment still names the published release on run-lamp.com/run.

### Upgrading from 1.11.76

No migrations; the app itself is unchanged. A local Run site build names a published release only when `LAMP_SITE_PUBLISHED_RELEASE_TAG` is set.
