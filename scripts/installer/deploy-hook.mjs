import * as rerDeploy from '@runeditrun/rer/deploy';

// rer's isolated deploy builds the checkout in a networkless guest that serves its own
// @runeditrun/rer/deploy: there ownerDeploy only prepares the product, and the operator's
// controller uploads that one build as the app Worker and the page Worker (deploy.json
// publicWorker), migrates D1 and claims the owner. Only that module hands the prepared
// product back to its build driver (preparedProduct); rer's published deploy has no such export.
export const isolatedBuild = typeof rerDeploy.preparedProduct === 'function';

// Trusted and own-account deploys keep Lamp's own pipeline: two Workers, custom domains,
// page settings and first-run staging with the owner's Cloudflare access (deploy.mjs).
export function lampDeployHook({ deploy, trusted }) {
  return isolatedBuild ? deploy : trusted;
}
