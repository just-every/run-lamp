import { createPublicKey } from 'node:crypto';
import { configureClaim } from '@runeditrun/rer/internal/modules/owner-claim/verify.mjs';

// Use the runtime's claim schema before a deploy can build or contact a provider.
// Diagnostics name the setting, never the supplied JSON or signing material.
export function validateOwnerClaim(env, appOrigin, expectedEmail) {
  const names = ['RER_OWNER_CLAIM_ISSUER','RER_OWNER_CLAIM_INSTALLATION_ID','RER_OWNER_CLAIM_APP_ORIGIN','RER_OWNER_CLAIM_PUBLIC_KEYS'];
  if (!names.some(name => env[name] !== undefined)) return;
  if (env.RER_OWNER_CLAIM_APP_ORIGIN !== undefined && env.RER_OWNER_CLAIM_APP_ORIGIN.trim() !== appOrigin) throw new Error('RER_OWNER_CLAIM_APP_ORIGIN must match the generated app origin.');
  try {
    const config = configureClaim({
      issuer: env.RER_OWNER_CLAIM_ISSUER?.trim(),
      installationId: env.RER_OWNER_CLAIM_INSTALLATION_ID?.trim(),
      appOrigin, expectedEmail,
      publicKeys: JSON.parse(env.RER_OWNER_CLAIM_PUBLIC_KEYS),
    });
    for (const key of Object.values(config.publicKeys)) {
      createPublicKey({ key, format: 'jwk' });
    }
    return config;
  } catch {
    throw new Error('RER_OWNER_CLAIM_PUBLIC_KEYS must be a nonempty JSON object of public ES256 P-256 JWKs, with a valid RER_OWNER_CLAIM_ISSUER and RER_OWNER_CLAIM_INSTALLATION_ID.');
  }
}

export function ownerPairingVars({ ownerClaim, businessTrust, importDoor }) {
  return {
    ...(ownerClaim && {
      RER_OWNER_CLAIM_ISSUER: ownerClaim.issuer,
      RER_OWNER_CLAIM_INSTALLATION_ID: ownerClaim.installationId,
      RER_OWNER_CLAIM_APP_ORIGIN: ownerClaim.appOrigin,
      RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify(ownerClaim.publicKeys),
    }),
    ...(businessTrust && { RER_BUSINESS_TRUST: businessTrust }),
    ...(importDoor && { RER_IMPORT_DOOR: importDoor }),
  };
}

/** What a deploy says when a linked Worker keeps RER_IMPORT_DOOR=off, which nobody may have chosen: an earlier deploy could write it. */
export function importDoorNotice(held, config) {
  if (held !== 'off' || !config.ownerClaim) return null;
  return `RER_IMPORT_DOOR=off stays set where Lamp is deployed, so Lamp takes no imports from your linked Business or its agent. `
    + `An earlier deploy may have written it. Whoever deploys Lamp opens imports: set RER_IMPORT_DOOR=on in the hosting input file and run rer deploy --environment ${config.environment} with it, without --version-only. That leaves the installed addresses as they are. `
    + `If imports then read as turned off by the owner, the owner turns them on at https://${config.appHost}/agents under "Records coming in".`;
}
