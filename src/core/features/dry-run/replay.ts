import { lampServerExtensions } from "../../../ext/index.server";
import { createServerExtensionMount } from "../../app/extensions/server";
import { noticeStatements } from "../../app/notice-statements";
import { COMPONENT_STATE_SEVERITY, type ComponentState, type IncidentLifecycle } from "../../shared/domain";
import type { IncidentClaimState } from "../../shared/incident-component-changes";
import { createUlid } from "../../shared/ids";
import { createChannelRepository } from "../channels/repository";
import { createChatEventRepository } from "../channels/subscriber-events.repository";
import { createComponentRepository, createComponentsService } from "../components";
import { createIncidentRepository, createIncidentsService } from "../incidents";
import { TEMPLATE_WORDING_FIELDS } from "../incidents/template-fields";
import { createResponderRepository } from "../intake/responder-repository";
import { createMaintenanceRepository, createMaintenanceService } from "../maintenance";
import { createReportRepository, createReportsService } from "../reports";
import { createSmsRepository } from "../sms/repository";
import { createSocialRepository } from "../social/repository";
import { planSubscriberCapacity, type SubscriberChannel } from "../subscribers/limits";
import { byOwner } from "./by-owner";
import type { AudienceGroup, LampCopy, PublishingRule } from "./history.repository";
import { lampChannels, type ChannelCount, type DryRunInput, type DryRunRow, type LampSide, type OldEvent, type OldSide, type OldUpdate } from "./schema";
import { scratchDatabase } from "./scratch-database";
import { createScratchRepository, openScratch, type ReplayedNotice } from "./scratch.repository";

export interface ReplayInput {
  copy: LampCopy; rules: PublishingRule[]; audience: AudienceGroup[]; events: OldEvent[]; period: DryRunInput["period"];
  /** Channels this installation has no account or secret for. The live rules queue for them and nothing leaves. */
  disconnected: SubscriberChannel[];
}
export interface ReplayedCase {
  title: string; kind: OldEvent["kind"]; at: string; components: Array<{ name: string; known: boolean }>;
  visible: boolean; refused: string | null; rows: DryRunRow[];
  /** The last window's start, and when the start last moved. `windowLost`: the history no longer says from when. */
  startsAt?: string; movedAt?: string; windowLost: boolean;
  /** The work got a new end while it ran, and the history no longer says from when. `completes`: Lamp ends it at the planned time. */
  endLost: boolean; completes: boolean;
  wiped: Array<{ component: string; state: ComponentState; title: string }>;
  /** Components in at least the trouble that an alert rule here publishes by itself. */
  watched: string[];
  /** When the old page closed an incident without a word. Lamp has no way to. */
  closedAt?: string;
  /** When the updates went out that the live rules keep quiet: those dated back, and every one of an incident whose first was. */
  datedBack: string[];
  /** When the updates went out of which the history does not say whether the old page told anyone. */
  assumed: string[];
  /** Messages Lamp would have refused at their length. They are replayed in short words, since a person has to shorten them. */
  tooLong: Array<{ status: string; characters: number; limit: number }>;
}
export interface Replay {
  cases: ReplayedCase[]; outside: number; oldAudience: number; lampAudience: number; estimated: boolean;
  /** Subscribers on a channel Lamp has but this installation has not connected. */
  disconnected: ChannelCount[];
  /** Subscribers who chose only components Lamp lacks or hides. They move, and never hear anything. */
  unshown: number;
  /** Updates whose history does not say whether anyone was told. */
  assumed: number;
}

interface Shown { notice: ReplayedNotice; page: ComponentState; states: Map<string, ComponentState> }
interface Attempt {
  event: OldEvent; claims: Array<{ id: string; name: string; state?: IncidentClaimState }>;
  keys: Set<string>; id: string | null; published: number; shown: Shown[]; answers: Map<OldUpdate, Shown>; refused: string | null;
}

