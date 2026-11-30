import { useId, useState, type FormEvent } from "react";
import { ApiError, appApi } from "../../../app/client/ui/api";
import { Button } from "../../../app/client/ui/button";
import { Drawer } from "../../../app/client/ui/drawer";
import { FormError, useOperatorTime } from "../../../app/client/ui/states";
import type { PublishedUpdateWording } from "../../../shared/schemas";
import type { IncidentView } from "../service";

const fields = [
  { key: "customerImpact", label: "Update", max: 5_000, rows: 4 },
  { key: "affectedAudience", label: "Who is affected", max: 250, rows: 2 },
  { key: "whatStillWorks", label: "What still works", max: 250, rows: 2 },
  { key: "details", label: "Additional details", max: 500, rows: 3 },
] as const;

export function PublishedUpdateEditor({ update, onClose, onSaved, onStale }: {
  update: IncidentView["updates"][number];
  onClose: () => void;
  onSaved: () => void;
  onStale?: () => void;
}) {
  const formatTime = useOperatorTime();
  const fieldId = useId();
  const [wording, setWording] = useState<PublishedUpdateWording>({});
  const [saving, setSaving] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changed = fields.some(({ key }) => wording[key] !== undefined);
  const close = () => {
    if (saving) return;
    if (stale) onStale?.();
    onClose();
  };
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!changed || saving || stale) return;
    setSaving(true);
    setError(null);
    try {
      await appApi(`/api/app/incidents/${update.incidentId}/updates/${update.id}`, {
        method: "PATCH",
        headers: { "If-Match": `"${update.updatedAt}"` },
        body: JSON.stringify(wording),
      });
      onSaved();
    } catch (cause) {
      setStale(cause instanceof ApiError && cause.status === 412);
      setError(cause instanceof Error ? cause.message : "Published wording could not be saved.");
      setSaving(false);
    }
  }

  return <Drawer title="Edit published wording" eyebrow={`${update.lifecycle} · ${formatTime(update.publishedAt)}`} onClose={close}>
    <p className="drawer-copy">This replaces the wording on your status page without sending notifications. The previous wording is kept in the audit log.</p>
    <form className="component-editor-form" onSubmit={save}>
      {fields.map(({ key, label, max, rows }) => <div className="form-label" key={key}>
        <label htmlFor={`${fieldId}-${key}`}>{label}</label>
        <textarea id={`${fieldId}-${key}`} rows={rows} maxLength={max} required={key === "customerImpact"} disabled={saving || stale}
          value={wording[key] ?? update[key]} onChange={event => {
            const value = event.target.value;
            setWording(current => ({ ...current, [key]: value === update[key] ? undefined : value }));
          }} />
      </div>)}
      {error ? <FormError>{error}</FormError> : null}
      <div className="drawer-actions">
        <Button type="button" variant="secondary" disabled={saving} onClick={close}>{stale ? "Close" : "Cancel"}</Button>
        <Button type="submit" disabled={!changed || saving || stale}>{saving ? "Saving…" : "Save wording"}</Button>
      </div>
    </form>
  </Drawer>;
}
