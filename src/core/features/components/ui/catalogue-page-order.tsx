import { useRef } from "react";
import { Button } from "../../../app/client/ui/button";
import { componentPageEntries } from "../../../shared/component-order";
import type { ComponentCatalogue } from "../catalogue-schema";

export function CataloguePageOrder({ catalogue, disabled = false, onChange }: {
  catalogue: ComponentCatalogue;
  disabled?: boolean;
  onChange?: (catalogue: ComponentCatalogue) => void;
}) {
  const entries = componentPageEntries(catalogue.groups, catalogue.components);
  const dragging = useRef<number | null>(null);
  const editable = !disabled && onChange !== undefined;

  function move(from: number, to: number) {
    if (!onChange || disabled || from === to || !entries[from] || !entries[to]) return;
    const ordered = [...entries];
    const [entry] = ordered.splice(from, 1);
    ordered.splice(to, 0, entry);
    const groups = new Map<string, number>();
    const components = new Map<string, number>();
    ordered.forEach(({ kind, item }, position) => (kind === "group" ? groups : components).set(item.id, position));
    onChange({
      groups: catalogue.groups.map(group => ({ ...group, displayOrder: groups.get(group.id)! })),
      components: catalogue.components.map(component => component.groupId === null ? { ...component, pageOrder: components.get(component.id)! } : component),
    });
  }

  if (!entries.length) return null;
  return <section>
    <h3>{onChange ? "Public page order" : "Proposed public page order"}</h3>
    {editable && <p className="drawer-copy">Drag groups and standalone components, or use the move buttons.</p>}
    <ol aria-label={onChange ? "Public page order" : "Proposed public page order"} className="grid gap-2">
      {entries.map(({ kind, item }, index) => {
        const name = item.name || (kind === "group" ? "Unnamed group" : "Unnamed component");
        return <li key={`${kind}:${item.id}`} draggable={editable} className={editable ? "data-card flex flex-wrap items-center justify-between gap-2" : undefined}
          onDragStart={event => {
            dragging.current = index;
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", item.id);
          }}
          onDragEnd={() => { dragging.current = null; }}
          onDragOver={event => {
            if (dragging.current === null) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = "move";
          }}
          onDrop={event => {
            if (dragging.current === null) return;
            event.preventDefault();
            move(dragging.current, index);
            dragging.current = null;
          }}>
          <span>{name}{kind === "group" ? " · Group" : item.internal ? " · Internal only" : ""}</span>
          {editable && <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" aria-label={`Move ${name} up`} disabled={index === 0} onClick={() => move(index, index - 1)}>Move up</Button>
            <Button type="button" variant="secondary" aria-label={`Move ${name} down`} disabled={index === entries.length - 1} onClick={() => move(index, index + 1)}>Move down</Button>
          </div>}
        </li>;
      })}
    </ol>
  </section>;
}
