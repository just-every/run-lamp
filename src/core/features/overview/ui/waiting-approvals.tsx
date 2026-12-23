import { useAppData } from "../../../app/client/ui/api";
import { Button } from "../../../app/client/ui/button";
import { useOperatorTime } from "../../../app/client/ui/states";

type Approval = { id: string; state: string; summary: { target?: { name?: string } }; expires_at: string; prepared_by: { label: string } };

/** What an agent has prepared and may not do until a person agrees. The agent door already lists
 * only the requests this person may read, and a request nobody finds expires unanswered. */
export function WaitingApprovals() {
  const formatTime = useOperatorTime();
  const { data } = useAppData<{ approvals: Approval[] }>("/agents/api/approvals");
  const waiting = data?.approvals.filter(approval => approval.state === "pending") ?? [];
  if (!waiting.length) return null;
  return <section className="update-due-notice" aria-label="Waiting for approval">
    {waiting.map(({ id, summary, expires_at, prepared_by }) => <div key={id} className="update-due-row">
      <span><strong>Waiting for approval: {summary.target?.name ?? "agent request"}</strong>
        <small>{prepared_by.label} · Nothing happens until someone approves it. Expires {formatTime(expires_at)}</small></span>
      <Button asChild><a href={`/agents/approvals/${id}`}>Review request</a></Button>
    </div>)}
  </section>;
}