const isDatedBack = ({ at, shown_at }: OldUpdate) => shown_at !== undefined && shown_at < at;
/** An incident has a field for the impact and one for details. Maintenance has the impact only. */
const { customerImpact, details } = TEMPLATE_WORDING_FIELDS;
const wordingLimit: Record<OldEvent["kind"], number> = { incident: customerImpact.max + details.max, maintenance: customerImpact.max };
/** A history that does not say counts as told, and the answer says how often that was assumed. */
const wasTold = ({ notified }: OldUpdate) => notified ?? true;
const isAssumed = ({ notified, reached }: OldUpdate) => notified === undefined && !reached;
const hour = 3_600_000;
/** Work that got a new end while it ran, where the history no longer says when it was to end before. */
const lostExtensions = ({ updates, starts_at }: OldEvent) => updates.filter(({ status, ends_at, at }) => status === "Rescheduled" && !ends_at && at >= starts_at!).sort((a, b) => a.at.localeCompare(b.at));
/** The end in force before the nth of them: just after it was published, so that the work still runs then. The report says that this is not known. */
const endBefore = (event: OldEvent, index: number) => {
  const next = lostExtensions(event)[index], final = Date.parse(event.ends_at!);
  return new Date(next ? Math.min(Date.parse(next.at) + hour / 60, final - 1) : final).toISOString();
};
const nothing = async () => {};

function perChannel(entries: Iterable<[string, number]>): ChannelCount[] {
  const totals = new Map<string, number>();
  for (const [channel, count] of entries) totals.set(channel, (totals.get(channel) ?? 0) + count);
  return [...totals].filter(([, count]) => count > 0).map(([channel, count]) => ({ channel, count })).sort((a, b) => a.channel.localeCompare(b.channel));
}

/** The subscriber groups one notice told, with how many people of each. */
type Told = Map<AudienceGroup, number>;
const byChannel = (told: Told) => perChannel([...told].map(([{ channel }, count]) => [channel, count]));
const without = (told: Told, others: Told): Told => new Map([...told].map(([group, count]) => [group, count - (others.get(group) ?? 0)]));

function beyond(left: ChannelCount[], right: ChannelCount[]): ChannelCount[] {
  return left.map(({ channel, count }) => ({ channel, count: count - (right.find(row => row.channel === channel)?.count ?? 0) })).filter(row => row.count > 0);
}

/** Lamp's own refusals are sentences for a person. A database fault is a failed run, never a case result. */
function refusal(cause: unknown) {
  if (!(cause instanceof Error) || /SQLITE|undefined value/.test(cause.message)) throw cause;
  return cause.message;
}

/** Publish the old page's notices through Lamp's own services, against a copy
 * that holds no address, secret or way out. Nothing here receives a live binding. */
