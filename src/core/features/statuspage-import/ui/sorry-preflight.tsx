import { useState } from "react";
import { appApi } from "../../../app/client/ui/api";
import { Button } from "../../../app/client/ui/button";
import type { SorryPreflight } from "../sorry/preflight.repository";
import { reasons } from "../sorry/preflight-reasons";

export function SorryPreflightPanel({ busy }: { busy: boolean }) {
  const [result, setResult] = useState<SorryPreflight>();
  const [checking, setChecking] = useState(false);

  async function check() {
    setChecking(true);
    setResult(undefined);
    try {
      setResult(await appApi<SorryPreflight>("/api/operator/import/preferences-preflight", { cache: "no-store" }));
    } catch {
      setResult({ status: "unknown", reason: "unavailable", parity: "unknown" });
    } finally {
      setChecking(false);
    }
  }

  return <fieldset>
    <legend>Already imported your public page?</legend>
    <p>Before collecting subscriber files, check whether Lamp can use the saved import for a subscriber-only move. This reads only your import and its public records.</p>
    <div><Button type="button" variant="secondary" disabled={busy || checking} onClick={check}>
      {checking ? "Checking…" : result ? "Check again" : "Check public import"}
    </Button></div>
    <div role="status">
      {result && (result.status === "ready_for_input" ? <>
        <strong>Ready for input</strong>
        <p>Groups · {result.groups} &nbsp; Components · {result.components}</p>
        <p>Management records are still unverified. Compare saved components and subscriber lists offline. Use the latest complete copy, even if the totals match.</p>
        <p>Reconcile earlier batches first. To keep your page unchanged, choose inactive staging or preview active additions. A new active preview replaces your pending one for this import. Approval leaves existing choices and opt-outs alone.</p>
        <p><a className="text-link" href="/docs/moving-in#subscriber-only-sorry-batches" target="_blank" rel="noreferrer">Open subscriber-only instructions</a></p>
        <p>The dry run below covers the whole import. Applying it can add old notices to your page.</p>
      </> : <>
        <strong>{result.status === "blocked" ? "Blocked" : "Unknown"}</strong>
        <p>{reasons[result.reason]} Wait before collecting subscriber files.</p>
      </>)}
    </div>
    {result && <p>This check cannot establish consent. It stages and sends nothing.</p>}
  </fieldset>;
}
