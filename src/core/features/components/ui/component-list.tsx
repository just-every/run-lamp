import { componentStateLabel } from "../../../shared/component-state-label";
import { componentPageEntries } from "../../../shared/component-order";
import type { ComponentsService } from "../service";
import { ClientExtensionSlot } from "../../../app/client/extensions";
import { publicStateSource } from "./public-state-source";

type Component = Awaited<ReturnType<ComponentsService["list"]>>[number];
type Group = Awaited<ReturnType<ComponentsService["listGroups"]>>[number];
type Section = { key: string; name: string | null; description?: string; components: Component[] };

export function ComponentGroups({ groups, components, openId, onOpen }: { groups: Group[]; components: Component[]; openId: string | null; onOpen: (component: Component) => void }) {
  const sections: Section[] = [];
  for (const entry of componentPageEntries(groups, components)) {
    if (entry.kind === "group") {
      sections.push({ key: `group:${entry.item.id}`, name: entry.item.name, description: entry.item.description, components: components.filter(component => component.groupId === entry.item.id) });
    } else {
      const previous = sections.at(-1);
      if (previous?.name === null) previous.components.push(entry.item);
      else sections.push({ key: `component:${entry.item.id}`, name: null, components: [entry.item] });
    }
  }
  if (!sections.length) return null;
  return <div className="component-groups">{sections.map((section) => <div key={section.key} className="component-group">
    {section.name !== null && <h2 className="component-group-heading">{section.name} <span className="component-group-count">{section.components.length}<span className="sr-only"> {section.components.length === 1 ? "component" : "components"}</span></span></h2>}
    {section.description && <p>{section.description}</p>}
    {section.components.length
      ? <ul className="data-card component-rows">{section.components.map((component) => <ComponentRow key={component.id} component={component} open={component.id === openId} onOpen={() => onOpen(component)} />)}</ul>
      : <p className="data-card empty-component-group">No components in this group yet.</p>}
  </div>)}</div>;
}

/** One button per row opens the component's drawer; the extension slot sits beside it, never inside it. */
function ComponentRow({ component, open, onOpen }: { component: Component; open: boolean; onOpen: () => void }) {
  const source = publicStateSource(component);
  const facts = [component.description, component.internal ? "Internal only" : "", component.note ? `Note: ${component.note}` : "", source === "maintenance" ? "Maintenance in progress" : source === "incident" ? "Open incident" : ""].filter(Boolean);
  return <li className={open ? "component-row is-open" : "component-row"}>
    <button type="button" className="component-row-button" aria-haspopup="dialog" onClick={onOpen}>
      <span className="component-row-summary"><strong>{component.name}</strong>{facts.length > 0 && <small>{facts.join(" · ")}</small>}</span>
      <span className={`state-pill state-${component.publicState.toLowerCase().replaceAll(" ", "-")}`}>{componentStateLabel(component.publicState)}</span>
      <svg className="row-chevron" aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m9 18 6-6-6-6" /></svg>
    </button>
    <ClientExtensionSlot id="component.row.actions.v1" context={{ component: { id: component.id, name: component.name, publicState: component.publicState, groupName: component.groupName } }} />
  </li>;
}
