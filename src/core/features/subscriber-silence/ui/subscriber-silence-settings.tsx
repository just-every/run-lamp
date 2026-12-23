import { useState } from "react";
import { appApi, useAppData } from "../../../app/client/ui/api";
import { FormError, useOperatorTime } from "../../../app/client/ui/states";
import type { SubscriberSilence } from "../repository";
import type { SubscriberSilenceChange } from "../service";

const messages = (count: number) => count === 1 ? "1 message" : `${count} messages`;

export function SubscriberSilenceSettings() {
  const formatOperatorTime = useOperatorTime();
  const resource = useAppData<SubscriberSilence>("/api/app/subscriber-silence");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState<SubscriberSilenceChange | null>(null);
  const current = changed ?? resource.data;
  async function change(silent: boolean) {
    if (!silent && !window.confirm(`Send to subscribers again? ${current?.waiting ? `${messages(current.waiting)} waiting now will never go.` : "Nothing is waiting."} Lamp sends from the next notice on.`)) return;
    setSaving(true); setError(null); setChanged(null);
    try {
      setChanged(await appApi<SubscriberSilenceChange>("/api/app/subscriber-silence", { method: "PATCH", body: JSON.stringify({ silent }) }));
      resource.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The setting could not be saved.");
    } finally { setSaving(false); }
  }
  return <section className="data-card" id="subscriber-silence" aria-labelledby="subscriber-silence-title">
    <h2 id="subscriber-silence-title">Send nothing to subscribers</h2>
    {current ? <>
      <label className="checkbox-label"><input type="checkbox" checked={current.silent} disabled={saving} onChange={event => void change(event.target.checked)} />Send nothing to subscribers</label>
      <p>Use this when another status page is the one your customers follow. While it is on, no email, webhook, text, Slack, Teams or social message leaves for a subscriber, whoever posts here, and nobody can subscribe. The public page says so. Your own alerts go on.</p>
      {current.silent ? <p role="status">On{current.since ? ` since ${formatOperatorTime(current.since)}` : ""}. {current.waiting ? `${messages(current.waiting)} waiting. Turning this off does not send ${current.waiting === 1 ? "it" : "them"}.` : "Nothing is waiting."}</p> : null}
      {saving ? <p role="status">Saving…</p> : null}
      {changed && !changed.silent ? <p role="status">Lamp sends to subscribers again, from the next notice on. {changed.neverSent ? `${messages(changed.neverSent)} will never go.` : "Nothing was waiting."}</p> : null}
    </> : <p>Loading this setting…</p>}
    {error || resource.error ? <FormError>{error || resource.error}</FormError> : null}
  </section>;
}
