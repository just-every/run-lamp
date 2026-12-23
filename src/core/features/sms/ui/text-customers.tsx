import { useState } from "react";
import { appApi } from "../../../app/client/ui/api";
import { Button } from "../../../app/client/ui/button";
import { FormError } from "../../../app/client/ui/states";

/** An agent sent this notice, and only a person can send texts. This is where they do. */
export function TextCustomers({ count, notTold, path, body = {}, sent }: { count: number; notTold: string; path: string; body?: Record<string, unknown>; sent: () => void }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setSending(true); setError(null);
    try { await appApi(path, { method: "POST", body: JSON.stringify(body) }); sent(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The text messages could not be sent."); }
    finally { setSending(false); }
  };
  return <div className="text-customers">
    <p>{count === 1 ? `1 text message customer ${notTold.replace(/^have /, "has ")}` : `${count.toLocaleString()} text message customers ${notTold}`}. A connected agent sent the notice, and only a person can send texts.</p>
    {error ? <FormError>{error}</FormError> : null}
    <Button type="button" variant="secondary" disabled={sending} onClick={send}>{sending ? "Sending…" : `Text ${count === 1 ? "this customer" : "these customers"}`}</Button>
  </div>;
}
