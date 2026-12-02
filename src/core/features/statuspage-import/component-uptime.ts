import { z } from "zod";
import { readFileSource, ReaderError } from "../../../../modules/import-kit/src/readers/index";
import type { ReaderLimits, SourceArtifact } from "../../../../modules/import-kit/src/types";
import type { SavedFile } from "./source";

const date = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);
const incident = z.object({ id: z.string() });
const uptimeSchema = z.object({
  id: z.string().min(1).max(64), name: z.string(), range_start: date, range_end: date,
  uptime_percentage: z.number().min(0).max(100),
  major_outage: z.number().int().nonnegative(), partial_outage: z.number().int().nonnegative(),
  warnings: z.union([z.string(), z.array(z.string())]).nullish(),
  related_events: z.union([incident, z.array(incident)]).nullish(),
}).refine(row => Date.parse(row.range_start) <= Date.parse(row.range_end), { path: ["range_end"] });

export type StatuspageUptime = z.infer<typeof uptimeSchema>;
export type UptimeFigures = Pick<StatuspageUptime, "range_start" | "range_end" | "uptime_percentage" | "major_outage" | "partial_outage">;
export const uptimeFilename = /^uptime(?:-([a-z0-9]+)(?:-(\d{4}-\d\d-\d\d))?)?\.json$/u;

const rangeKey = (range: StatuspageUptime) => JSON.stringify([range.id, range.range_start, range.range_end]);
const byDate = (a: StatuspageUptime, b: StatuspageUptime) =>
  Date.parse(a.range_start) - Date.parse(b.range_start) || Date.parse(a.range_end) - Date.parse(b.range_end);

/** A later response corrects just its inclusive range. Other measurements
 * have independent identities, even when they were saved in the same file. */
export function mergeComponentUptime(saved: StatuspageUptime[], incoming: StatuspageUptime[]) {
  const ranges = new Map(saved.map(row => [rangeKey(row), row]));
  for (const row of incoming) ranges.set(rangeKey(row), row);
  return [...ranges.values()].sort(byDate);
}

/** The management API returns an inclusive range aggregate, not transitions.
 * Keep each response so a manually adjusted percentage is still exactly the source's. */
export async function readComponentUptime(files: SavedFile[], components: Set<string>, limits: ReaderLimits) {
  const byComponent: Record<string, StatuspageUptime[]> = Object.create(null);
  const artifacts: SourceArtifact[] = [];
  const identities = new Set<string>();
  for (const file of files) {
    const [, componentId, start] = uptimeFilename.exec(file.name)!;
    const packed = file.name === "uptime.json";
    if (!file.text.trimStart().startsWith(packed ? "[" : "{")) {
      throw new Error(`${file.name}: expected ${packed ? "an array of uptime responses" : "one uptime object"}.`);
    }
    const read = await readFileSource({
      namespace: "statuspage", name: file.name, format: "json", bytes: new TextEncoder().encode(file.text),
      parse: (raw, index) => ({ kind: "uptime", sourceId: String(index + 1), payload: raw }),
    }, limits).catch(error => {
      if (error instanceof ReaderError && error.code.endsWith("_LIMIT")) {
        throw new Error(`${file.name}: uptime responses exceed an import limit (${error.code}).`);
      }
      throw new Error(`${file.name}: invalid Statuspage component uptime response.`);
    });
    for (const record of read.records) {
      const result = uptimeSchema.safeParse(record.payload);
      if (!result.success) {
        const field = result.error.issues[0]?.path.join(".");
        throw new Error(`${file.name}: invalid Statuspage component uptime at row ${record.sourceId}${field ? ` (${field})` : ""}.`);
      }
      const row = result.data;
      if (!components.has(row.id)) throw new Error(`${file.name}: the referenced component is absent from components.json.`);
      if ((componentId && row.id !== componentId) || (start && start !== row.range_start.slice(0, 10))) {
        throw new Error(`${file.name}: uptime identity or start date differs from the file name.`);
      }
      const identity = rangeKey(row);
      if (identities.has(identity)) throw new Error(`${file.name}: duplicate uptime range for component ${row.id} (${row.range_start} to ${row.range_end}).`);
      identities.add(identity);
      (byComponent[row.id] ??= []).push(row);
    }
    artifacts.push(...read.artifacts);
  }
  for (const ranges of Object.values(byComponent)) ranges.sort(byDate);
  return { byComponent, artifacts, count: identities.size };
}
