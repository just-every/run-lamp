type NamedPosition = { id?: string; name: string; displayOrder: number };
type GroupPosition = NamedPosition & { id: string };
type ComponentPosition = NamedPosition & { id: string; groupId: string | null; pageOrder?: number | null };

export interface OrderableComponent extends NamedPosition {
  groupId?: string | null;
  groupName: string | null;
  groupOrder: number | null;
  pageOrder?: number | null;
}

export type ComponentPageEntry<G, C> = { kind: "group"; item: G } | { kind: "component"; item: C };

type PagePosition = { order: number | null; group: boolean; fallback: NamedPosition };

function compareNamedPositions(left: NamedPosition, right: NamedPosition) {
  return left.displayOrder - right.displayOrder || left.name.localeCompare(right.name)
    || (left.id ?? "").localeCompare(right.id ?? "");
}

function comparePagePositions(left: PagePosition, right: PagePosition) {
  return Number(left.order === null) - Number(right.order === null)
    || (left.order ?? 0) - (right.order ?? 0)
    || Number(right.group) - Number(left.group)
    || compareNamedPositions(left.fallback, right.fallback);
}

function entryPosition<G extends GroupPosition, C extends ComponentPosition>(entry: ComponentPageEntry<G, C>): PagePosition {
  return entry.kind === "group"
    ? { order: entry.item.displayOrder, group: true, fallback: entry.item }
    : { order: entry.item.pageOrder ?? null, group: false, fallback: entry.item };
}

export function componentPageEntries<G extends GroupPosition, C extends ComponentPosition>(groups: readonly G[], components: readonly C[]): ComponentPageEntry<G, C>[] {
  const entries: ComponentPageEntry<G, C>[] = [
    ...groups.map(item => ({ kind: "group" as const, item })),
    ...components.filter(item => item.groupId === null).map(item => ({ kind: "component" as const, item })),
  ];
  return entries.sort((left, right) => comparePagePositions(entryPosition(left), entryPosition(right)));
}

function componentPosition(component: OrderableComponent): PagePosition {
  return component.groupName === null
    ? { order: component.pageOrder ?? null, group: false, fallback: component }
    : { order: component.groupOrder, group: true, fallback: { id: component.groupId ?? undefined, name: component.groupName, displayOrder: 0 } };
}

export function compareComponentOrder(left: OrderableComponent, right: OrderableComponent) {
  return comparePagePositions(componentPosition(left), componentPosition(right)) || compareNamedPositions(left, right);
}

export function publicComponentOrder<T extends OrderableComponent>(components: readonly T[]): T[] {
  return [...components].sort(compareComponentOrder);
}

/** Each named group gets a section. Standalone components keep their individual positions. */
export function groupComponentsByHeading<T extends OrderableComponent>(components: readonly T[]): Array<[heading: string | null, components: T[]]> {
  const sections: Array<[string | null, T[]]> = [];
  const groups = new Map<string, T[]>();
  for (const component of publicComponentOrder(components)) {
    if (component.groupName === null) {
      sections.push([null, [component]]);
      continue;
    }
    const key = component.groupId ?? JSON.stringify([component.groupOrder, component.groupName]);
    let members = groups.get(key);
    if (!members) {
      members = [];
      groups.set(key, members);
      sections.push([component.groupName, members]);
    }
    members.push(component);
  }
  return sections;
}
