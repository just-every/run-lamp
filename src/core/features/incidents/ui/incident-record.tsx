import { useState } from "react";
import type { IncidentView } from "../service";
import { componentChangeLines } from "../renderer";
import { useOperatorTime } from "../../../app/client/ui/states";
import { PublishedUpdateEditor } from "./published-update-editor";

type PublishedUpdate = IncidentView["updates"][number];

/** What was already published, newest first. */
export function IncidentTimeline({ incident, onCorrect, onReworded, disabled }: {
  incident: IncidentView;
  onCorrect: (update: PublishedUpdate) => void;
  onReworded?: () => void;
  disabled?: boolean;
}) {
  const formatOperatorTime = useOperatorTime();
  const [editing, setEditing] = useState<PublishedUpdate | null>(null);
  const [saved, setSaved] = useState(false);
  if (!incident.updates.length) return null;

  return <section className="incident-record context-section" aria-labelledby="timeline-title">
    <h2 id="timeline-title">Timeline</h2>
    {saved ? <p role="status" className="settings-save-note">Published wording saved</p> : null}
    <ol className="timeline">{incident.updates.map(update => {
      const correction = incident.updates.find(row => row.correctsUpdateId === update.id);
      const original = incident.updates.find(row => row.id === update.correctsUpdateId);
      return <li key={update.id} id={`update-${update.id}`} data-update-id={update.id}>
        <strong>{update.lifecycle}</strong>
        <span><time dateTime={update.publishedAt}>{formatOperatorTime(update.publishedAt)}</time></span>
        <p>{update.customerImpact}</p>
        <div className="published-update-actions">
          {onReworded ? <button type="button" className="text-link" disabled={disabled} onClick={() => { setSaved(false); setEditing(update); }}>Edit wording</button> : null}
          <button type="button" className="text-link" disabled={disabled} onClick={() => onCorrect(update)}>Correct</button>
        </div>
        {original ? <p className="update-correction" data-corrects-update-id={original.id}><strong>Correction</strong> · Corrects <a className="text-link" href={`#update-${original.id}`}>{original.lifecycle} · <time dateTime={original.publishedAt}>{formatOperatorTime(original.publishedAt)}</time></a></p> : null}
        {correction ? <p className="update-correction" data-corrected-by-update-id={correction.id}>Corrected · <a className="text-link" href={`#update-${correction.id}`}>Read corrected update</a></p> : null}
        {update.automationAttribution ? <p>{update.automationAttribution}</p> : null}
        {update.automationReceiptId ? <p>Triggered by <a className="text-link" href={`/app/settings?receipt=${update.automationReceiptId}#tools`}>alert receipt {update.automationReceiptId}</a>.</p> : null}
        {componentChangeLines(update.componentChanges).map((line, index) => <p key={index}>{line}</p>)}
      </li>;
    })}</ol>
    {editing ? <PublishedUpdateEditor key={editing.id} update={editing} onStale={onReworded} onClose={() => setEditing(null)} onSaved={() => {
      setEditing(null);
      setSaved(true);
      onReworded?.();
    }} /> : null}
  </section>;
}
