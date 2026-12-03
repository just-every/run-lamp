import { awaitFirstRunPublication } from './first-run-publication.mjs';

// rer observes this native exchange in the hook process to link dependencies
// and retire the claim session. Standalone deploy uses the same outcome.
async function bootstrap(origin, config, signal) {
  const response = await fetch(new URL('/auth/bootstrap', origin), {
    method: 'POST', redirect: 'manual', signal,
    headers: { Origin: origin, 'Content-Type': 'application/json', 'X-Lamp-Resume-First-Run': '1' },
    body: JSON.stringify({ token: config.setupToken, displayName: config.setupOperatorDisplayName }),
  });
  if (response.status === 409) {
    const body = await response.json().catch(() => null);
    if (body?.error !== 'already_initialized') {
      throw new Error('Owner bootstrap failed after deployment (HTTP 409).');
    }
  } else {
    await response.body?.cancel();
    if (response.status !== 303) throw new Error(`Owner bootstrap failed after deployment (HTTP ${response.status}).`);
  }
  return response.status === 303 ? 'claimed' : 'kept';
}

export async function claimDeploymentOwner(origin, config, firstRunReview, signal) {
  const owner = await bootstrap(origin, config, signal);
  if (!firstRunReview) await awaitFirstRunPublication(origin, signal, bounded => bootstrap(origin, config, bounded));
  return owner;
}
