import { usePageTimezone } from "../../../app/client/ui/timezone";
import { useId, useState, type FormEvent } from "react";
import { appApi, useAppData } from "../../../app/client/ui/api";
import { Button } from "../../../app/client/ui/button";
import { FormError, useOperatorTime } from "../../../app/client/ui/states";
import type { FollowUp, OperatorMailResult } from "../follow-ups/types";

const endpoint = "/api/app/overview/follow-ups";

export function FollowUps() {
  const { data, error, loading, refresh } = useAppData<{ followUps: FollowUp[] }>(endpoint);
  return <section className="data-card" aria-label="Follow-ups">
    <div className="card-heading"><h2>Follow-ups</h2><Button type="button" variant="secondary" disabled={loading} onClick={refresh}>Refresh follow-ups</Button></div>
    {data && data.followUps.length > 0 ? <p>Failed follow-ups stay here until completed or dismissed with a reason.</p> : null}
    {error ? <FormError>{error}</FormError> : null}
    {loading && !data ? <p role="status">Loading follow-ups…</p> : null}
    {data ? data.followUps.length ? <div className="record-list">{data.followUps.map(item => item.kind === "mail-off" ? <MailOffRow key={item.id} item={item} /> : <FollowUpRow key={item.id} item={item} onChanged={refresh} />)}</div> : <p>No outstanding follow-ups.</p> : null}
  </section>;
}

/** Alerts held while no mail sender is bound: one plain line, not a row each. */
function MailOffRow({ item }: { item: FollowUp }) {
  const formatTime = useOperatorTime();
  return <article className="incident-operator-action" data-follow-up={item.id}>
    <p><a className="text-link" href={item.link}>Mail is off</a>: {item.title} held since <time dateTime={item.dueAt}>{formatTime(item.dueAt)}</time>. {item.stopCondition}</p>
  </article>;
}

function FollowUpRow({ item, onChanged }: { item: FollowUp; onChanged: () => void }) {
  const formatTime = useOperatorTime();
  const timezone = usePageTimezone();
  const dueTime = new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(item.dueAt));
  const reasonId = useId();
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function dismiss(event: FormEvent) {
    event.preventDefault(); setPending(true); setError(null);
    try {
      await appApi(`${endpoint}/dismiss`, { method: "POST", body: JSON.stringify({ id: item.id, occurrence: item.occurrence, reason }) });
      setReason(""); onChanged();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "The follow-up could not be dismissed."); }
    finally { setPending(false); }
  }
  async function retry() {
    setPending(true); setError(null);
    try { await appApi(`${endpoint}/retry`, { method: "POST", body: JSON.stringify({ id: item.id, occurrence: item.occurrence }) }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "The notification could not be queued."); }
    finally { setPending(false); onChanged(); }
  }
  return <article className="incident-operator-action" data-follow-up={item.id}>
    <a className="text-link" href={item.link}>{item.title}</a>
    <p>Owner: {item.owner?.displayName ?? "Unowned"} · Due <time dateTime={item.dueAt}>{formatTime(item.dueAt)}</time></p>
    <p>{item.stopCondition}</p>
    {item.failure ? <>
      <p className="overdue-note">{item.kind === "maintenance-start" ? <>Didn’t start at {dueTime}. Open maintenance to start or cancel it.</> : item.kind === "maintenance-end" ? <>Didn’t finish at {dueTime}. Complete it now in maintenance.</> : <><strong>Failed:</strong> {item.failure.message}</>}</p>
      {item.operatorMail && <OperatorMail results={item.operatorMail} />}
      {/* Only subscriber dispatches have a manual retry command. */}
      {item.kind === "notification-dispatch" && item.link.startsWith("/app/subscribers") ? <Button type="button" variant="secondary" disabled={pending} onClick={() => void retry()}>Retry notification dispatch</Button> : null}
      <details><summary>Dismiss failed follow-up</summary><form className="incident-note-form" onSubmit={dismiss}>
        <label className="form-label" htmlFor={reasonId}>Reason for dismissal</label>
        <textarea id={reasonId} value={reason} onChange={event => setReason(event.target.value)} required maxLength={1000} disabled={pending} />
        <Button type="submit" variant="secondary" disabled={pending || !reason.trim()}>Dismiss follow-up</Button>
      </form></details>
    </> : null}
    {error ? <FormError>{error}</FormError> : null}
  </article>;
}

const mailStatus: Record<OperatorMailResult["status"], string> = {
  accepted: "Provider accepted",
  uncertain: "Acceptance unconfirmed. Check manually",
  unknown: "No individual result. Check manually",
  rejected: "Provider refused. Check manually",
  failed: "Attempt failed. Check manually",
  suppressed: "Sending suppressed",
  pending: "Pending",
  retry: "Marked for retry",
  stopped: "Retries stopped. Check manually",
};

function OperatorMail({ results }: { results: OperatorMailResult[] }) {
  if (!results.length) return <p>Recipient details unavailable. Check the provider’s mail log.</p>;
  return <div>
    <p>Provider acceptance does not confirm delivery to an inbox.</p>
    {results.some(result => result.status === "unknown") &&
      <p>Without an individual result, Lamp can’t tell a refusal from a lost response.</p>}
    <ul aria-label="Latest operator mail results">{results.map(({ displayName, status }, index) =>
      <li key={index}><strong>{displayName ?? `Unnamed recipient ${index + 1}`}</strong> — {mailStatus[status]}</li>
    )}</ul>
  </div>;
}
