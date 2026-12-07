export function setupPlan(config, names) {
  return {
    environment: config.environment,
    pageHost: config.pageHost,
    appHost: config.appHost,
    pageName: config.pageName,
    pageAccentColor: config.pageAccentColor,
    resources: names,
    dnsValidation: config.mailProvider === "none" ? "mail deliberately off" : config.mailProvider === "rer" ? "managed by Run Edit Run" : "required during a real setup",
  };
}
