import { setTimeout as sleep } from 'node:timers/promises';
import { firstRunLeaseMs } from '../../management/integration/first-run.ts';

export async function readFirstRunState(origin, signal) {
  const response = await fetch(new URL('/setup/state', origin), {
    signal, redirect: 'error', cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Could not check first-run publication (HTTP ${response.status}).`);
  const { state } = await response.json();
  if (state !== 'claimed' && state !== 'unclaimed') throw new Error('Lamp returned an unknown first-run state.');
  return state;
}

// A fresh claim publishes immediately. An interrupted claim may be resumed
// by the Worker's next minute tick before the installer can hand off the app.
export async function awaitFirstRunPublication(origin, signal, resume) {
  const timeout = AbortSignal.timeout(7 * 60_000);
  const bounded = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const retryAt = Date.now() + firstRunLeaseMs;
  try {
    while (await readFirstRunState(origin, bounded) !== 'claimed') {
      // Local launches and hosted previews can have no scheduler to recover a dead publisher.
      if (resume && Date.now() >= retryAt) {
        await resume(bounded);
        resume = undefined;
      }
      await sleep(2_000, undefined, { signal: bounded });
    }
  } catch (error) {
    if (timeout.aborted && !signal?.aborted) {
      throw new Error('First-run publication did not complete within seven minutes. Check the installation and retry setup.', { cause: error });
    }
    throw error;
  }
}
