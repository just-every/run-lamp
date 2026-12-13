import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The secrets behind links and sessions already out in the world: operator
// sessions, subscriber Manage/Unsubscribe and RFC 8058 one-click links, webhook
// signatures, and identity-provider sign-ins in progress. A deploy may carry a
// different value than the Worker holds (rer generates absent ones, and a file can
// change), so a Worker that already holds one keeps it: the value reaches only a
// Worker without it (a first deploy, or a restore into a new installation).
// LAMP_REPLACE_SECRETS=NAME[,NAME], or `rer deploy --rotate-secret NAME`, replaces
// one on purpose.
export const signingSecrets = ['SESSION_SECRET', 'SUBSCRIBER_TOKEN_SECRET', 'WEBHOOK_SIGNING_SECRET', 'OIDC_TRANSACTION_SECRET'];

// The generated key Base seals the dependency signing keys with at rest. Any other
// value locks every sealed key away (503 installation_key_unavailable), sign-in
// included once an Auth provider is linked, so a Worker that holds one always keeps
// it and the value reaches only a Worker without one. No replace list takes it:
// `rer deploy --rotate-secret INSTALLATION_KEY` runs rer's own rotation, which binds
// INSTALLATION_KEY_PREVIOUS, re-seals and verifies every dependency key, then retires
// that binding. This upload never carries INSTALLATION_KEY_PREVIOUS, so Wrangler keeps
// whatever the Worker holds.
export const installationKeySecret = 'INSTALLATION_KEY';

export function replacedSecrets(env = process.env) {
  // rer deploy --rotate-secret NAME reaches this script as RER_ROTATE_SECRETS.
  const sources = [['LAMP_REPLACE_SECRETS', 'LAMP_REPLACE_SECRETS'], ['RER_ROTATE_SECRETS', 'rer deploy --rotate-secret']];
  return sources.flatMap(([variable, source]) => {
    const names = (env[variable] ?? '').split(',').map(name => name.trim()).filter(Boolean);
    const unknown = names.filter(name => !signingSecrets.includes(name));
    if (unknown.length) throw new Error(`${source} names ${unknown.join(', ')}; it takes only ${signingSecrets.join(', ')}.`);
    return names;
  });
}

/** A kept OIDC_TRANSACTION_SECRET the owner's file also supplies: the file's value goes unused. */
export function ignoredOidcSecretNotice(config, kept) {
  if (!config.oidcTransactionSecret || !kept.includes('OIDC_TRANSACTION_SECRET')) return null;
  return 'Kept the OIDC_TRANSACTION_SECRET this Worker already holds; the value in your input file was not uploaded. A page first deployed by Lamp 1.6.0 or earlier holds it empty: if you have just added it to your file for single sign-on, deploy once with --rotate-secret OIDC_TRANSACTION_SECRET.';
}

/** The signing secrets and installation key this upload leaves as they are on a Worker that holds them. */
export function keptSecrets(held, replace = []) {
  return [...signingSecrets.filter(name => held.includes(name) && !replace.includes(name)),
    ...(held.includes(installationKeySecret) ? [installationKeySecret] : [])];
}

function deploymentSecrets(config) {
  return {
    // Wrangler preserves omitted secrets. Empty known optional bindings
    // explicitly disable removed integrations without touching owner secrets.
    RER_MAIL_RELAY_SECRET: config.relaySecret ?? "",
    MAIL_PROVIDER_API_KEY: config.mailProviderApiKey ?? "",
    MAIL_API_KEY: config.mailApiKey ?? "",
    SESSION_SECRET: config.sessionSecret,
    [installationKeySecret]: config.installationKey,
    SETUP_TOKEN: config.setupToken,
    AUTH_PROVIDERS:config.authProviders??"",
    // Absent, it is left out rather than blanked: Wrangler keeps what the Worker holds.
    ...(config.oidcTransactionSecret ? { OIDC_TRANSACTION_SECRET: config.oidcTransactionSecret } : {}),
    SUBSCRIBER_TOKEN_SECRET: config.subscriberTokenSecret,
    ...(config.turnstileSiteKey && config.turnstileSecretKey ? {
      TURNSTILE_SITE_KEY: config.turnstileSiteKey,
      TURNSTILE_SECRET_KEY: config.turnstileSecretKey,
    } : {}),
    WEBHOOK_SIGNING_SECRET: config.webhookSigningSecret,
    RESEND_WEBHOOK_SECRET: config.resendWebhookSecret ?? "",
    MAIL_SECONDARY_API_KEY: config.mailSecondaryApiKey ?? "",
    MAILGUN_WEBHOOK_SIGNING_KEY: config.mailgunWebhookSigningKey ?? "",
    POSTMARK_WEBHOOK_SECRET: config.postmarkWebhookSecret ?? "",
    POSTMARK_ACCOUNT_API_KEY: config.postmarkAccountApiKey ?? "",
    AI_PROVIDER_API_KEY: config.aiProviderApiKey ?? "",
    TWILIO_ACCOUNT_SID: config.twilioAccountSid ?? "",
    TWILIO_AUTH_TOKEN: config.twilioAuthToken ?? "",
    TWILIO_FROM_NUMBER: config.twilioFromNumber ?? "",
    TWILIO_MESSAGING_SERVICE: config.twilioMessagingService ?? "",
  };
}

// A supplied optional value absent from a Worker could otherwise cause rer
// to add it after the hook, invalidating that Worker's upload receipt.
export function checkInheritedInputs(config, prior, replace) {
  const values = deploymentSecrets(config);
  if (replace.some(name => !values[name])) throw new Error('Missing replacement secret.');
  const added = Object.keys(values).filter(name => name !== 'SETUP_TOKEN' && values[name]
    && !replace.includes(name) && !prior.required.includes(name));
  if (added.length) throw new Error(`Worker ${prior.worker} cannot inherit ${added.join(', ')}. A workers.dev code update cannot add integration secrets. Keep the existing deployment and records.`);
  const notice = ignoredOidcSecretNotice(config, keptSecrets(prior.required, replace));
  if (notice) console.log(notice);
}

export async function withDeploymentSecrets(config, kept, action, only) {
  const values = deploymentSecrets(config);
  for (const name of kept) delete values[name];
  if (only) {
    if (only.some(name => !values[name])) throw new Error('Missing replacement secret.');
    for (const name of Object.keys(values)) if (!only.includes(name)) delete values[name];
  }
  const directory = await mkdtemp(join(tmpdir(), 'lamp-deploy-secrets-'));
  const file = join(directory, 'secrets.json');
  try {
    await writeFile(file, JSON.stringify(values), { mode: 0o600 });
    return await action(file);
  } finally { await rm(directory, { recursive: true, force: true }); }
}
