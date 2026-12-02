import { z } from "zod";
import { readFileSource } from "../../../../modules/import-kit/src/readers/index";
import type { SourceArtifact } from "../../../../modules/import-kit/src/types";
import type { SavedFile } from "./source";

const date = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const incident = z.object({ id: z.string() });
const uptimeSchema = z.object({
  id: z.string().min(1), name: z.string(), range_start: date, range_end: date,
  uptime_percentage: z.number().min(0).max(100),
  major_outage: z.number().int().nonnegative(), partial_outage: z.number().int().nonnegative(),
  warnings: z.union([z.string(), z.array(z.string())]).nullish(),
  related_events: z.union([incident, z.array(incident)]).nullish(),
}).refine(row => Date.parse(row.range_start) <= Date.parse(row.range_end));

export type StatuspageUptime = z.infer<typeof uptimeSchema>;
export type UptimeFigures = Pick<StatuspageUptime, "range_start" | "range_end" | "uptime_percentage" | "major_outage" | "partial_outage">;
export const uptimeFilename = /^uptime-([a-z0-9]+)(?:-(\d{4}-\d\d-\d\d))?\.json$/u;

/** The management API returns an inclusive range aggregate, not transitions.
 * Keep each response so a manually adjusted percentage is still exactly the source's. */
export async function readComponentUptime(files: SavedFile[], components: Set<string>) {
  const byComponent: Record<string, StatuspageUptime[]> = Object.create(null);
  const artifacts: SourceArtifact[] = [];
  for (const file of files) {
    const [, componentId, start] = uptimeFilename.exec(file.name)!;
    if (!components.has(componentId)) throw new Error(`${file.name}: the referenced component is absent from components.json.`);
    const read = await readFileSource({ namespace: "statuspage", name: file.name, format: "json", bytes: new TextEncoder().encode(file.text), parse(raw) {
      const row = uptimeSchema.parse(raw);
      return { kind: "uptime", sourceId: row.id, payload: raw };
    } }).catch(() => { throw new Error(`${file.name}: invalid Statuspage component uptime response.`); });
    if (read.records.length !== 1 || !file.text.trimStart().startsWith("{")) throw new Error(`${file.name}: expected one uptime object.`);
    const row = uptimeSchema.parse(read.records[0].payload);
    if (row.id !== componentId || (start && start !== row.range_start.slice(0, 10))) throw new Error(`${file.name}: uptime identity or start date differs from the file name.`);
    const ranges = byComponent[componentId] ??= [];
    if (ranges.some(range => range.range_start === row.range_start && range.range_end === row.range_end)) throw new Error(`${file.name}: duplicate uptime range for component ${componentId}.`);
    ranges.push(row);
    artifacts.push(...read.artifacts);
  }
  for (const ranges of Object.values(byComponent)) ranges.sort((a,b) => Date.parse(a.range_start) - Date.parse(b.range_start) || Date.parse(a.range_end) - Date.parse(b.range_end));
  return { byComponent, artifacts };
}
