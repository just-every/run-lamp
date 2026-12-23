import { useEffect, useState } from "react";
import { useAppData } from "../../../app/client/ui/api";
import { FormError, LoadingState } from "../../../app/client/ui/states";
import { publicTime } from "../../public-snapshot/format";
import type { ChannelCount, DryRunCase, DryRunReport, Verdict } from "../schema";

const verdicts: Record<Verdict, string> = { old: "Old page better", new: "Lamp better", same: "The same", unknown: "Nobody can tell" };
const tones: Record<Verdict, string> = { old: "state-investigating", new: "state-resolved", same: "", unknown: "" };
const channelNames: Record<string, string> = { email: "Email", sms: "SMS", webhook: "Webhook", slack: "Slack", teams: "Teams" };
const people = (counts: ChannelCount[]) => counts.map(({ channel, count }) => `${channelNames[channel] ?? channel} ${count.toLocaleString("en-US")}`).join(" · ");

function VerdictPill({ better }: { better: Verdict }) {
  return <span className={`state-pill ${tones[better]}`}>{verdicts[better]}</span>;
}

function Case({ item, timezone }: { item: DryRunCase; timezone: string }) {
  return <article className="data-card dry-run-case" id={`case-${item.number}`} aria-labelledby={`case-${item.number}-title`}>
    <header><h3 id={`case-${item.number}-title`}>{item.number}. {item.title}</h3><VerdictPill better={item.better} /></header>
    <p>{item.kind === "incident" ? "Incident" : "Maintenance"} · {item.components.length ? item.components.map(component => component.known ? component.name : `${component.name} (not in Lamp)`).join(", ") : "No component named"}</p>
    {item.notes.length > 0 && <ul>{item.notes.map(note => <li key={note}>{note}</li>)}</ul>}
    <table><thead><tr><th scope="col">Old page</th><th scope="col">Lamp</th></tr></thead><tbody>{item.rows.map(({ old, lamp, missed }, index) => <tr key={index}>
      <td data-label="Old page">{old ? <><strong>{old.status}</strong><time dateTime={old.at}>{publicTime(old.at, timezone)}</time>
        <span>{old.reached.length ? `Told: ${people(old.reached)}${old.estimated ? " (estimate)" : ""}` : "Nobody told"}</span></> : <span>Nothing</span>}</td>
      <td data-label="Lamp">{lamp && item.visible ? <><strong>{lamp.status}</strong><time dateTime={lamp.at}>{publicTime(lamp.at, timezone)}</time>
        <span>{lamp.reached.length ? `Told: ${people(lamp.reached)}` : "Nobody told"}</span>
        <span>{lamp.components.map(component => `${component.name}: ${component.state}`).join(" · ")}</span></> : <span>Nothing</span>}
        {missed.length > 0 && <span className="dry-run-missed">Not told by Lamp: {people(missed)}</span>}</td>
    </tr>)}</tbody></table>
  </article>;
}

function Report({ report: { answer, cases, timezone } }: { report: DryRunReport }) {
  // The cases arrive after the browser has already looked for the linked one.
  useEffect(() => { if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView(); }, []);
  return <>
    <section className="data-card" aria-labelledby="dry-run-result"><h2 id="dry-run-result">{answer.headline}</h2>
      <p>{publicTime(answer.period.from, timezone)} to {publicTime(answer.period.to, timezone)}. Run {publicTime(answer.ran_at, timezone)}.</p>
      {answer.measures.length > 0 && <div className="table-scroll" tabIndex={0} role="region" aria-label="Old page and Lamp in figures"><table className="dry-run-measures"><thead><tr><th scope="col">Measure</th><th scope="col">Old page</th><th scope="col">Lamp</th><th scope="col">Better</th></tr></thead>
        <tbody>{answer.measures.map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.old}</td><td>{row.new}</td><td>{row.better ? ({ old: "Old page", new: "Lamp", same: "The same" })[row.better] : "Neither"}</td></tr>)}</tbody></table></div>}
    </section>
    <section className="data-card" aria-labelledby="dry-run-limits"><h2 id="dry-run-limits">What this cannot show</h2><ul>{answer.not_compared.map(limit => <li key={limit}>{limit}</li>)}</ul></section>
    {cases.length > 0 && <section className="dry-run-cases" aria-labelledby="dry-run-cases"><h2 id="dry-run-cases">Every event</h2>{cases.map(item => <Case key={item.number} item={item} timezone={timezone} />)}</section>}
  </>;
}

export function DryRunPage() {
  const [path, setPath] = useState<string | null>(null);
  useEffect(() => { setPath(`/api/app/dry-runs/${encodeURIComponent(new URLSearchParams(window.location.search).get("run") ?? "latest")}`); }, []);
  const saved = useAppData<{ report: DryRunReport | null }>(path);
  return <div className="page-stack move-in-page dry-run-page">
    <section className="page-title-row"><div><p className="eyebrow">Settings</p><h1>What Lamp would have done</h1><p>A dry run over your old page’s history. Nothing was published and nobody was told.</p><a className="text-link" href="/app/move-in">Move in</a></div></section>
    {saved.error ? <FormError>{saved.error}</FormError> : !saved.data ? <LoadingState>Loading the dry run…</LoadingState>
      : saved.data.report ? <Report key={saved.data.report.id} report={saved.data.report} />
        : <section className="data-card"><h2>No dry run yet</h2><p>Ask your agent to dry run Lamp over your old status page’s history. The result opens here.</p></section>}
  </div>;
}
