import { z } from "zod";
import { ToolRefusal, type JsonSchemaObject, type ToolContext, type ToolDefinition } from "../../../modules/agent-door/index.ts";
import type { SubscriberSilence } from "../features/subscriber-silence/repository";
import type { SubscriberSilenceService } from "../features/subscriber-silence/service";
import { customerVisibleClasses, emptyInput, parseInput, requireOperatorAction, standard } from "./catalogue-schema.ts";
import { withReadEffect } from "./read-effect.ts";

const waiting = z.number().int().nonnegative();
const state = z.strictObject({
  silent: z.boolean().describe("True while Lamp sends nothing to subscribers on any channel."),
  since: z.string().nullable(),
  waiting: waiting.describe("Messages that wait. While the switch is on they stay put; turning it off settles them unsent."),
});
const input = z.strictObject({ silent: z.boolean().describe("true sends nothing to subscribers. false lets Lamp send again, from the next notice on.") });

/** The owner's switch "Send nothing to subscribers": an agent reads it, and asks the owner to change it. */
export function subscriberSilenceTools(silence: SubscriberSilenceService): ToolDefinition[] {
  const before = new WeakMap<Record<string, unknown>, SubscriberSilence>();
  const requireChange = (ctx: ToolContext) => requireOperatorAction(ctx, "PATCH", "subscriber-silence");
  return [
    withReadEffect({
      name: "lamp.subscribers.silence", title: "Read whether Lamp sends to subscribers",
      description: "Read the switch “Send nothing to subscribers”: whether it is on, since when, and how many messages wait. Check it before you post on a page whose company uses another status page.",
      scope: "lamp:read", readOnly: true, classes: ["standard"], clauses: ["NOTIFY-001", "AGENT-008"],
      inputSchema: emptyInput, outputSchema: z.toJSONSchema(state),
      classify(_args, ctx) {
        requireOperatorAction(ctx, "GET", "subscriber-silence");
        return [standard];
      },
      async run(_args, ctx) {
        requireOperatorAction(ctx, "GET", "subscriber-silence");
        return { result: await silence.read() };
      },
    }),
    {
      name: "lamp.subscribers.silence.set", title: "Send nothing to subscribers, or send again",
      description: "Ask the owner to turn “Send nothing to subscribers” on or off. While it is on, no email, webhook, text, Slack, Teams or social message leaves for a subscriber, nobody can subscribe, and the public page says so. The owner’s own alerts go on. Turning it off sends nothing that waited: never_sent says how many messages will never go.",
      scope: "lamp:publish", readOnly: false, classes: ["external", "live"], clauses: ["NOTIFY-001", "AGENT-008"],
      inputSchema: z.toJSONSchema(input) as JsonSchemaObject,
      outputSchema: z.toJSONSchema(state.extend({ never_sent: waiting.describe("Messages that waited and were settled unsent by this call.") })),
      target(_args, ctx) {
        requireChange(ctx);
        return { kind: "settings", id: "subscriber-silence" };
      },
      async classify(args, ctx, completed) {
        requireChange(ctx);
        if (completed) return [...completed];
        parseInput(input, args);
        before.set(args, await silence.read());
        return customerVisibleClasses(0);
      },
      summary(args, ctx) {
        requireChange(ctx);
        const { silent } = parseInput(input, args);
        const current = before.get(args);
        if (!current) throw new ToolRefusal("publication_plan_missing");
        return {
          target: { id: "subscriber-silence", name: "Send nothing to subscribers" },
          items: silent
            ? ["Send nothing to subscribers on any channel until you turn this off", "The public page says that no updates are sent, and nobody can subscribe", "Your own alerts go on"]
            : ["Send to subscribers again, from the next notice on", `${current.waiting} waiting ${current.waiting === 1 ? "message" : "messages"} will never go`],
          recipients: ["Public status page"],
        };
      },
      async run(args, ctx) {
        requireChange(ctx);
        const changed = await silence.set(parseInput(input, args).silent, ctx.person.id);
        if (!changed) throw new ToolRefusal("native_permission_required");
        const { neverSent, ...current } = changed;
        return { result: { ...current, never_sent: neverSent } };
      },
    },
  ];
}
