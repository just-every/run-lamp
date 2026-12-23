import { useState, type FormEvent } from "react";

import { useRouter } from "@tanstack/react-router";
import { OwnerProfileCard } from "./owner-profile-card";
import type { StoredFormerOperator, StoredOperator } from "../repository";
import { ApiError, appApi, useAppData } from "../../../app/client/ui/api";
import { Button } from "../../../app/client/ui/button";
import { LoadingState, FormError } from "../../../app/client/ui/states";
import { OperatorRoleSelect, operatorRoleLabels, operatorRoleDescriptions } from "./operator-role-select";

type OperatorsResponse = { operators: StoredOperator[] };
type InvitationsResponse = { local: boolean; operators: (StoredOperator & { signInUrl?: string })[] };
type FormerOperatorsResponse = { operators: StoredFormerOperator[] };

/** Operator access and personal-data controls mounted through settings.sections.v1. */
export function OperatorsPanel({ owner }: { owner?: StoredOperator }) {
  const router = useRouter();
  const active = useAppData<OperatorsResponse>("/api/app/operators");
  const invited = useAppData<InvitationsResponse>("/api/app/operators/invited");
  const former = useAppData<FormerOperatorsResponse>("/api/app/operators/former");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState<StoredOperator["role"]>("communicator");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [needsConfirmation, setNeedsConfirmation] = useState(false);

  function showError(cause: unknown, fallback: string) {
    const confirm = cause instanceof ApiError && cause.message === "step_up_required";
    setNeedsConfirmation(confirm);
    setMessage(confirm ? "Confirm your identity, then try again."
      : cause instanceof ApiError && cause.message === "last_owner" ? "Add another active Owner before demoting or removing the last Owner."
      : cause instanceof ApiError && cause.message === "owner_required" ? "Only an Owner can make this change."
      : cause instanceof Error ? cause.message : fallback);
  }

  async function changeRole(operator: StoredOperator, role: StoredOperator["role"]) {
    setSaving(true); setMessage(null);
    try {
      await appApi<{ operator: StoredOperator }>(`/api/app/operators/${operator.id}/role`, { method: "POST", body: JSON.stringify({ role }) });
      setNeedsConfirmation(false);
      setMessage(`${operator.displayName}'s role is now ${operatorRoleLabels[role]}.`);
      active.refresh(); invited.refresh();
      return true;
    } catch (cause) {
      showError(cause, "The operator’s role could not be changed.");
      return false;
    } finally { setSaving(false); }
  }

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true); setMessage(null);
    try {
      const result = await appApi<{ email: "sent" | "suppressed" | "demo"; displayName: string }>("/api/app/operators/invite", { method: "POST", body: JSON.stringify({ email, displayName, role }) });
      setNeedsConfirmation(false);
      setEmail(""); setDisplayName(""); setRole("communicator");
      let guidance = "";
      if (result.email === "sent") guidance = " Ask them to open the link in their invitation email.";
      if (result.email === "suppressed") {
        guidance = invited.data?.local
          ? " Lamp on this computer opens only in your browser, so there is no link to send yet. To send them an email, invite them from the online copy with email turned on."
          : " No email was sent.";
      }
      setMessage(`${result.displayName} is invited.${guidance}`);
      invited.refresh();
    } catch (cause) {
      showError(cause, "The invitation could not be sent.");
    } finally { setSaving(false); }
  }

  async function revokeAccess(operator: StoredOperator) {
    setSaving(true); setMessage(null);
    try {
      await appApi(`/api/app/operators/${operator.id}/revoke-access`, { method: "POST" });
      setNeedsConfirmation(false);
      setMessage(`${operator.displayName} no longer has operator access.`);
      active.refresh(); invited.refresh(); former.refresh();
    } catch (cause) {
      showError(cause, "The operator’s access could not be removed.");
    } finally { setSaving(false); }
  }

  async function erase(operator: StoredOperator | StoredFormerOperator) {
    if (!window.confirm(`Erase ${operator.displayName}'s personal data? This removes their name, email and sign-in details for good.`)) return;
    setSaving(true); setMessage(null);
    try {
      await appApi(`/api/app/operators/${operator.id}`, { method: "DELETE" });
      setNeedsConfirmation(false);
      setMessage(`${operator.displayName}'s personal data has been erased.`);
      active.refresh(); invited.refresh(); former.refresh();
    } catch (cause) {
      showError(cause, "The operator’s personal data could not be erased.");
    } finally { setSaving(false); }
  }

  if ((active.loading && !active.data) || (invited.loading && !invited.data) || (former.loading && !former.data)) return <LoadingState>Loading operator access…</LoadingState>;
  if (active.error || invited.error || former.error) return <FormError>{active.error ?? invited.error ?? former.error}</FormError>;
  if (!active.data || !invited.data || !former.data) return null;
  const ownerCount = active.data.operators.filter((operator) => operator.role === "owner").length;
  const controlsDisabled = saving || active.loading || invited.loading;

  return <div className="page-stack">
    {owner && <OwnerProfileCard key={owner.id} owner={owner} onSaved={() => { active.refresh(); void router.invalidate(); }} />}
    {owner && <section className="data-card" aria-labelledby="own-agent-title">
      <h2 id="own-agent-title">Agents you run</h2>
      <p>Let an agent such as Claude Code or Codex work in Lamp with its own key. It follows the same rules as every other agent, and you can stop it at any time.</p>
      <a className="text-link" href="/agents/keys">Let an agent in</a>
    </section>}
    <section className="data-card operators-card" aria-labelledby="operators-title">
    <div>
      <h2 id="operators-title">Operators</h2>
      <p>Roles control what each operator can do. Removing access signs them out. Erasing personal data removes their name and email for good.</p>
    </div>
    {invited.data.local && <p>This copy runs only on this computer. To invite your team by email, <a className="text-link" href="/docs/deploy">put Lamp online</a> with email turned on, then invite them there.</p>}
    {needsConfirmation && <form className="page-stack" action="/auth/step-up" method="post">
      <input type="hidden" name="action" value="owner:transfer" />
      <input type="hidden" name="returnTo" value="/app/settings#operators" />
      <p>This change needs a recent email confirmation. Confirm your identity with an email link, then return here to try again.</p>
      <Button variant="secondary">Confirm my identity</Button>
    </form>}
    <form className="operators-invite-form" onSubmit={invite}>
      <label className="form-label">Email<input required type="email" value={email} placeholder="operator@example.com" onChange={(event) => setEmail(event.target.value)} /></label>
      <label className="form-label">Name<input required maxLength={120} value={displayName} placeholder="Operator name" onChange={(event) => setDisplayName(event.target.value)} /></label>
      <label className="form-label">Invitation role
        <select aria-label="Invitation role" value={role} disabled={saving} aria-describedby="invitation-role-help" onChange={event => setRole(event.target.value as StoredOperator["role"])}>
          {Object.entries(operatorRoleLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <Button disabled={saving}>{saving ? "Sending…" : "Invite operator"}</Button>
      <div className="invitation-role-help" id="invitation-role-help">
        {Object.entries(operatorRoleLabels).map(([value, label]) => <p key={value}><strong>{label}</strong> — {operatorRoleDescriptions[value as StoredOperator["role"]]}</p>)}
      </div>
    </form>
    {message && <p className="save-message" role="status">{message}</p>}
    <div className="operators-list" aria-label="Active operators">
      {active.data.operators.map((operator) => {
        const lastOwner = operator.role === "owner" && ownerCount <= 1;
        return <OperatorRow key={operator.id} operator={operator} saving={controlsDisabled} lastOwner={lastOwner} onRoleChange={(role) => changeRole(operator, role)} onRevoke={lastOwner ? undefined : () => revokeAccess(operator)} onErase={lastOwner ? undefined : () => erase(operator)} />;
      })}
    </div>
    {ownerCount === 1 && <p>Add another active Owner before demoting or removing the last Owner.</p>}
    {invited.data.operators.length > 0 && <section className="former-operators" aria-labelledby="invited-operators-title">
      <h3 id="invited-operators-title">Pending invitations</h3>
      <p>These people have not accepted their invitation. Erasing their personal data cancels every outstanding invitation link.</p>
      <div className="operators-list">{invited.data.operators.map((operator) => <OperatorRow key={operator.id} operator={operator} signInUrl={operator.signInUrl} saving={controlsDisabled} onErase={() => erase(operator)} />)}</div>
    </section>}
    {former.data.operators.length > 0 && <section className="former-operators" aria-labelledby="former-operators-title">
      <h3 id="former-operators-title">Former operators</h3>
      <p>These people no longer have access. Their personal data remains only until an operator erases it.</p>
      <div className="operators-list">{former.data.operators.map((operator) => <OperatorRow key={operator.id} operator={operator} saving={saving} onErase={() => erase(operator)} />)}</div>
    </section>}
    </section>
  </div>;
}

function OperatorRow({ operator, signInUrl, saving, lastOwner = false, onRoleChange, onRevoke, onErase }: { operator: StoredOperator | StoredFormerOperator; signInUrl?: string; saving: boolean; lastOwner?: boolean; onRoleChange?: (role: StoredOperator["role"]) => Promise<boolean>; onRevoke?: () => void; onErase?: () => void }) {
  return <div className="operator-row">
    <span><strong>{operator.displayName}</strong><small><span>{operator.email}</span> · {operatorRoleLabels[operator.role]}</small>
      {signInUrl && <a className="text-link" href={signInUrl}>Open as {operator.displayName} in this browser</a>}
    </span>
    <div className="operator-actions">
      {onRoleChange && <OperatorRoleSelect operator={operator} disabled={saving} lastOwner={lastOwner} onChange={onRoleChange} />}
      {onRevoke && <Button type="button" variant="secondary" className="table-action" disabled={saving} onClick={onRevoke}>Remove access</Button>}
      {onErase && <Button type="button" variant="secondary" className="table-action erase-operator-action" disabled={saving} onClick={onErase}>Erase personal data</Button>}
    </div>
  </div>;
}
