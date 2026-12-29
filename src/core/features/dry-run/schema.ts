import { z } from "zod";
import { COMPONENT_STATES, INCIDENT_LIFECYCLES } from "../../shared/domain";
import { INCIDENT_CLAIM_STATES } from "../../shared/incident-component-changes";
import { ulidSchema } from "../../shared/ids";
import type { SubscriberChannel } from "../subscribers/limits";

/** The replay's work grows with events times groups. These keep one run well inside a Worker's CPU limit. */
export const dryRunLimits = { events: 100, updates: 500, groups: 100, days: 92 } as const;
export const lampChannels = ["email", "webhook", "slack", "teams", "sms"] as const satisfies readonly SubscriberChannel[];
const INCIDENT_NOTICES = [...INCIDENT_LIFECYCLES, "Report"] as const;
export const MAINTENANCE_NOTICES = ["Scheduled", "Rescheduled", "Reminder", "Started", "Update", "Completed", "Cancelled"] as const;

const instant = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString());
const name = z.string().trim().min(1).max(250);
const channel = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/);
const quantity = z.number().int().min(0).max(100_000);
const reached = z.array(z.strictObject({ channel, count: quantity })).max(10)
  .refine(rows => new Set(rows.map(row => row.channel)).size === rows.length, "A channel may appear only once.");

const update = z.strictObject({
  at: instant.describe("When the old page published it, with its offset."),
  status: z.enum([...INCIDENT_NOTICES, ...MAINTENANCE_NOTICES])
    .describe("Investigating, Identified, Monitoring, Resolved, or Report for its post-incident report, for an incident. The rest are for maintenance."),
  components: z.array(z.strictObject({ name, state: z.enum(INCIDENT_CLAIM_STATES) })).max(100).optional()
    .describe("Incidents only: component states this update changed. Components left out keep theirs."),
  starts_at: instant.optional().describe("Rescheduled only: the new start. Where the history lost an earlier window, leave both times out of every Rescheduled and give the event the final window."),
  ends_at: instant.optional().describe("Rescheduled only: the new end."),
  shown_at: instant.optional().describe("Incidents only: the earlier time the old page put on this update, when it was dated back."),
  characters: z.number().int().min(0).max(100_000).optional().describe("How long the message was, never its words. Lamp refuses longer ones than its fields hold."),
  notified: z.boolean().optional().describe("Whether the old page selected notifications. False models a quiet incident update. If unknown, leave it out and the replay assumes page channels were selected."),
  reached: reached.optional().describe("The old page’s counts for this notice by channel. Give zero only if recorded. Omitted channels are unknown. Without this field Lamp estimates counts from page subscription groups."),
});

const event = z.strictObject({
  id: name.optional().describe("The old page's own ID, so that no event counts twice."),
  title: name,
  kind: z.enum(["incident", "maintenance"]),
  components: z.array(z.strictObject({ name, state: z.enum(INCIDENT_CLAIM_STATES).optional() })).max(100)
    .describe("Component names, or Lamp component IDs. An incident also gives each one's first state."),
  starts_at: instant.optional().describe("Maintenance only: the planned start."),
  ends_at: instant.optional().describe("Maintenance only: the planned end."),
  auto_start: z.boolean().optional().describe("Maintenance only: whether it started by itself at the planned time. Left out, Lamp's own default counts."),
  auto_complete: z.boolean().optional().describe("Maintenance only: whether it completed by itself at the planned end. Left out, Lamp's own default counts."),
  closed_at: instant.optional().describe("Incidents only: when the old page closed it without publishing Resolved."),
  updates: z.array(update).min(1).max(100),
}).superRefine((row, context) => {
  const incident = row.kind === "incident";
  const fail = (message: string) => context.addIssue({ code: "custom", message });
  if (incident && row.components.some(component => !component.state)) fail("An incident gives each component's state.");
  if (!incident && (!row.starts_at || !row.ends_at || row.ends_at <= row.starts_at)) fail("Maintenance gives a planned start and a later end.");
  for (const entry of row.updates) {
    if (entry.shown_at && (!incident || entry.shown_at > entry.at)) fail("Only an incident update is dated back, and shown_at is not after at.");
    if ((INCIDENT_NOTICES as readonly string[]).includes(entry.status) !== incident) fail(`${entry.status} does not belong to ${row.kind}.`);
  }
  if (row.closed_at && (!incident || row.updates.some(entry => entry.status === "Resolved"))) fail("closed_at is for an incident without a Resolved update.");
  const moves = row.updates.filter(entry => entry.status === "Rescheduled"), timed = moves.filter(entry => entry.starts_at && entry.ends_at);
  if (timed.length ? timed.length < moves.length : moves.some(entry => entry.starts_at || entry.ends_at || entry.at >= row.ends_at!)) {
    fail("Every Rescheduled gives the new start and end. If the history lost them, none does, all come before the end, and the event gives the final window.");
  }
});

export const subscriberGroup = z.strictObject({
  channel: channel.describe("email, sms, webhook, slack, teams, or the old page's own name for another channel."),
  count: quantity.min(1),
  components: z.array(name).min(1).max(100).optional().describe("Only these components. Left out, the group follows everything."),
  since: instant.optional().describe("When they subscribed, if that was within the period. Left out, they were there all along."),
  until: instant.optional().describe("When they left, if that was within the period."),
}).refine(({ since, until }) => !since || !until || since < until, "A group leaves after it subscribes.");

