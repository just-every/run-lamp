import { useState } from "react";
import { appApi } from "../../../app/client/ui/api";
import { Button } from "../../../app/client/ui/button";
import { FormError } from "../../../app/client/ui/states";

/** Work that is over in fact and still open in Lamp: finishing it the ordinary way would announce it late. */
export function SilentClose({ item, refresh }: { item: { id: string; title: string; state: string; endsAt: string }; refresh: () => void }) {
  const [reviewing, setReviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if ((item.state !== "Scheduled" && item.state !== "In progress") || Date.parse(item.endsAt) > Date.now()) return null;
  const close = async () => {
    setSaving(true); setError(null);
    try { await appApi(`/api/app/maintenance/${item.id}/close-silently`, { method: "POST" }); refresh(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The maintenance could not be closed. Try again."); }
    finally { setSaving(false); }
  };
  return <div className="maintenance-cancellation">
    {reviewing ? <section className="maintenance-cancellation-form" aria-label="Close without telling anybody">
      <h4>Close “{item.title}”?</h4>
      <p>Its end has passed. The public page shows the work as completed{item.state === "Scheduled" ? ", with its completion time unconfirmed" : ""}. No subscriber, channel or feed gets a notice, now or later. This cannot be undone.</p>
      {error ? <FormError>{error}</FormError> : null}
      <div className="form-actions"><Button type="button" variant="secondary" disabled={saving} onClick={() => { setReviewing(false); setError(null); }}>Keep it open</Button><Button type="button" disabled={saving} onClick={close}>{saving ? "Closing…" : "Close and tell nobody"}</Button></div>
    </section> : <Button type="button" variant="secondary" onClick={() => setReviewing(true)}>Close without telling anybody</Button>}
  </div>;
}
