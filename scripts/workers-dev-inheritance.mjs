import { sameDeployment } from '@runeditrun/rer/modules/deploy-kit/owner';
import { activeWorker } from '@runeditrun/rer/internal/modules/deploy-kit/worker.mjs';
import { historicalBindings, secretNames } from '@runeditrun/rer/internal/modules/deploy-kit/owner-secret-names.mjs';
import { uuid } from '@runeditrun/rer/internal/modules/deploy-kit/validation.mjs';
import { installationKeySecret, signingSecrets } from './deployment-secrets.mjs';

function uncertain(worker) {
  throw new Error(`Cannot verify secret inheritance for Worker ${worker}. Keep both Workers, deployment records and private backups. Inspect any pending change before continuing.`);
}

async function history(api, worker, ...expected) {
  const items = (await api.request(`/workers/scripts/${worker}/versions`))?.items;
  const ids = Array.isArray(items) && items.map(item => item?.id);
  if (!ids || !ids.every(uuid) || new Set(ids).size !== ids.length || expected.some((id, i) => ids[i] !== id)) uncertain(worker);
}

const names = rows => rows.filter(row => row.type === 'secret_text').map(row => row.name).sort();
const sameNames = (a, b) => a.length === b.length && a.every((name, index) => name === b[index]);

// A newer, undeployed version could supply different opaque bindings even when
// the recorded version still serves. Check both ends of each upload separately.
async function held(api, worker, live) {
  const bindings = live.version.resources.bindings;
  if (![bindings, live.settings.bindings].every(rows => historicalBindings(rows, { mail: true }))) uncertain(worker);
  const secrets = names(bindings);
  const listed = secretNames(await api.request(`/workers/scripts/${worker}/secrets`));
  if (!listed || !sameNames(secrets, listed.sort()) || !sameNames(secrets, names(live.settings.bindings))) uncertain(worker);
  return secrets;
}

export async function predecessor(ownership, page) {
  const { api } = ownership;
  const { worker, origin } = ownership.target(page);
  const state = await ownership.read(page);
  const live = await activeWorker(api, worker);
  if (state.pendingUpload || state.pendingSecret || state.versionUpdate || state.pendingPutBack) uncertain(worker);
  if (!live && !state.owned.worker && !state.receipt) return null;
  const receipt = state.receipt;
  if (!live || state.owned.worker?.status !== 'created' || receipt?.origin !== origin || !sameDeployment(live, receipt.provider)) uncertain(worker);
  const required = await held(api, worker, live);
  if (![installationKeySecret, ...signingSecrets.filter(name => name !== 'OIDC_TRANSACTION_SECRET')].every(name => required.includes(name))) uncertain(worker);
  await history(api, worker, live.versionId);
  // A retired token on its own does not prove that anyone claimed the app.
  if (!page && !state.ownerClaim && !required.includes('SETUP_TOKEN')) uncertain(worker);
  return { worker, provider: receipt.provider, required, claimed: Boolean(state.ownerClaim) };
}

// Called under nativeUpload's per-Worker lock. The old receipt is still intact.
// Only the acknowledged successor can complete this link, never a fingerprint.
export async function verifiedUpload({ api, worker, state, live, prior, action, receipt }) {
  if (!sameDeployment(live, prior?.provider) || !sameDeployment(live, state.pendingUpload.previous)) uncertain(worker);
  if (!prior) return action();
  if (worker !== prior.worker || !sameDeployment(live, state.receipt?.provider)
    || !sameNames(prior.required, await held(api, worker, live))) uncertain(worker);
  await history(api, worker, live.versionId);
  const result = await action();
  const to = result.deployment_id;
  if (!uuid(to) || to === live.versionId) uncertain(worker);
  await history(api, worker, to, live.versionId);
  if (result.inheritedFrom === live.versionId) {
    const version = await api.request(`/workers/scripts/${worker}/versions/${to}`);
    if (version?.id !== to || !historicalBindings(version.resources?.bindings, { mail: true })
      || !sameNames(prior.required, names(version.resources.bindings))) uncertain(worker);
    const { previous, settingsInheritance, ...before } = state.receipt;
    receipt.previous = before;
    receipt.settingsInheritance = { from: live.versionId, to };
  }
  return result;
}
