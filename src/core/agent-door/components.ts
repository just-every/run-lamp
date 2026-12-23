import { z } from "zod";
import { ToolRefusal, type JsonSchemaObject, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import { StandingClaimRevisionConflict, type ComponentsService, type ComponentView } from "../features/components/service.ts";
import { COMPONENT_STATES } from "../shared/domain.ts";
import { ulidSchema } from "../shared/ids.ts";
import { componentCreateSchema } from "../shared/schemas.ts";
import { audienceCeiling, audienceSummary, currentNoticeRecipients } from "./audience.repository.ts";
import { customerVisibleClasses, emptyInput, parseInput, requireOperatorAction, standard } from "./catalogue-schema.ts";
import { withReadEffect } from "./read-effect.ts";

const state = z.enum(COMPONENT_STATES);
const prepareInput = componentCreateSchema.pick({ name: true }).extend({
  description: componentCreateSchema.shape.description.optional(),
});
const preparedComponent = z.strictObject({ id: ulidSchema, name: z.string(), internal: z.literal(true), revision: z.string(), note: z.string() });
const edit = z.strictObject({
  id: ulidSchema, revision: z.string().min(1).max(512),
  name: componentCreateSchema.shape.name.optional().describe("The name customers read on the status page."),
  description: componentCreateSchema.shape.description.optional(),
  internal: z.boolean().optional().describe("false shows the component on the public page. true hides it."),
}).refine(args => args.name !== undefined || args.description !== undefined || args.internal !== undefined,
  "Provide a name, a description or internal.");
const change = z.strictObject({ id: ulidSchema, state: state.nullable(), revision: z.string().min(1).max(512) });
const component = z.strictObject({ id: z.string(), name: z.string(), internal: z.boolean(), state, standing_claim: state.nullable(), revision: z.string() });

const hiddenNote = "This component is hidden. Customers cannot see it, or an incident that affects only hidden components. To show it, call lamp.components.edit with this id and revision, and internal false.";

const group = z.strictObject({ id: z.string(), name: z.string(), display_order: z.number() });
const listedComponent = component.extend({
  group_id: z.string().nullable(), group_name: z.string().nullable(), display_order: z.number(), page_order: z.number().nullable(),
});

function record(component: ComponentView, revision: string) {
  return { id: component.id, name: component.name, internal: component.internal, state: component.publicState, standing_claim: component.standingClaimState, revision };
}

export function componentTools(components: ComponentsService): ToolDefinition[] {
  const plans = new WeakMap<Record<string, unknown>, { item: ComponentView; recipientLimit: number }>();
  const edits = new WeakMap<Record<string, unknown>, ComponentView>();
  const lists = new WeakMap<Record<string, unknown>, { components: z.infer<typeof listedComponent>[]; groups: z.infer<typeof group>[] }>();
  const requirePrepare = (ctx: ToolContext) => requireOperatorAction(ctx, "POST", "components");
  const requireEdit = (ctx: ToolContext) => requireOperatorAction(ctx, "PUT", "components/component");
  const requireChange = (ctx: ToolContext) => requireOperatorAction(ctx, "PUT", "components/component/standing-claim");
  const resolved = async (id: string) => {
    const item = await components.get(id);
    if (!item) throw new ToolRefusal("not_found");
    return item;
  };
  return [
    withReadEffect({
      name: "lamp.components.list", title: "List components", description: "Read component groups, order, visibility, states, standing claims and revisions.",
      scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["COMP-001", "COMP-002", "COMP-005", "COMP-006"],
      inputSchema: emptyInput, outputSchema: z.toJSONSchema(z.strictObject({ components: z.array(listedComponent), groups: z.array(group) })), untrusted: true,
      async classify(args, ctx) {
        requireOperatorAction(ctx, "GET", "components");
        const revisions = await components.standingClaimRevisions();
        const listed = (await components.list()).map(item => {
          const revision = revisions.get(item.id);
          if (revision === undefined) throw new ToolRefusal("revision_conflict");
          return { ...record(item, revision), group_id: item.groupId, group_name: item.groupName,
            display_order: item.displayOrder, page_order: item.pageOrder };
        });
        const groups = (await components.listGroups()).map(({ id, name, displayOrder }) => ({ id, name, display_order: displayOrder }));
        lists.set(args, { components: listed, groups });
        return [{ class: "standard", facts: { measure: listed.length } }];
      },
      async run(args, ctx) {
        requireOperatorAction(ctx, "GET", "components");
        const listed = lists.get(args);
        if (!listed) throw new ToolRefusal("read_plan_missing");
        return { result: listed };
      },
    }),
    {
      name: "lamp.components.prepare", title: "Prepare a hidden component",
      description: "Create a hidden component for a discovered service and return its ID for Uptime monitor mapping. Show it later with lamp.components.edit. Owner or admin sponsorship is required. Use the same idempotency key when retrying.",
      scope: "lamp:draft", readOnly: false, classes: ["standard"], clauses: ["COMP-005", "AGENT-008"],
      inputSchema: z.toJSONSchema(prepareInput) as JsonSchemaObject, outputSchema: z.toJSONSchema(preparedComponent), untrusted: true,
      classify(_args, ctx) {
        requirePrepare(ctx);
        return [standard];
      },
      summary(args, ctx) {
        requirePrepare(ctx);
        const { name } = parseInput(prepareInput, args);
        return { target: { name }, items: ["Create a hidden component"] };
      },
      async run(args, ctx) {
        requirePrepare(ctx);
        const { name, description } = parseInput(prepareInput, args);
        const displayOrder = (await components.list()).reduce((next, item) => Math.max(next, item.displayOrder + 1), 0);
        const created = await components.create({
          name, description: description ?? "", groupId: null, internal: true, displayOrder, note: "",
        }, ctx.person.id);
        const revision = (await components.standingClaimRevisions(created.id)).get(created.id);
        if (revision === undefined) throw new ToolRefusal("not_found");
        return { result: { id: created.id, name: created.name, internal: created.internal, revision, note: hiddenNote } };
      },
    },
    {
      name: "lamp.components.edit", title: "Rename, describe, show or hide a component",
      description: "Change what customers read about one component, at the revision from lamp.components.list. Set internal to false to show a hidden component on the public page. Fields left out stay as they are. Its monitors, history and subscribers are kept, and nobody is notified. Owner or admin only.",
      scope: "lamp:publish", readOnly: false, classes: ["standard", "external", "live"], clauses: ["COMP-002", "COMP-005", "AGENT-008"],
      inputSchema: z.toJSONSchema(edit) as JsonSchemaObject, outputSchema: z.toJSONSchema(component), untrusted: true,
      async target(args, ctx) {
        requireEdit(ctx);
        return { kind: "component", id: (await resolved(parseInput(edit, args).id)).id };
      },
      async classify(args, ctx, completed) {
        requireEdit(ctx);
        if (completed) return [...completed];
        const { id, revision, internal } = parseInput(edit, args);
        if ((await components.standingClaimRevisions(id)).get(id) !== revision) throw new ToolRefusal("revision_conflict");
        const item = await resolved(id);
        edits.set(args, item);
        return item.internal && internal !== false ? [standard] : customerVisibleClasses(0);
      },
      summary(args, ctx) {
        requireEdit(ctx);
        const { id, name, description, internal } = parseInput(edit, args);
        const item = edits.get(args);
        if (!item) throw new ToolRefusal("publication_plan_missing");
        const shown = !(internal ?? item.internal);
        return {
          target: { id, name: item.name },
          items: [
            ...(name !== undefined && name !== item.name ? [`New name: ${name}`] : []),
            ...(description !== undefined && description !== item.description ? [`New description: ${description || "none"}`] : []),
            ...(shown === !item.internal ? [] : shown ? [
              `Show on the public page as ${name ?? item.name}${description ?? item.description ? `: ${description ?? item.description}` : ""}`,
              `Shown as ${item.publicState}, with any incident already published on it`,
              ...(item.note ? [item.note] : []),
            ] : ["Hide from the public page, with any incident that affects only hidden components"]),
          ],
          recipients: shown || !item.internal ? ["Public status page"] : [],
        };
      },
      async run(args, ctx) {
        requireEdit(ctx);
        const { id, revision, name, description, internal } = parseInput(edit, args);
        const item = edits.get(args);
        if (!item) throw new ToolRefusal("publication_plan_missing");
        const updated = await components.update(id, {
          groupId: item.groupId, note: item.note, name: name ?? item.name,
          description: description ?? item.description, internal: internal ?? item.internal,
        }, { revision, operatorId: ctx.person.id });
        if (!updated) throw new ToolRefusal("revision_conflict");
        const current = (await components.standingClaimRevisions(id)).get(id);
        if (current === undefined) throw new ToolRefusal("not_found");
        return { result: record(updated, current) };
      },
    },
    {
      name: "lamp.components.set", title: "Set a standing component claim", description: "Set or clear the operator's standing claim without replacing incident and maintenance claims.",
      scope: "lamp:publish", readOnly: false, classes: ["standard", "external", "live"], clauses: ["COMP-003", "COMP-005", "COMP-006"],
      inputSchema: z.toJSONSchema(change) as JsonSchemaObject, outputSchema: z.toJSONSchema(component), untrusted: true,
      async target(args, ctx) {
        requireChange(ctx);
        return { kind: "component", id: (await resolved(parseInput(change, args).id)).id };
      },
      async classify(args, ctx, completed) {
        requireChange(ctx);
        if (completed) return [...completed];
        const { id, revision } = parseInput(change, args);
        if ((await components.standingClaimRevisions(id)).get(id) !== revision) throw new ToolRefusal("revision_conflict");
        const item = await resolved(id);
        const recipientLimit = item.internal ? 0 : audienceCeiling(await currentNoticeRecipients(ctx.db, [id], "components"));
        plans.set(args, { item, recipientLimit });
        return item.internal ? [standard] : customerVisibleClasses(recipientLimit);
      },
      async summary(args, ctx) {
        requireChange(ctx);
        const { id, state } = parseInput(change, args);
        const plan = plans.get(args);
        if (!plan) throw new ToolRefusal("publication_plan_missing");
        return {
          target: { id, name: plan.item.name }, items: [state ?? "Clear the standing claim"],
          recipients: plan.item.internal ? [] : ["Public status page", audienceSummary(plan.recipientLimit)],
        };
      },
      async run(args, ctx) {
        requireChange(ctx);
        const { id, state, revision } = parseInput(change, args);
        const plan = plans.get(args);
        if (!plan) throw new ToolRefusal("publication_plan_missing");
        try {
          const updated = await components.setStandingClaim(id, state, ctx.person.id, { revision, recipientLimit: plan.recipientLimit });
          if (!updated) throw new ToolRefusal("not_found");
          const current = (await components.standingClaimRevisions(id)).get(id);
          if (current === undefined) throw new ToolRefusal("not_found");
          return { result: record(updated, current) };
        } catch (cause) {
          if (cause instanceof StandingClaimRevisionConflict) throw new ToolRefusal("revision_conflict");
          if (cause instanceof Error && /malformed JSON/i.test(cause.message)) throw new ToolRefusal("recipient_scope_changed");
          throw cause;
        }
      },
    },
  ];
}
