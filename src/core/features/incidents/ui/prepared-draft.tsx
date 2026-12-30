import type { PublishingDraft } from "../repository";
import { useOperatorTime } from "../../../app/client/ui/states";
import { revealInPanel } from "./incident-panel";

// A cited item opens the brief's row and the item there.
const revealSource = (ref: string) => revealInPanel(`brief-${ref}`);

/** Agent provenance is private composer context, separate from public update
 * wording. An operator reviews the draft and chooses whether to publish. */
export function PreparedDraft({ preparation }: { preparation: PublishingDraft["agentPreparation"] }) {
  const formatTime = useOperatorTime();
  if (!preparation) return null;
  return <section id="prepared-draft" className="context-section" aria-label="Lamp-prepared draft">
    <h3>Prepared by Lamp</h3>
    <p>Review this private draft before publishing. Your committed next-update time has not changed.</p>
    {preparation.sourceChangedAt ? <p role="status"><strong>Source corrected since.</strong> The wording of update {preparation.sourceUpdateRef} changed at {formatTime(preparation.sourceChangedAt)}, after Lamp prepared this draft. The draft still has the earlier wording. Compare it with the brief and change what no longer holds.</p> : null}
    {preparation.noEvidenceChange ? <p>When Lamp prepared this draft, no new evidence had been recorded since the last published update.</p> : <>
      <p>Evidence recorded between the last published update and this draft:</p>
      <ul>{preparation.evidence.map(item => <li key={item.ref} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.text} <a href={`#brief-${item.ref}`} onClick={event => { event.preventDefault(); revealSource(item.ref); }}>[{item.ref}]</a></li>)}</ul>
    </>}
    <p className="field-sources" style={{ marginTop: 0 }}>Sources: {preparation.citations.map((ref, index) => <span key={ref}>{index ? ", " : ""}<a href={`#brief-${ref}`} onClick={event => { event.preventDefault(); revealSource(ref); }}>[{ref}]</a></span>)}</p>
  </section>;
}
