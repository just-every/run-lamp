import { useEffect, useState } from "react";
import { useAppData } from "../../../app/client/ui/api";
import { FormError, LoadingState } from "../../../app/client/ui/states";
import { publicTime } from "../../public-snapshot/format";
import { channelName, channelsIn, list, number } from "../audience";
import type { DryRunCase, DryRunReport, OldSide, Verdict } from "../schema";

const verdicts: Record<Verdict, string> = { old: "Old page better", new: "Lamp page better", same: "No page difference found", unknown: "Page comparison uncertain" };
const tones: Record<Verdict, string> = { old: "state-investigating", new: "state-resolved", same: "", unknown: "" };

function VerdictPill({ better }: { better: Verdict }) {
  return <span className={`state-pill ${tones[better]}`}>{verdicts[better]}</span>;
}

function OldCounts({ old, channels }: { old: OldSide; channels: string[] }) {
  const missing = channels.filter(channel => !old.reached.some(row => row.channel === channel));
  return <>
    {old.notified === false && <span>Marked quiet on the old page</span>}
    {old.reached.length > 0 && <span>{old.estimated ? "Group estimate" : "Reported"} · {list(old.reached)}</span>}
    {old.notified !== false && (!old.reached.length ? <span>Channel counts unknown</span>
      : missing.length > 0 && <span>Unknown for {missing.slice(0, 5).map(channelName).join(", ")}{missing.length > 5 && " and other channels"}</span>)}
  </>;
}

function Case({ item, timezone, scope }: { item: DryRunCase; timezone: string; scope: DryRunReport["scope"] }) {
  const channels = channelsIn(item.rows, scope);
  return <article className="data-card dry-run-case" id={`case-${item.number}`} aria-labelledby={`case-${item.number}-title`}>
    <header><h3 id={`case-${item.number}-title`}>{item.number}. {item.title}</h3><VerdictPill better={item.better} /></header>
    <p>{item.kind === "incident" ? "Incident" : "Maintenance"} · {item.components.length ? item.components.map(component => component.known ? component.name : `${component.name} (not in Lamp)`).join(", ") : "No component named"}</p>
    {item.notes.length > 0 && <ul>{item.notes.map(note => <li key={note}>{note}</li>)}</ul>}
    <p>Only page subscriptions are modeled. Recipient overlap and delivery are unknown.
      {scope?.paused && " Sending was paused at run time."} <a className="text-link" href="#dry-run-limits">What this cannot show</a></p>
    <table><thead><tr><th scope="col">Old page</th><th scope="col">Lamp replay</th></tr></thead><tbody>{item.rows.map(({ old, lamp }, index) => <tr key={index}>
      <td data-label="Old page">{old ? <><strong>{old.status}</strong><time dateTime={old.at}>{publicTime(old.at, timezone)}</time>
        <OldCounts old={old} channels={channels} /></> : <span>No notice in this history</span>}</td>
      <td data-label="Lamp replay">{lamp && item.visible ? <><strong>{lamp.status}</strong><time dateTime={lamp.at}>{publicTime(lamp.at, timezone)}</time>
        <span>{old?.notified === false && item.kind === "incident" ? "No page channels selected" : lamp.reached.length ? `Eligible · ${list(lamp.reached)}` : "No eligible page subscriptions in the replay"}</span>
        <span>{number(lamp.messages)} modeled {lamp.messages === 1 ? "copy" : "copies"}</span>
        <span>{lamp.components.map(component => `${component.name}: ${component.state}`).join(" · ")}</span></> : <span>No notice shown in the replay</span>}</td>
    </tr>)}</tbody></table>
  </article>;
}

function Report({ report: { id, answer, cases, timezone, scope }, latest }: { report: DryRunReport; latest: boolean }) {
  // The cases arrive after the browser has already looked for the linked one.
  useEffect(() => { if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView(); }, []);
  return <>
    <section className="data-card" aria-labelledby="dry-run-result"><h2 id="dry-run-result">{answer.headline}</h2>
      <p>{publicTime(answer.period.from, timezone)} to {publicTime(answer.period.to, timezone)}. Run {publicTime(answer.ran_at, timezone)}.</p>
      {latest ? <a className="text-link" href={`/app/dry-run?run=${id}`}>Link to this saved run</a> : <a className="text-link" href="/app/dry-run">View latest run</a>}
      {answer.measures.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Old page and Lamp in figures"><table className="dry-run-measures"><thead><tr><th scope="col">Measure</th><th scope="col">Old page</th><th scope="col">Lamp replay</th></tr></thead>
        <tbody>{answer.measures.map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.old}</td><td>{row.new}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="data-card" aria-labelledby="dry-run-limits"><h2 id="dry-run-limits">What this cannot show</h2><ul>{answer.not_compared.map(limit => <li key={limit}>{limit}</li>)}</ul></section>
    {cases.length > 0 && <section className="dry-run-cases" aria-labelledby="dry-run-cases"><h2 id="dry-run-cases">Events in this run</h2>{cases.map(item => <Case key={item.number} item={item} timezone={timezone} scope={scope} />)}</section>}
  </>;
}

export function DryRunPage() {
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => { setPath(`/api/app/dry-runs/${encodeURIComponent(new URLSearchParams(window.location.search).get("run") ?? "latest")}`); }, []);
  const saved = useAppData<{ report: DryRunReport | null }>(path);
  return <div className="page-stack move-in-page dry-run-page">
    <section className="page-title-row"><div><p className="eyebrow">Settings</p><h1>What Lamp would have done</h1><p>A dry run publishes nothing and sends no messages.</p><a className="text-link" href="/app/move-in">Move in</a></div></section>
    {saved.error ? <FormError>{saved.error}</FormError> : !saved.data ? <LoadingState>Loading the dry run…</LoadingState>
      : saved.data.report ? <Report key={saved.data.report.id} report={saved.data.report} latest={path?.endsWith("/latest") ?? false} />
        : <section className="data-card"><h2>No dry run yet</h2><p>Ask your agent to dry run Lamp over your old status page’s history. The result opens here.</p></section>}
  </div>;
}
