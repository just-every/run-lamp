import type { SourceArtifact, SourceRecord } from "../../../../modules/import-kit/src/types";
import type { SourceData } from "./source";

/** Statuspage also lists a group heading as group=true in GET /components.
 * Resolve both representations to one group and check both descriptions of membership. */
export function completeStatuspageGroups(data: SourceData, headings: Array<{ record: SourceRecord; artifact: SourceArtifact }>, records: SourceRecord[], origins: Map<string, SourceArtifact>) {
  const groups = new Map(data.groups.map(group => [group.id, group]));
  for (const { record, artifact } of headings) {
    const heading = record.payload as unknown as SourceData["components"][number];
    const definition = groups.get(heading.id);
    if (definition) {
      for (const field of ["name", "description", "position", "created_at", "updated_at"] as const) {
        const listed = heading[field], defined = definition[field];
        if (listed === undefined || defined === undefined || listed === defined) continue;
        if ((field === "created_at" || field === "updated_at") && Date.parse(String(listed)) === Date.parse(String(defined))) continue;
        throw new Error(`Conflicting group ${field} for ${heading.id} between the component and group responses. Save a consistent snapshot before importing.`);
      }
      continue;
    }
    const members = data.components.filter(component => component.group_id === heading.id).map(component => component.id);
    const group = { ...heading, components: members };
    data.groups.push(group);
    groups.set(heading.id, group);
    records.push({ ...record, kind: "group" });
    origins.set(`group:${group.id}`, artifact);
  }
  const components = new Map(data.components.map(component => [component.id, component]));
  const assigned = new Map<string, string>();
  for (const group of groups.values()) {
    if (components.has(group.id)) throw new Error(`Source ID ${group.id} identifies both a group and a component. Save a consistent snapshot before importing.`);
    for (const member of group.components) {
      const component = components.get(member);
      if (!component) throw new Error(`Group ${group.id} names component ${member}, which is absent from the capture.`);
      const different = component.group_id !== undefined && component.group_id !== group.id;
      if (assigned.has(member) || different) throw new Error(`Conflicting group membership for component ${member} in group ${group.id}.`);
      assigned.set(member, group.id);
      component.group_id = group.id;
    }
  }
  for (const component of data.components) {
    if (component.group_id && groups.has(component.group_id) && assigned.get(component.id) !== component.group_id) throw new Error(`Group ${component.group_id} omits component ${component.id}, which names it as its parent.`);
  }
}