export const dryRunInput = z.strictObject({
  period: z.strictObject({ from: instant, to: instant })
    .refine(({ from, to }) => from < to && Date.parse(to) - Date.parse(from) <= dryRunLimits.days * 86_400_000, `The period ends after it starts and covers at most ${dryRunLimits.days} days.`)
    .describe("Counts events with an update at or after from and before to."),
  events: z.array(event).max(dryRunLimits.events)
    .refine(rows => rows.reduce((total, row) => total + row.updates.length, 0) <= dryRunLimits.updates, `Give at most ${dryRunLimits.updates} updates.`)
    .superRefine((rows, context) => {
      const seen = new Set<string>();
      for (const [index, { id, kind, title, updates }] of rows.entries()) {
        const same = id === undefined ? JSON.stringify([kind, title, updates[0]?.at]) : id;
        if (seen.has(same)) context.addIssue({ code: "custom", path: [index], message: id === undefined ? "This event is given twice. Give it once, or give each its own id." : `The id ${id} is given twice. Give each event once, with all its updates.` });
        seen.add(same);
      }
    }).optional()
    .describe("The old page’s notices. Leave out to use retained imported history only. The replay cannot observe off-page messages or identify linked corrections."),
  subscribers: z.array(subscriberGroup).max(dryRunLimits.groups)
    .refine(rows => rows.reduce((total, row) => total + row.count, 0) <= 100_000, "Give at most 100,000 subscribers.").optional()
    .describe("Count page subscriptions by channel and component choices, without addresses or direct incident follows. Leave out to model Lamp’s current active page subscriptions throughout."),
});

export type DryRunInput = z.output<typeof dryRunInput>;
export type OldEvent = z.output<typeof event>;
export type OldUpdate = z.output<typeof update>;
export type Verdict = z.infer<typeof verdict>;

const better = z.enum(["old", "new", "same"]).describe("Compares page behavior only. Recipient overlap and delivery are unknown.");
/** Lamp's own cases can also end with nobody able to tell. The shared answer has no such word, so its headline names them. */
const verdict = z.enum([...better.options, "unknown"]);
const measure = z.strictObject({ label: z.string(), old: z.string(), new: z.string(), better: better.nullable() });
const example = z.strictObject({
  at: z.string(), title: z.string(), old: z.string(), new: z.string(), better, note: z.string().optional(), url: z.string().optional(),
});

/** The answer's names are shared with other tools that compare an old service with a new one. */
export const dryRunAnswer = z.strictObject({
  basis: z.enum(["replay", "side_by_side"]),
  period: z.strictObject({ from: z.string(), to: z.string() }),
  ran_at: z.string(),
  cases: z.number().int().nonnegative(),
  headline: z.string(),
  measures: z.array(measure).max(8),
  examples: z.array(example).max(12),
  not_compared: z.array(z.string()).max(6),
  url: z.string().describe("The page in Lamp with every case."),
});
export type DryRunAnswer = z.infer<typeof dryRunAnswer>;

const count = z.strictObject({ channel: z.string(), count: z.number().int().nonnegative() });
const side = z.strictObject({ at: z.string(), status: z.string(), reached: z.array(count) });
export type OldSide = z.infer<typeof oldSide>;
export type LampSide = z.infer<typeof lampSide>;
const oldSide = side.extend({ notified: z.boolean().nullable(), estimated: z.boolean() });
const lampSide = side.extend({
  messages: z.number().int().nonnegative(), page: z.enum(COMPONENT_STATES),
  components: z.array(z.strictObject({ name: z.string(), state: z.enum(COMPONENT_STATES) })),
});
export const dryRunCase = z.strictObject({
  number: z.number().int().positive(), title: z.string(), kind: z.enum(["incident", "maintenance"]), at: z.string(),
  components: z.array(z.strictObject({ name: z.string(), known: z.boolean() })),
  visible: z.boolean(), refused: z.string().nullable(),
  rows: z.array(z.strictObject({ old: oldSide.nullable(), lamp: lampSide.nullable() })),
  better: verdict, notes: z.array(z.string()),
});
export type DryRunCase = z.infer<typeof dryRunCase>;
export type DryRunRow = DryRunCase["rows"][number];
export type ChannelCount = z.infer<typeof count>;

const scope = z.strictObject({
  history: z.enum(["supplied", "imported"]), subscriptions: z.enum(["supplied", "current"]),
  paused: z.boolean(), groupChannels: z.array(channel), disconnected: z.array(z.enum(lampChannels)),
});
export type DryRunScope = z.infer<typeof scope>;
export const dryRunReport = z.strictObject({ id: ulidSchema, timezone: z.string(), answer: dryRunAnswer, cases: z.array(dryRunCase), scope: scope.nullable() });
export type DryRunReport = z.infer<typeof dryRunReport>;

/** Earlier reports saved inferred recipient differences and no replay scope. */
export const legacyDryRunReport = dryRunReport.omit({ scope: true }).extend({
  cases: z.array(dryRunCase.extend({
    rows: z.array(z.strictObject({ old: oldSide.nullable(), lamp: lampSide.nullable(), missed: z.array(count), extra: z.array(count) })),
  })),
});
