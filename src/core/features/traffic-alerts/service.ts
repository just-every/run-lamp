import { MINUTE, type TrafficSignal, type TrafficStorage } from './storage';
import { TRAFFIC_SURFACES, trafficSurfaceNames } from './surfaces';
import type { RecoveryCheck } from '../brief/recovery-check';

// A quiet page's usual level is a fraction of one request, so a multiple of it alone is reached by one or two readers.
const above = (signal: TrafficSignal, multiple: number) => signal.baseline !== null && signal.count > signal.baseline * multiple;
const spikes = (signal: TrafficSignal, multiple: number, minimum: number) => signal.count >= minimum && above(signal, multiple);

/** States the two measured figures and nothing about their cause: a count of requests is not a count of people. */
function alertText(signal: TrafficSignal) {
  const usual = signal.baseline! < 0.01 ? 'less than 0.01' : signal.baseline!.toFixed(2);
  const minute = new Date(signal.minute * MINUTE).toISOString().slice(0, 16).replace('T', ' ');
  return `${trafficSurfaceNames[signal.surface]}: ${signal.count} ${signal.count === 1 ? 'request' : 'requests'} in the minute from ${minute} UTC. The usual level at this hour is ${usual} per minute, averaged over the last seven days. Lamp counts requests, not people, and does not know why they rose.`;
}

export function createTrafficAlerts(storage: TrafficStorage, unresolved: () => Promise<boolean>, alert: (input: { eventId: string; title: string; text: string }) => Promise<void>) {
  return {
    async run(at: number) {
      // Leave one minute for in-flight waitUntil increments before evaluating.
      const minute = Math.floor(at / MINUTE) - 2;
      const { multiple, minimum } = await storage.settings();
      async function evaluate(surface: (typeof TRAFFIC_SURFACES)[number]) {
        const stored = await storage.state(surface);
        const state = stored.value;
        let queued = false;
        const deliver = async (signal: NonNullable<typeof state>['pending']) => {
          if (!signal || await unresolved()) return;
          await alert({ eventId: `traffic:${surface}:${signal.minute}`, title: 'Public-page traffic spike', text: alertText(signal) });
          queued = true;
        };
        // Native outbox uniqueness makes acknowledgement retry safe.
        await deliver(state?.pending ?? null);
        if (state && state.minute >= minute) return queued;
        const signalFor = storage.signals(surface);
        let next = state ? state.minute + 1 : minute;
        let active = state?.active ?? false;
        let pending: NonNullable<typeof state>['pending'] = null;
        let evaluated = next;
        for (let count = 0; next <= minute && count < 32; next++, count++) {
          const signal = await signalFor(next, false);
          if (!state && !signal.count) return queued;
          const spike = spikes(signal, multiple, minimum);
          pending = spike && !active && !await unresolved() ? signal : null;
          // A spike that dips under the minimum is still the same one until it is back within the multiple.
          active = spike || (active && above(signal, multiple));
          evaluated = next;
          if (pending) break;
        }
        if (await storage.saveState(surface, { minute: evaluated, active, pending }, stored.etag)) await deliver(pending);
        return queued;
      }
      // The independent surfaces can share storage latency. Keep the number
      // of concurrent surface walks bounded even after a missed tick.
      let queued = false;
      for (let offset = 0; offset < TRAFFIC_SURFACES.length; offset += 3) {
        const results = await Promise.all(TRAFFIC_SURFACES.slice(offset, offset + 3).map(evaluate));
        queued ||= results.some(Boolean);
      }
      return queued;
    },
    async recovery(check: RecoveryCheck): Promise<RecoveryCheck> {
      const minute = Math.floor(Date.parse(check.checkedAt) / MINUTE) - 2;
      const { minimum } = await storage.settings();
      const signals = await Promise.all(TRAFFIC_SURFACES.map(surface => storage.signal(surface, minute)));
      const trafficLearning = signals.filter(signal => signal.baseline === null).map(signal => signal.surface);
      // A surface without a usual level is never evidence either way: it stays not tracked.
      if (trafficLearning.length === signals.length) return { ...check, trafficLearning };
      // The recovery door uses current counters, rather than a potentially old
      // alert state, and conservatively calls >1.5× baseline still elevated,
      // once the minute holds enough requests to count as a spike at all.
      // It reads one minute, so a row without a spike claims no recovery time.
      const items: RecoveryCheck['items'] = signals.flatMap(signal => signal.baseline === null ? [] : [{
        kind: 'traffic' as const, source: 'Public-page traffic', key: signal.surface,
        state: spikes(signal, 1.5, minimum) ? 'firing' as const : 'recovered' as const,
        evidenceAt: new Date(signal.minute * MINUTE).toISOString(), recoveredAt: null,
      }]);
      const learning = trafficLearning.length ? [`Traffic: still learning the usual level for ${trafficLearning.length} public ${trafficLearning.length === 1 ? 'page' : 'pages'}`] : [];
      return { ...check, passed: check.passed && items.every(item => item.state === 'recovered'), items: [...check.items, ...items], notTracked: [...check.notTracked.filter(value => value !== 'Public-page traffic baseline'), ...learning], trafficLearning };
    },
  };
}
