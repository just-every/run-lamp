// An operator screen arrives as server HTML, and its fields take typing before the client scripts have loaded. React
// then hydrates a field without reading that text: a textarea that held server text is set back to it as it hydrates,
// and any field is set back to React's own value the next time the screen renders. The client entry records what was
// typed just before hydration, and a screen adopts it into its state when it takes the field over.
const recorded = new WeakMap<Element, string>();

export function recordTypedBeforeHydration(root: ParentNode) {
  for (const field of root.querySelectorAll("textarea, input")) {
    if (field instanceof HTMLTextAreaElement && field.value !== field.defaultValue) recorded.set(field, field.value);
    if (field instanceof HTMLInputElement && field.type !== "radio" && field.type !== "checkbox" && field.value !== field.defaultValue) recorded.set(field, field.value);
  }
}

// A textarea shows line breaks as \n, and a one-line input drops them.
const same = (field: HTMLTextAreaElement | HTMLInputElement, shown: string, rendered: string) =>
  shown === (field instanceof HTMLTextAreaElement ? rendered.replace(/\r\n?/g, "\n") : rendered.replace(/[\r\n]/g, ""));

/** What the owner typed into a field that React rendered with `rendered`, or undefined when it holds React's value.
 * The field's own text is the latest; the record speaks only for a textarea that hydration set back. */
export function typedInto(field: unknown, rendered: string): string | undefined {
  if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement)) return undefined;
  const before = recorded.get(field);
  recorded.delete(field);
  if (!same(field, field.value, rendered)) return field.value;
  return before !== undefined && !same(field, before, rendered) ? before : undefined;
}

/** The choice a radio group shows when the owner picked another one than React rendered. */
export function chosenIn(group: unknown, rendered: string): string | undefined {
  return group instanceof RadioNodeList && group.value && group.value !== rendered ? group.value : undefined;
}
