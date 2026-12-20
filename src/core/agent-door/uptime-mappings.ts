import { z } from "zod";
import { ToolRefusal, type ClassAndFacts, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { MonitorMapping } from "../features/intake/uptime";
import { ulidSchema } from "../shared/ids";
import { parseInput, requireOperatorAction, standard } from "./catalogue-schema";
import { evidenceDigest } from "./draft-evidence";
import { schema } from "./incident-inputs";
import { withReadEffect } from "./read-effect";
import { mappingSource, saveMappings, validDestinations, type MappingSource } from "./uptime-monitors.repository";

const revision = z.string().regex(/^[a-f0-9]{64}$/);
const cursor = z.strictObject({ revision, offset: z.number().int().positive() });
const list = z.strictObject({ source_id: ulidSchema, cursor: cursor.optional(), limit: z.number().int().min(1).max(200).optional() });
const monitor = z.string().min(1).max(200).refine(id => id === id.trim());
const change = z.strictObject({
  monitor_id: monitor,
  component_id: ulidSchema.nullable().describe("Set this component ID, or explicitly pass null to remove this monitor."),
});
const patch = z.strictObject({
  source_id: ulidSchema, revision,
  changes: z.array(change).min(1).max(200).refine(rows => new Set(rows.map(row => row.monitor_id)).size === rows.length),
});
const receipt = z.strictObject({ source_id: ulidSchema, revision, total: z.number().int().nonnegative() });

const version = (source: MappingSource) => evidenceDigest(JSON.stringify([source.id, source.name, source.updatedAt, source.mappings]));
export const requireSource = (ctx: ToolContext) => requireOperatorAction(ctx, "POST", "intake/sources");

function listInput(args: Record<string, unknown>, ctx: ToolContext) {
  requireOperatorAction(ctx, "GET", "intake/sources");
  return parseInput(list, args);
}

async function current(db: D1Database, id: string, expected?: string) {
  const source = await mappingSource(db, id);
  if (!source) throw new ToolRefusal("not_found", "No Uptime source has that id.");
  const revision = await version(source);
  if (expected !== undefined && expected !== revision) throw new ToolRefusal("revision_conflict");
  const rows: MonitorMapping[] = JSON.parse(source.mappings);
  return { source, revision, rows };
}

function currentForPatch(ctx: ToolContext, input: z.infer<typeof patch>) {
  requireSource(ctx);
  return current(ctx.db, input.source_id, input.revision);
}

function destinations(input: z.infer<typeof patch>) {
  return [...new Set(input.changes.map(row => row.component_id).filter(id => id !== null))];
}

export function uptimeMappingTools(live: ClassAndFacts[]): ToolDefinition[] {
  return [
    withReadEffect({
      name: "lamp.alerts.list_uptime_mappings", title: "List one Uptime source’s mappings",
      description: "Read private monitor and component IDs and the revision for one Uptime source by source_id. Requires native alert source read access. Pass next_cursor as cursor until null. Restart on revision_conflict.",
      scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["INTAKE-008"], untrusted: true,
      inputSchema: schema(list),
      outputSchema: z.toJSONSchema(receipt.extend({
        monitor_mappings: z.array(z.strictObject({ monitor_id: monitor, component_id: ulidSchema })), next_cursor: cursor.nullable(),
      })),
      target(args, ctx) {
        return { kind: "alert-source", id: listInput(args, ctx).source_id };
      },
      classify(args, ctx) {
        listInput(args, ctx);
        return [standard];
      },
      async run(args, ctx) {
        const { source_id, cursor, limit = 100 } = listInput(args, ctx);
        const { rows, revision } = await current(ctx.db, source_id, cursor?.revision);
        const start = cursor?.offset ?? 0;
        if (cursor && start >= rows.length) throw new ToolRefusal("invalid_arguments");
        const monitor_mappings = rows.slice(start, start + limit).map(row => ({ monitor_id: row.monitorId, component_id: row.componentId }));
        const offset = start + monitor_mappings.length;
        return { result: { source_id, revision, total: rows.length, monitor_mappings, next_cursor: offset < rows.length ? { revision, offset } : null } };
      },
    }),
    {
      name: "lamp.alerts.patch_uptime_monitors", title: "Change selected Uptime monitor mappings",
      description: "Use the revision from lamp.alerts.list_uptime_mappings or the last patch. Set up to 200 distinct monitor IDs per call. A null component_id removes just that mapping. Omitted monitors stay unchanged. Owner or admin only.",
      scope: "lamp:publish", readOnly: false, classes: ["live"], clauses: ["INTAKE-008"],
      inputSchema: schema(patch), outputSchema: z.toJSONSchema(receipt),
      target(args, ctx) {
        requireSource(ctx);
        return { kind: "alert-source", id: parseInput(ulidSchema, args.source_id) };
      },
      async classify(args, ctx, completed) {
        requireSource(ctx);
        // A successful patch consumed its own revision. Replay only the door’s original receipt.
        if (completed) return [...completed];
        const input = parseInput(patch, args);
        await currentForPatch(ctx, input);
        if (!await validDestinations(ctx.db, destinations(input))) throw new ToolRefusal("not_found", "A selected component is missing.");
        return live;
      },
      async summary(args, ctx) {
        const input = parseInput(patch, args);
        const { source, rows } = await currentForPatch(ctx, input);
        const prior = new Map(rows.map(row => [row.monitorId, row.componentId]));
        const items = input.changes.map(({ monitor_id, component_id }) =>
          `${JSON.stringify(monitor_id)}: ${prior.get(monitor_id) ?? "unmapped"} → ${component_id ?? "remove"}`);
        return { target: { id: source.id, name: source.name }, items: [`Revision ${input.revision}`, ...items] };
      },
      async run(args, ctx) {
        const input = parseInput(patch, args);
        const { source, rows } = await currentForPatch(ctx, input);
        const byId = new Map(rows.map(row => [row.monitorId, row]));
        if (byId.size !== rows.length) throw new ToolRefusal("ambiguous_monitor_mapping");
        for (const { monitor_id: monitorId, component_id: componentId } of input.changes) {
          if (componentId === null) byId.delete(monitorId);
          else byId.set(monitorId, { monitorId, componentId });
        }
        const saved = await saveMappings(ctx.db, ctx.person.id, source, JSON.stringify([...byId.values()]), destinations(input));
        if (!saved) throw new ToolRefusal("revision_conflict");
        return { result: { source_id: saved.id, revision: await version(saved), total: byId.size } };
      },
    },
  ];
}
