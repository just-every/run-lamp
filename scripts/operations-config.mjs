import { deploymentConfig } from "./ops-config.mjs";
import { withDryRunHosts } from "./workers-dev-hosts.mjs";

// A local input check: a workers-dev host left blank is derived at deploy, so it is checked in its placeholder form.
export function validateConfiguration(env) {
  const local = { ...env };
  withDryRunHosts(local, "production");
  return deploymentConfig(local);
}
