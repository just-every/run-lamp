import { useState } from "react";
import { Button } from "../../../app/client/ui/button";
import type { ChangeKind, ChangedPerson, SubscriberChanges as Changes } from "../subscriber-changes";

const SHOWN = 100;

function People({ people, label }: { people: ChangedPerson[]; label: string }) {
  const [all, setAll] = useState(false);
  return <details><summary>{label} ({people.length.toLocaleString("en-US")})</summary>
    <ul className="move-in-items">{(all ? people : people.slice(0, SHOWN)).map((person, index) => <li key={`${person.address}:${index}`}>{person.address}{person.note && <> · {person.note}</>}</li>)}</ul>
    {!all && people.length > SHOWN && <p><Button type="button" variant="secondary" onClick={() => setAll(true)}>Show all {people.length.toLocaleString("en-US")}</Button></p>}
  </details>;
}

/** On a catch-up: who is on one list and not on the other, before the owner decides. */
export function SubscriberChanges({ changes, source }: { changes?: Changes; source: string }) {
  if (!changes) return null;
  const lists: Array<[ChangeKind, string]> = [
    ["joined", `Joined at ${source}: this import subscribes them here`],
    ["left", `Left at ${source}: this import stops them here`],
    ["leftHere", `Subscribed at ${source}, left in Lamp: they stay off here`],
    ["onlyHere", `Subscribed in Lamp, not at ${source}: they stay on here`],
  ];
  return <section className="subscriber-breakdown" aria-label="Changes since the last import">
    <h3>Who joined and who left since the last import</h3>
    {lists.some(([kind]) => changes[kind].length) ? lists.map(([kind, label]) => changes[kind].length > 0 && <People key={kind} label={label} people={changes[kind]} />)
      : <p>Nobody. Both lists name the same people.</p>}
    <p>Only the owner sees these addresses. An agent gets the four numbers.</p>
  </section>;
}