export async function replay(storage: DurableObjectStorage, { copy, rules, audience, events, period, disconnected }: ReplayInput): Promise<Replay> {
  openScratch(storage, copy);
  const db = scratchDatabase(storage), scratch = createScratchRepository(db);
  const timeline = events.flatMap(event => event.updates.map(update => ({ event, update }))).sort((a, b) => a.update.at.localeCompare(b.update.at));
  if (!timeline.length) return { cases: [], outside: 0, oldAudience: 0, lampAudience: 0, estimated: false, disconnected: [], unshown: 0, assumed: 0 };
  const silent = (channel: string) => disconnected.some(name => name === channel);

  // Each reading moves on, as it does live, so two writes never share an instant.
  let instant = Date.parse(timeline[0].update.at);
  const clock = () => new Date(instant++).toISOString();
  const moveTo = (at: string) => { instant = Math.max(instant, Date.parse(at)); };
  const before = new Date(instant - 24 * hour).toISOString();

  const extensions = createServerExtensionMount({ policies: lampServerExtensions.policies });
  const components = createComponentsService(createComponentRepository(db), nothing, undefined, clock);
  const statements = noticeStatements(db, {
    responders: createResponderRepository(db), social: createSocialRepository(db), sms: createSmsRepository(db),
    channels: { ...createChannelRepository(db), ...createChatEventRepository(db) },
  }, new Set(extensions.notificationEventsPolicy.channelsForIncidentUpdate()));
  const incidents = createIncidentsService(createIncidentRepository(db), components, nothing, statements, extensions.updateReviewPolicy, nothing, extensions.updateDuePolicy, { clock });
  const maintenance = createMaintenanceService(createMaintenanceRepository(db), components, nothing,
    () => Promise.reject(new Error("A dry run renders no email.")),
    { forMaintenanceNotice: statements.forMaintenanceNotice, textMaintenanceNotice: statements.textMaintenanceNotice, reminderChannelConfigured: channel => !silent(channel) },
    extensions.maintenanceRemindersPolicy, nothing, undefined, nothing, clock);
  const reports = createReportsService(createReportRepository(db), extensions.postmortemDuePolicy, statements, null, null, clock);
  const { author, reviewer } = await scratch.addOperators(before), { autoComplete: completes } = await maintenance.getAutomationDefault();

  const known = await components.list();
  const find = (name: string) => known.find(component => component.id === name) ?? known.find(component => component.name.trim().toLowerCase() === name.trim().toLowerCase());
  const key = (name: string) => find(name)?.id ?? name.trim().toLowerCase();

  // The same limits a real move meets decide who fits.
  const wanted = audience.filter(group => lampChannels.some(channel => channel === group.channel)).flatMap(group => Array.from({ length: group.count }, () => ({ channel: group.channel as SubscriberChannel, group })));
  const { refused: overLimit } = planSubscriberCapacity({ total: 0, email: 0, webhook: 0, slack: 0, teams: 0, sms: 0 }, wanted);
  const placed = new Map<AudienceGroup, number>();
  for (const row of wanted) if (!overLimit.has(row)) placed.set(row.group, (placed.get(row.group) ?? 0) + 1);
  const moved = new Map([...placed.keys()].map(group => [createUlid(), group]));
  const comings = [...moved].flatMap(([id, group]) => [
    { at: group.since ?? before, change: () => scratch.addSubscriber(id, group, [...new Set((group.follows ?? []).flatMap(name => find(name)?.id ?? []))], group.since ?? before) },
    ...(group.until ? [{ at: group.until, change: () => scratch.removeSubscriber(id, group.until!) }] : []),
  ]).sort((a, b) => a.at.localeCompare(b.at));
  const present = ({ since, until }: AudienceGroup, at: string) => (!since || since <= at) && (!until || until > at);
  const follows = new Map(audience.map(group => [group, group.follows && new Set(group.follows.map(key))]));

  const attempts = new Map(events.map((event): [OldEvent, Attempt] => {
    const matched = event.components.flatMap(({ name, state }) => { const component = find(name); return component ? [{ id: component.id, name: component.name, state }] : []; });
    const claims = matched.filter((claim, index) => matched.findIndex(row => row.id === claim.id) === index);
    const keys = new Set([...event.components, ...event.updates.flatMap(update => update.components ?? [])].map(({ name }) => key(name)));
    return [event, { event, claims, keys, id: null, published: 0, shown: [], answers: new Map(), refused: null }];
  }));

  const seen = { incidents: 0, maintenance: 0, reports: new Set<string>() }, reported = timeline.some(({ update }) => update.status === "Report");
  const collect = async () => {
    const updates = await scratch.incidentUpdatesAfter(seen.incidents), notices = await scratch.maintenanceNoticesAfter(seen.maintenance);
    const published = reported ? (await scratch.publishedReports()).filter(({ id }) => !seen.reports.has(id)) : [];
    if (!updates.length && !notices.length && !published.length) return;
    for (const { id } of published) seen.reports.add(id);
    seen.incidents = updates.at(-1)?.position ?? seen.incidents;
    seen.maintenance = notices.at(-1)?.position ?? seen.maintenance;
    const current = await components.list(), visible = current.filter(component => !component.internal);
    const page = extensions.publicSnapshotPolicies.pageStatusRollup(visible.map(component => component.publicState));
    const states = new Map(visible.map(component => [component.id, component.publicState]));
    for (const notice of [...updates, ...notices, ...published]) [...attempts.values()].find(attempt => attempt.id === notice.ownerId)!.shown.push({ notice, page, states });
  };
  let lastTimer = before;
  const runTimers = async (until: string) => {
    const comeAndGo = async (upTo: string) => { while (comings.length && comings[0].at <= upTo) await comings.shift()!.change(); };
    for (let at = await scratch.nextTimer(lastTimer, until); at; at = await scratch.nextTimer(lastTimer, until)) {
      await comeAndGo(at);
      moveTo(at);
      await maintenance.runDue(at);
      lastTimer = at;
      await collect();
    }
    await comeAndGo(until);
    lastTimer = until;
  };

  const publishReport = async ({ id, event }: Attempt, update: OldUpdate) => {
    if (id === null) throw new Error("A report follows an incident that Lamp has shown.");
    if ((await incidents.get(id))!.lifecycle !== "Resolved") throw new Error("Lamp publishes a report only after the incident is resolved.");
    await reports.save(id, { summary: event.title, timeline: event.title, cause: event.title, remediation: event.title }, author);
    await reports.publish(id, author, wasTold(update) ? ["email", "webhook", "sms"] : []);
  };
  const publishIncident = async (attempt: Attempt, update: OldUpdate) => {
    if (update.status === "Report") return publishReport(attempt, update);
    const { event, claims } = attempt, lifecycle = update.status as IncidentLifecycle;
    const wording = {
      lifecycle, affectedAudience: `Customers using ${claims.map(claim => claim.name).join(", ")}`.slice(0, TEMPLATE_WORDING_FIELDS.affectedAudience.max), customerImpact: event.title, whatStillWorks: "",
      // The old wording is not known here. Each notice counts as its own text, as a person would have written it.
      details: `Notice of ${update.at}`,
      nextUpdateAt: lifecycle === "Resolved" ? null : new Date(instant + hour).toISOString(),
    };
    let draft;
    if (attempt.id === null) {
      const created = await incidents.create({ title: event.title, components: claims.map(({ id, state }) => ({ componentId: id, state: state!, relationship: "Primary" })), update: wording }, author);
      attempt.id = created.id;
      draft = created.draft!;
    } else {
      const componentChanges = (update.components ?? []).flatMap(({ name, state }) => { const component = find(name); return component ? [{ componentId: component.id, state }] : []; });
      draft = (await incidents.saveDraft(attempt.id, { ...wording, componentChanges }, author, `-:${attempt.published}`))!;
    }
    const expectedVersion = `${draft.id}:${attempt.published}`;
    await incidents.review(attempt.id, reviewer, expectedVersion);
    await incidents.publish(attempt.id, author, { channels: wasTold(update) ? ["email", "webhook", "chat", "sms"] : [], expectedVersion, publishedAt: update.shown_at });
    attempt.published += 1;
  };
  const publishMaintenance = async (attempt: Attempt, update: OldUpdate) => {
    const { event, claims } = attempt;
    if (attempt.id === null) {
      attempt.id = (await maintenance.create({
        title: event.title, affectedAudience: `Customers using ${claims.map(claim => claim.name).join(", ")}`.slice(0, 250), customerImpact: event.title,
        startsAt: event.starts_at!, endsAt: endBefore(event, 0), componentIds: claims.map(claim => claim.id),
        autoStart: event.auto_start, autoComplete: event.auto_complete,
      }, author)).id;
    }
    const { state, startsAt, endsAt } = (await maintenance.get(attempt.id))!;
    if (update.status === "Rescheduled") {
      const extension = lostExtensions(event).indexOf(update);
      await maintenance.reschedule(attempt.id, { startsAt: update.starts_at ?? startsAt, endsAt: update.ends_at ?? (extension < 0 ? endsAt : endBefore(event, extension + 1)) }, author);
    }
    // Still scheduled means before the planned start, or without the automatic one. A person began it then, as one can in Lamp.
    if (update.status === "Started" && state === "Scheduled") await maintenance.start(attempt.id, author);
    if (update.status === "Cancelled") await maintenance.cancel(attempt.id, author);
    if (update.status === "Completed" && state !== "Completed") {
      await maintenance.complete(attempt.id, author);
      await maintenance.finishCompletion(attempt.id, author);
    }
    // The scheduled trigger's next minute, for a window that was announced after its start.
    while ((await maintenance.runDue(clock())).started.length);
  };

  for (const { event, update } of timeline) {
    const attempt = attempts.get(event)!;
    await runTimers(update.at);
    moveTo(update.at);
    if (attempt.refused !== null && attempt.id === null) continue;
    try { await (event.kind === "incident" ? publishIncident : publishMaintenance)(attempt, update); }
    catch (cause) { attempt.refused ??= refusal(cause); }
    const shown = attempt.shown.length;
    await collect();
    const answer = attempt.shown.slice(shown).find(({ notice }) => notice.status === update.status);
    if (answer) attempt.answers.set(update, answer);
  }
  const end = await scratch.lastWindowEnd();
  if (end) await runTimers(end);

  const deliveries = byOwner((await scratch.deliveries()).filter(({ channel }) => !silent(channel))), onPage = await scratch.publicOwners();
  const sentFor = (attempt: Attempt, { notice }: Shown) => (deliveries.get(notice.ownerId) ?? []).filter(row => row.noticeId === notice.id || row.noticeId === null
    && attempt.shown.reduce((near, other) => Math.abs(Date.parse(other.notice.at) - Date.parse(row.at)) < Math.abs(Date.parse(near.notice.at) - Date.parse(row.at)) ? other : near).notice.id === notice.id);
  const lampTold = (attempt: Attempt, shown: Shown): Told => new Map(sentFor(attempt, shown).map(({ subscriberId }) => [moved.get(subscriberId)!, placed.get(moved.get(subscriberId)!)!]));
  const lampSide = (attempt: Attempt, shown: Shown): LampSide => ({
    at: shown.notice.at, status: shown.notice.status, page: shown.page, messages: sentFor(attempt, shown).reduce((total, row) => total + placed.get(moved.get(row.subscriberId)!)!, 0),
    reached: byChannel(lampTold(attempt, shown)),
    components: known.filter(component => !component.internal && attempt.keys.has(component.id)).map(({ id, name }) => ({ name, state: shown.states.get(id)! })),
  });
  /** The old page tells the followers of the components named up to this update. A component that joins later brings its followers from then on. */
  const oldTold = ({ event }: Attempt, update: OldUpdate): Told => {
    const named = new Set([...event.components, ...event.updates.filter(({ at }) => at <= update.at).flatMap(row => row.components ?? [])].map(({ name }) => key(name)));
    return new Map(audience.filter(group => { const chosen = follows.get(group); return present(group, update.at) && (!chosen || [...chosen].some(name => named.has(name))); }).map(group => [group, group.count]));
  };
  const oldSide = (attempt: Attempt, update: OldUpdate): OldSide => ({
    at: update.at, status: update.status, notified: wasTold(update), estimated: wasTold(update) && !update.reached,
    reached: !wasTold(update) ? [] : update.reached ? perChannel(update.reached.map(({ channel, count }) => [channel, count])) : byChannel(oldTold(attempt, update)),
  });
  /** The same groups on both sides are compared person by person. Counts alone would let one group hide another. */
  const row = (attempt: Attempt, update: OldUpdate | null, shown: Shown | null): DryRunRow => {
    const old = update && oldSide(attempt, update), lamp = shown && lampSide(attempt, shown);
    if (old && !old.estimated && old.notified) return { old, lamp, missed: beyond(old.reached, lamp?.reached ?? []), extra: beyond(lamp?.reached ?? [], old.reached) };
    const before: Told = update && old?.notified ? oldTold(attempt, update) : new Map(), after: Told = shown ? lampTold(attempt, shown) : new Map();
    return { old, lamp, missed: byChannel(without(before, after)), extra: byChannel(without(after, before)) };
  };

  const inPeriod = [...attempts.values()].filter(({ event }) => event.updates.some(({ at }) => at >= period.from && at < period.to));
  const goingOn = ({ kind, updates, closed_at }: OldEvent, at: string) => {
    const done = updates.filter(update => update.at <= at).map(({ status }) => status);
    if (closed_at && closed_at <= at) return false;
    return kind === "incident" ? done.length > 0 && !done.includes("Resolved") : done.includes("Started") && !done.includes("Completed") && !done.includes("Cancelled");
  };
  /** Trouble or work the old page wiped off a component before that was over. Lamp shows the worst that is left. */
  const wiped = (attempt: Attempt) => [...attempt.answers].flatMap(([{ at, components }, shown]) => (components ?? []).flatMap(({ name, state }) => {
    const component = find(name), kept = component && shown.states.get(component.id);
    if (state !== "Operational" || !kept || kept === "Operational") return [];
    const other = events.find(event => event !== attempt.event && (event.kind === "maintenance") === (kept === "Under maintenance") && attempts.get(event)!.keys.has(component.id) && goingOn(event, at));
    return other ? [{ component: component.name, state: kept, title: other.title }] : [];
  }));
  const severity = (state: ComponentState) => COMPONENT_STATE_SEVERITY.indexOf(state);
  /** A rule waits while its component is in announced maintenance, so trouble that began and ended inside the work never sets it off. */
  const held = (component: string, updates: OldUpdate[]) => [...attempts.values()].some(({ event, keys, shown }) => {
    const started = shown.find(({ notice }) => notice.status === "Started")?.notice.at, over = shown.find(({ notice }) => notice.status === "Completed")?.notice.at;
    return event.kind === "maintenance" && keys.has(component) && started !== undefined && updates.every(({ at }) => at >= started && (!over || at <= over));
  });
  const watched = (event: OldEvent) => event.kind === "maintenance" ? [] : [...new Set([...event.components, ...event.updates.flatMap(({ components }) => components ?? [])].flatMap(({ name, state }) => {
    const component = find(name);
    return component && state && rules.some(rule => rule.componentId === component.id && severity(state) <= severity(rule.state))
      && !(event.updates.some(({ status }) => status === "Resolved") && held(component.id, event.updates.filter(({ status }) => status !== "Report"))) ? [component.name] : [];
  }))];
  const cases = inPeriod.map((attempt): ReplayedCase => {
    const { event, refused } = attempt, updates = event.updates.toSorted((a, b) => a.at.localeCompare(b.at));
    // A reminder names the start, so only a new start makes the next one a different reminder. A new end alone does not.
    const extended = lostExtensions(event), timed = updates.filter(update => update.status === "Rescheduled" && !extended.includes(update)), windowLost = timed.some(({ starts_at }) => !starts_at);
    const moves = timed.filter(({ starts_at }, index) => !starts_at || starts_at !== (timed[index - 1]?.starts_at ?? event.starts_at)).map(({ at }) => at);
    const free = new Set(attempt.shown.filter(shown => ![...attempt.answers.values()].includes(shown)
      // Where the earlier window is lost, a reminder before the move would name a time nobody had announced yet.
      && !(windowLost && shown.notice.status === "Reminder" && shown.notice.at < moves.at(-1)!)));
    const rows = updates.map(update => {
      // Lamp starts, reminds and completes by its own timer, so its notice can come before or after the old one.
      // A reminder answers only one for the same window. Work that moved in between makes them two different ones.
      const lamp = attempt.answers.get(update) ?? [...free].find(({ notice }) => notice.status === update.status
        && (update.status !== "Reminder" || !moves.some(at => (at > notice.at) !== (at > update.at))));
      if (lamp) free.delete(lamp);
      return row(attempt, update, lamp ?? null);
    });
    // After the period the old page may have said the same, so a lone Lamp notice there proves nothing.
    rows.push(...[...free].filter(({ notice }) => notice.at < period.to).map(shown => row(attempt, null, shown)));
    return {
      title: event.title, kind: event.kind, at: updates[0].at, visible: attempt.id !== null && attempt.shown.length > 0 && onPage.has(attempt.id), refused,
      datedBack: updates.filter(update => update.status !== "Report" && (isDatedBack(update) || isDatedBack(updates[0]))).map(({ at }) => at),
      assumed: updates.filter(isAssumed).map(({ at }) => at),
      startsAt: updates.findLast(update => update.starts_at)?.starts_at ?? event.starts_at,
      wiped: wiped(attempt), watched: watched(event), closedAt: event.closed_at, movedAt: moves.at(-1), windowLost, endLost: extended.length > 0, completes: event.auto_complete ?? completes,
      tooLong: updates.filter(({ status, characters }) => status !== "Report" && characters && characters > wordingLimit[event.kind]).map(({ status, characters }) => ({ status, characters: characters!, limit: wordingLimit[event.kind] })),
      // A component a later update brought in belongs to the event too.
      components: [...new Map([...event.components, ...updates.flatMap(update => update.components ?? [])].map(({ name }) => {
        const component = find(name);
        return [key(name), { name: component?.name ?? name, known: Boolean(component) }] as const;
      })).values()],
      rows: rows.sort((a, b) => (a.old ?? a.lamp)!.at.localeCompare((b.old ?? b.lamp)!.at)),
    };
  }).sort((a, b) => a.at.localeCompare(b.at));
  // Who each page could reach is who is still there when the period ends.
  const staying = [...placed].filter(([group]) => present(group, period.to)), connected = staying.filter(([group]) => !silent(group.channel)), sum = (rows: Array<[AudienceGroup, number]>) => rows.reduce((total, [, count]) => total + count, 0);
  const unshown = sum(connected.filter(([{ follows }]) => follows && !follows.some(name => find(name)?.internal === false)));
  return {
    unshown, assumed: inPeriod.flatMap(({ event }) => event.updates).filter(isAssumed).length,
    cases, outside: events.length - cases.length, estimated: cases.some(item => item.rows.some(({ old }) => old?.estimated)),
    oldAudience: audience.filter(group => present(group, period.to)).reduce((total, group) => total + group.count, 0), lampAudience: sum(connected) - unshown,
    disconnected: perChannel(staying.filter(([group]) => silent(group.channel)).map(([group, count]) => [group.channel, count])),
  };
}
