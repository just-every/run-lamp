import { Link } from "@tanstack/react-router";

import type { LiveStatus } from "../live-status";
import { Button } from "../../../app/client/ui/button";
import { Icon } from "../../../app/client/ui/icon";
import { useOperatorTime } from "../../../app/client/ui/states";
import { leadsElsewhere, SIGNED_IN_PAGE, unreachedAtAddress } from "./new-page";

/** The installation's page, publication and checks. A failing check turns it amber with
 * its reason and the one thing to do; nothing here asks the owner to run a check. */
export function LiveStrip({ live, hasComponents }: { live: LiveStatus; hasComponents: boolean }) {
  const formatOperatorTime = useOperatorTime();
  const publicUrl = `${live.publicOrigin}/`;
  const elsewhere = leadsElsewhere(live);
  const pageHere = unreachedAtAddress(live);
  // A page that does not answer fails both checks for the same reason; say it once.
  const problems = [...new Set([elsewhere ? null : live.page, live.subscribe].flatMap((check) => check && !check.ok && check.reason ? [check.reason] : []))];
  if (!live.senderVerificationManaged && live.sender.state === "failed" && live.sender.message) problems.push(`Mail sender: ${live.sender.message}`);
  if (!live.publishedAt && !live.preview) return <section className="live-strip" aria-label="Your public page"><span className="live-dot is-pending" />Publishing your status page…</section>;
  const checkedAt = live.page?.checkedAt;
  const failing = problems.length > 0;
  const { host, hostname } = new URL(publicUrl);
  const heading = live.preview ? "Status page preview" : elsewhere ? "Your status page is ready" : failing ? "Check your status page" : "Your status page is live";
  return <section className={`live-strip${failing ? " is-failing" : ""}`} aria-label={live.preview ? "Your preview copy" : "Your public page"}>
    <div className="live-heading">
      <h2><span className={`live-dot${failing ? " is-failing" : elsewhere ? " is-pending" : ""}`} />{heading}</h2>
      <Button asChild variant={hasComponents ? "primary" : "secondary"}><a href={pageHere ? SIGNED_IN_PAGE : publicUrl} target="_blank" rel="noopener">{live.preview ? "View preview" : pageHere ? "View your new page" : "View status page"}<Icon name="external" width={16} height={16} /></a></Button>
    </div>
    {elsewhere ? <p>{hostname} still leads to another page. Visitors see that one until you <a className="live-link" href="/docs/domains">point the name at Lamp</a>. Your new page opens here, for people signed in to Lamp.</p> : null}
    <p><span className="live-fact">{live.publishedAt ? <>Published {formatOperatorTime(live.publishedAt)}</> : "Preparing preview…"}</span>{checkedAt && !failing ? <><span className="live-sep">·</span><span className="live-fact">{elsewhere ? "Address checked" : live.subscribe ? "Page and subscribe form checked" : "Page checked"} {formatOperatorTime(checkedAt)}</span></> : null}<span className="live-sep">·</span><Link className="live-link" to="/app/page">Review page</Link></p>
    {live.preview ? <p className="live-fact">This is not your customers’ address. No subscribers are notified. Return to RunEditRun and publish this version to make it live.</p> : null}
    {live.sender.state === "off" ? <p>{live.sender.message}</p> : null}
    {problems.map((problem) => <p key={problem} className="live-problem" role="status">{problem}</p>)}
    {!live.preview ? <details className="live-details" open={failing || elsewhere || undefined}>
      <summary>Page address</summary>
      <p>{pageHere ? <a className="live-link" href={publicUrl} target="_blank" rel="noopener">{host}</a> : host}<span className="live-sep">·</span><Link className="live-link" to="/app/settings">Change address</Link></p>
    </details> : null}
  </section>;
}
