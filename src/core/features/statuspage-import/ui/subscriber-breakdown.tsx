import type { SubscriberReconciliation } from "../sorry/subscriber-report";

export function SubscriberBreakdown({ summary }: { summary?: SubscriberReconciliation }) {
  if (!summary) return null;
  const { source, mapped, suppressed, unsupported, duplicate, unresolved, scope, reasons, basis } = summary;
  const number = (value: number) => value.toLocaleString("en-US");
  return <section className="subscriber-breakdown" aria-label="Subscriber breakdown">
    <h3>{number(source)} source subscriber records</h3>
    <p>{basis === "native" ? "Checked against current Lamp subscriptions and component choices." : "Reviewed mapping for this import."} Each row counts once.</p>
    <dl>{Object.entries({ Mapped: mapped, Suppressed: suppressed, Unsupported: unsupported, Duplicate: duplicate, Unresolved: unresolved }).map(([label, count]) =>
      <div key={label}><dt>{label}</dt><dd>{number(count)}</dd></div>)}</dl>
    <p><strong>Mapped email subscriptions</strong> · {number(scope.all)} for all components · {number(scope.selected)} for selected components</p>
    {scope.selected > 0 && <details>
      <summary>View component choices</summary>
      <ul className="move-in-items">{scope.selections.map(({ componentIds, count }) =>
        <li key={componentIds}>{number(count)} × source component IDs {componentIds}</li>)}</ul>
    </details>}
    {reasons.length > 0 && <ul className="move-in-items">{reasons.map(({ code, outcome, count, action }) =>
      <li key={code}><strong>{number(count)} {outcome}</strong> · {action}</li>)}</ul>}
    <p>Import sends no mail. Check relay acceptance and delivery separately.</p>
  </section>;
}
