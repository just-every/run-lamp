import { Link } from "@tanstack/react-router";

import type { LiveStatus } from "../live-status";
import { Button } from "../../../app/client/ui/button";
import { Icon } from "../../../app/client/ui/icon";
import { useOperatorTime } from "../../../app/client/ui/states";

/** The installation's page, publication and checks. A failing check turns it amber with
 * its reason and the one thing to do; nothing here asks the owner to run a check. */
export function LiveStrip({ live, hasComponents }: { live: LiveStatus; hasComponents: boolean }) {
  const formatOperatorTime = useOperatorTime();
  const publicUrl = `${live.publicOrigin}/`;
  // A page that does not answer fails both checks for the same reason; say it once.
  const problems = [...new Set([live.page, live.subscribe].flatMap((check) => check && !check.ok && check.reason ? [check.reason] : []))];
  if (!live.senderVerificationManaged && live.sender.state === "failed" && live.sender.message) problems.push(`Mail sender: ${live.sender.message}`);
  if (!live.publishedAt && !live.preview) return <section className="live-strip" aria-label="Your public page"><span className="live-dot is-pending" />Publishing your status page…</section>;
  const checkedAt = live.page?.checkedAt;
  const failing = problems.length > 0;
  const host = new URL(publicUrl).host;
  return <section className={`live-strip${failing ? " is-failing" : ""}`} aria-label={live.preview ? "Your preview copy" : "Your public page"}>
    <div className="live-heading">
      <h2><span className={`live-dot${failing ? " is-failing" : ""}`} />{live.preview ? "Status page preview" : failing ? "Check your status page" : "Your status page is live"}</h2>
      <Button asChild variant={hasComponents ? "primary" : "secondary"}><a href={publicUrl} target="_blank" rel="noopener">{live.preview ? "View preview" : "View status page"}<Icon name="external" width={16} height={16} /></a></Button>
    </div>
    <p><span className="live-fact">{live.publishedAt ? <>Published {formatOperatorTime(live.publishedAt)}</> : "Preparing preview…"}</span>{checkedAt && !failing ? <><span className="live-sep">·</span><span className="live-fact">{live.subscribe ? "Page and subscribe form checked" : "Page checked"} {formatOperatorTime(checkedAt)}</span></> : null}<span className="live-sep">·</span><Link className="live-link" to="/app/page">Review page</Link></p>
    {live.preview ? <p className="live-fact">This is not your customers’ address. No subscribers are notified. Return to RunEditRun and publish this version to make it live.</p> : null}
    {live.sender.state === "off" ? <p>{live.sender.message}</p> : null}
    {problems.map((problem) => <p key={problem} className="live-problem" role="status">{problem}</p>)}
    {!live.preview ? <details className="live-details" open={failing || undefined}>
      <summary>Page address</summary>
      <p>{host}<span className="live-sep">·</span><Link className="live-link" to="/app/settings">Change address</Link></p>
    </details> : null}
  </section>;
}
