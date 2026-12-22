import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { ApiError, appApi, useAppData } from '../../../app/client/ui/api';
import { Button } from '../../../app/client/ui/button';
import { leaveWhenSaved, useLeaveGuard } from '../../../app/client/ui/leave-guard';

type Settings = { settings: { multiple: number; minimum: number } };
type Edit = { multiple: string; minimum: string };
export type TrafficSavePhase = 'saved' | 'waiting' | 'saving' | 'error';
const outOfRange = { multiple: 'Choose a multiple from 1.1 to 100.', minimum: 'Choose a whole number of requests from 1 to 100000.' };
const accepts = {
  multiple: (value: string) => value !== '' && Number(value) >= 1.1 && Number(value) <= 100,
  minimum: (value: string) => value !== '' && Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 100_000,
};
const problem = (edit: Edit) => !accepts.multiple(edit.multiple) ? outOfRange.multiple : !accepts.minimum(edit.minimum) ? outOfRange.minimum : null;
const body = (edit: Edit) => JSON.stringify({ multiple: Number(edit.multiple), minimum: Number(edit.minimum) });
// A refusal from the server already reads plainly; a lost connection or a server fault does not.
const reason = (cause: unknown) => cause instanceof ApiError ? cause.status >= 500 ? 'The server had a problem saving it.' : cause.message : 'The server could not be reached.';

/** Both numbers save together and on their own, so their state joins the tab's one save note through `onPhase`. */
export function TrafficAlertSettings({ onPhase }: { onPhase: (phase: TrafficSavePhase) => void }) {
  const data = useAppData<Settings>('/api/app/traffic-alerts');
  const saved: Edit | null = data.data ? { multiple: String(data.data.settings.multiple), minimum: String(data.data.settings.minimum) } : null;
  const [value, setValue] = useState<Edit | null>(null);
  const [phase, setPhase] = useState<TrafficSavePhase>('saved');
  const [error, setError] = useState<string | null>(null);
  const queue = useRef({ value: { multiple: '', minimum: '' } as Edit, revision: 0, completed: 0, stopped: -1, leaving: 0, released: false, answered: new Set<() => void>(), sending: false, sentOnUnload: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined });
  const report = useRef(onPhase);
  report.current = onPhase;
  useEffect(() => report.current(phase), [phase]);
  async function flush(unloading = false) {
    const q = queue.current;
    clearTimeout(q.timer);
    if (q.sending || q.completed === q.revision) return;
    q.sending = true;
    try {
      while (q.completed !== q.revision && q.stopped !== q.revision) {
        const revision = q.revision;
        try {
          const refused = problem(q.value);
          if (refused) throw new Error(refused);
          setPhase('saving'); setError(null);
          // Only a write sent as the page unloads needs keepalive; ordinary writes and Retry are plain requests.
          await appApi<Settings>('/api/app/traffic-alerts', { method: 'PUT', body: body(q.value), keepalive: unloading });
          q.completed = revision;
          if (q.revision === revision) { setPhase('saved'); data.refresh(); }
        } catch (cause) {
          q.stopped = revision;
          if (q.revision === revision) { setPhase('error'); setError(`Traffic alerts could not be saved: ${problem(q.value) ?? reason(cause)} Your change is kept here.`); }
        }
        for (const answer of [...q.answered]) answer();
      }
    } finally { q.sending = false; }
  }
  /** Reloading or closing the tab sends the newest valid edit now, past any write still waiting for its answer. */
  function flushOnUnload() {
    const q = queue.current;
    if (q.completed === q.revision || q.stopped === q.revision || q.sentOnUnload === q.revision || problem(q.value)) return;
    q.sentOnUnload = q.revision;
    if (!q.sending) { void flush(true); return; }
    void appApi('/api/app/traffic-alerts', { method: 'PUT', body: body(q.value), keepalive: true }).catch(() => undefined);
  }
  useEffect(() => {
    window.addEventListener('beforeunload', flushOnUnload);
    window.addEventListener('pagehide', flushOnUnload);
    return () => {
      window.removeEventListener('beforeunload', flushOnUnload);
      window.removeEventListener('pagehide', flushOnUnload);
      clearTimeout(queue.current.timer); void flush();
    };
  }, []);
  useLeaveGuard(() => leaveWhenSaved(queue.current, () => void flush(), 'Traffic alert changes have not saved. Leave them behind?'), () => queue.current.completed !== queue.current.revision && !queue.current.released);
  function edit(change: Partial<Edit>) {
    if (!saved) return;
    const next = { ...saved, ...value, ...change };
    const q = queue.current;
    q.value = next; q.revision++; q.released = false;
    setValue(next); setPhase('waiting'); setError(null);
    clearTimeout(q.timer); q.timer = setTimeout(() => void flush(), 500);
  }
  const field = (name: keyof Edit) => ({
    type: 'number', value: (value ?? saved!)[name], 'aria-invalid': (phase === 'error' && value !== null && !accepts[name](value[name])) || undefined,
    'aria-describedby': error ? 'traffic-alert-error' : undefined, onChange: (event: ChangeEvent<HTMLInputElement>) => edit({ [name]: event.target.value }), onBlur: () => void flush(),
  });
  return <section className="data-card" aria-labelledby="traffic-alert-title">
    <p className="card-kicker" id="traffic-alert-title">Traffic alerts</p>
    {saved ? <>
      <p>Lamp emails operators when both are true of one minute on a public page.</p>
      <label className="form-label">Traffic spike multiple<input aria-label="Traffic spike multiple" min="1.1" max="100" step="0.1" {...field('multiple')} /><small>The minute has more than this many times the usual requests for that hour.</small></label>
      <label className="form-label">Fewest requests in a minute<input aria-label="Fewest requests in a minute" min="1" max="100000" step="1" {...field('minimum')} /><small>The minute has at least this many requests, so a few visits to a quiet page are not a spike.</small></label>
      {error && <p className="save-message" id="traffic-alert-error" role="alert">{error} <Button type="button" variant="secondary" className="table-action" onClick={() => { queue.current.stopped = -1; void flush(); }}>Retry</Button></p>}
    </> : <p role="status">{data.error ?? 'Loading traffic alerts…'}</p>}
  </section>;
}
