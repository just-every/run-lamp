import { z } from "zod";
import { ToolRefusal, type ClassAndFacts, type JsonSchemaObject, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { ComponentsService } from "../features/components/service.ts";
import type { IntakeService } from "../features/intake/service.ts";
import { ulidSchema } from "../shared/ids.ts";
import { freeName } from "../features/intake/ui/tools.ts";
import { parseInput } from "./catalogue-schema.ts";
import { mappingSource, saveMappings } from "./uptime-monitors.repository";
import { requireSource, uptimeMappingTools } from "./uptime-mappings";
import { refusal } from "./refusals";

// The two set-up steps of Settings › Connected tools › Uptime, for the Business agent of an owner or admin (the same
// people who may make or change an alert source in the console): make the address Uptime posts to, and pick each
// Uptime monitor's component. The agent makes the address key (32 random bytes, base64url) and keeps it, so Lamp never
// returns or stores it in plain text: the Uptime address is `address_base` + "/" + key.
const key = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const mappings = z.array(z.strictObject({ monitor_id: z.string().trim().min(1).max(200), component_id: ulidSchema })).max(200)
  .refine(rows => new Set(rows.map(row => row.monitor_id)).size === rows.length, "Map each Uptime monitor only once.");
const connect = z.strictObject({ key, name: z.string().trim().min(1).max(120).optional(), monitor_mappings: mappings.optional() });
const map = z.strictObject({ source_id: ulidSchema, monitor_mappings: mappings });
const output = z.strictObject({ source_id: z.string(), name: z.string(), address_base: z.string(), monitor_mappings: z.array(z.strictObject({ monitor_id: z.string(), component_id: z.string() })) });
// The preset fills its own JSON paths, as the console form leaves them empty.
const presetPaths = { deduplicationPath: "", titlePath: "", statePath: "" };
const live: ClassAndFacts[] = [{ class: "live", facts: { measure: 1, service: "lamp-alert-intake" } }];

type Mapping = z.infer<typeof mappings>[number];
type Source = Awaited<ReturnType<IntakeService["listSources"]>>[number];

export function uptimeJoinTools(intake: IntakeService, components: ComponentsService): ToolDefinition[] {
  const known = async (rows: Mapping[] = []) => {
    for (const row of rows) if (!await components.get(row.component_id)) throw refusal("not_found", { reason: `Component ${row.component_id} is not on this page.` });
    return rows.map(row => ({ monitorId: row.monitor_id, componentId: row.component_id }));
  };
  const uptimeSource = async (id: string) => {
    const source = (await intake.listSources()).find(row => row.id === id);
    if (!source || source.preset !== "uptime") throw refusal("not_found", { reason: "No Uptime source has that id." });
    return source;
  };
  const view = (source: Source, ctx: ToolContext) => ({
    source_id: source.id, name: source.name, address_base: `${ctx.origin}${source.endpointPath}`,
    monitor_mappings: (source.monitorMappings ?? []).map(row => ({ monitor_id: row.monitorId, component_id: row.componentId })),
  });
  const saved = async (work: Promise<Source>) => {
    try { return await work; } catch (cause) {
      if (cause instanceof ToolRefusal) throw cause;
      throw refusal("invalid_arguments", { reason: cause instanceof Error ? cause.message : "The Uptime source could not be saved." });
    }
  };
  return [
    ...uptimeMappingTools(live),
    {
      name: "lamp.alerts.connect_uptime", title: "Connect Uptime",
      description: "Make the address Uptime posts its alerts to, as Settings › Connected tools › Uptime does, and optionally pick each Uptime monitor's component. The agent makes the key (32 random bytes, base64url) and keeps it; the Uptime address is address_base, a slash and the key. It is on the app's hostname, so it stays when the status page's hostname moves. Owner or admin only. Alerts open private drafts only. Find them with lamp.incidents.drafts.",
      scope: "lamp:publish", readOnly: false, classes: ["live"], clauses: ["INTAKE-006"],
      inputSchema: z.toJSONSchema(connect) as JsonSchemaObject, outputSchema: z.toJSONSchema(output),
      async classify(args, ctx) {
        requireSource(ctx);
        await known(parseInput(connect, args).monitor_mappings);
        return live;
      },
      async summary(args, ctx) {
        requireSource(ctx);
        const input = parseInput(connect, args);
        return { target: { name: input.name ?? "Uptime" }, items: ["Make the Uptime alert address", `${input.monitor_mappings?.length ?? 0} monitor picks`] };
      },
      async run(args, ctx) {
        requireSource(ctx);
        const input = parseInput(connect, args);
        // Without a name the source is named as the console names it: "Uptime", then "Uptime 2" and on.
        const name = input.name ?? freeName("Uptime", (await intake.listSources()).map(row => row.name));
        const source = await saved(intake.saveSource({ ...presetPaths, name, preset: "uptime", credentialKind: "bearer-token", bearerToken: input.key, monitorMappings: await known(input.monitor_mappings) }, ctx.person.id));
        return { result: view(source, ctx) };
      },
    },
    {
      name: "lamp.alerts.map_uptime_monitors", title: "Pick Uptime monitors' components",
      description: "Replace all mappings on one Uptime source. Omitted monitors stop routing. For incremental changes use lamp.alerts.patch_uptime_monitors. Owner or admin only.",
      scope: "lamp:publish", readOnly: false, classes: ["live"], clauses: ["INTAKE-006"],
      inputSchema: z.toJSONSchema(map) as JsonSchemaObject, outputSchema: z.toJSONSchema(output),
      async target(args, ctx) {
        requireSource(ctx);
        return { kind: "alert-source", id: (await uptimeSource(parseInput(map, args).source_id)).id };
      },
      async classify(args, ctx) {
        requireSource(ctx);
        const input = parseInput(map, args);
        await uptimeSource(input.source_id);
        await known(input.monitor_mappings);
        return live;
      },
      async summary(args, ctx) {
        requireSource(ctx);
        const input = parseInput(map, args);
        const source = await uptimeSource(input.source_id);
        return { target: { id: source.id, name: source.name }, items: input.monitor_mappings.map(row => `${row.monitor_id} → ${row.component_id}`) };
      },
      async run(args, ctx) {
        requireSource(ctx);
        const input = parseInput(map, args);
        const source = await uptimeSource(input.source_id);
        // The legacy tool explicitly replaces the entire list, even above the form limit.
        const prior = await mappingSource(ctx.db, source.id);
        if (!prior || prior.updatedAt !== source.updatedAt) throw refusal("revision_conflict");
        const monitorMappings = await known(input.monitor_mappings);
        const ids = [...new Set(monitorMappings.map(row => row.componentId))];
        if (!await saveMappings(ctx.db, ctx.person.id, prior, JSON.stringify(monitorMappings), ids)) throw refusal("revision_conflict");
        return { result: view({ ...source, monitorMappings }, ctx) };
      },
    },
  ];
}
