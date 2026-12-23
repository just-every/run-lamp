import { lampServerExtensions } from "../../../ext/index.server";
import { createServerExtensionMount } from "../../app/extensions/server";
import { noticeStatements } from "../../app/notice-statements";
import type { ComponentState, IncidentLifecycle } from "../../shared/domain";
import type { IncidentClaimState } from "../../shared/incident-component-changes";
import { createUlid } from "../../shared/ids";
import { createChannelRepository } from "../channels/repository";
import { createChatEventRepository } from "../channels/subscriber-events.repository";
import { createComponentRepository, createComponentsService } from "../components";
import { createIncidentRepository, createIncidentsService } from "../incidents";
import { createResponderRepository } from "../intake/responder-repository";
import { createMaintenanceRepository, createMaintenanceService } from "../maintenance";
import { createSmsRepository } from "../sms/repository";
import { createSocialRepository } from "../social/repository";
import { planSubscriberCapacity, type SubscriberChannel } from "../subscribers/limits";
import { byOwner } from "./by-owner";
import type { AudienceGroup, LampCopy } from "./history.repository";
import { lampChannels, type ChannelCount, type DryRunInput, type DryRunRow, type LampSide, type OldEvent, type OldSide, type OldUpdate } from "./schema";
import { scratchDatabase } from "./scratch-database";
import { createScratchRepository, openScratch, type ReplayedNotice } from "./scratch.repository";

export interface ReplayInput {
  copy: LampCopy; audience: AudienceGroup[]; events: OldEvent[]; period: DryRunInput["period"];
  /** Channels this installation has no account or secret for. The live rules queue for them and nothing leaves. */
  disconnected: SubscriberChannel[];
}
export interface ReplayedCase {
  title: string; kind: OldEvent["kind"]; at: string; components: Array<{ name: string; known: boolean }>;
  visible: boolean; refused: string | null; rows: DryRunRow[]; startsAt?: string;
}
export interface Replay {
  cases: ReplayedCase[]; outside: number; oldAudience: number; lampAudience: number; estimated: boolean;
  /** Subscribers on a channel Lamp has but this installation has not connected. */
  disconnected: ChannelCount[];
}

interface Shown { notice: ReplayedNotice; page: ComponentState; states: Map<string, ComponentState> }
interface Attempt {
  event: OldEvent; claims: Array<{ id: string; name: string; state?: IncidentClaimState }>;
  keys: Set<string>; id: string | null; published: number; shown: Shown[]; answers: Map<OldUpdate, Shown>; refused: string | null;
}

const hour = 3_600_000;
const nothing = async () => {};

function perChannel(entries: Iterable<[string, number]>): ChannelCount[] {
  const totals = new Map<string, number>();
  for (const [channel, count] of entries) totals.set(channel, (totals.get(channel) ?? 0) + count);
  return [...totals].filter(([, count]) => count > 0).map(([channel, count]) => ({ channel, count })).sort((a, b) => a.channel.localeCompare(b.channel));
}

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
export async function replay(storage: DurableObjectStorage, { copy, audience, events, period, disconnected }: ReplayInput): Promise<Replay> {
  openScratch(storage, copy);
  const db = scratchDatabase(storage), scratch = createScratchRepository(db);
  const timeline = events.flatMap(event => event.updates.map(update => ({ event, update }))).sort((a, b) => a.update.at.localeCompare(b.update.at));
  if (!timeline.length) return { cases: [], outside: 0, oldAudience: 0, lampAudience: 0, estimated: false, disconnected: [] };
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
  const { author, reviewer } = await scratch.addOperators(before);

  const known = await components.list();
  const find = (name: string) => known.find(component => component.id === name) ?? known.find(component => component.name.trim().toLowerCase() === name.trim().toLowerCase());
  const key = (name: string) => find(name)?.id ?? name.trim().toLowerCase();

  // The same limits a real move meets decide who fits.
  const wanted = audience.filter(group => lampChannels.some(channel => channel === group.channel)).flatMap(group => Array.from({ length: group.count }, () => ({ channel: group.channel as SubscriberChannel, group })));
  const { refused: overLimit } = planSubscriberCapacity({ total: 0, email: 0, webhook: 0, slack: 0, teams: 0, sms: 0 }, wanted);
  const placed = new Map<AudienceGroup, number>();
  for (const row of wanted) if (!overLimit.has(row)) placed.set(row.group, (placed.get(row.group) ?? 0) + 1);
  const weights = new Map<string, number>();
  for (const [group, count] of placed) {
    const id = createUlid();
    weights.set(id, count);
    await scratch.addSubscriber(id, group, [...new Set((group.follows ?? []).flatMap(name => find(name)?.id ?? []))], before);
  }
  const follows = new Map(audience.map(group => [group, group.follows && new Set(group.follows.map(key))]));

  const attempts = new Map(events.map((event): [OldEvent, Attempt] => {
    const matched = event.components.flatMap(({ name, state }) => { const component = find(name); return component ? [{ id: component.id, name: component.name, state }] : []; });
    const claims = matched.filter((claim, index) => matched.findIndex(row => row.id === claim.id) === index);
    const keys = new Set([...event.components, ...event.updates.flatMap(update => update.components ?? [])].map(({ name }) => key(name)));
    return [event, { event, claims, keys, id: null, published: 0, shown: [], answers: new Map(), refused: null }];
  }));

  const seen = { incidents: 0, maintenance: 0 };
  const collect = async () => {
    const updates = await scratch.incidentUpdatesAfter(seen.incidents), notices = await scratch.maintenanceNoticesAfter(seen.maintenance);
    if (!updates.length && !notices.length) return;
    seen.incidents = updates.at(-1)?.position ?? seen.incidents;
    seen.maintenance = notices.at(-1)?.position ?? seen.maintenance;
    const current = await components.list(), visible = current.filter(component => !component.internal);
    const page = extensions.publicSnapshotPolicies.pageStatusRollup(visible.map(component => component.publicState));
    const states = new Map(visible.map(component => [component.id, component.publicState]));
    for (const notice of [...updates, ...notices]) [...attempts.values()].find(attempt => attempt.id === notice.ownerId)!.shown.push({ notice, page, states });
  };
  let lastTimer = before;
  const runTimers = async (until: string) => {
    for (let at = await scratch.nextTimer(lastTimer, until); at; at = await scratch.nextTimer(lastTimer, until)) {
      moveTo(at);
      await maintenance.runDue(at);
      lastTimer = at;
      await collect();
    }
    lastTimer = until;
  };

  const publishIncident = async (attempt: Attempt, update: OldUpdate) => {
    const { event, claims } = attempt, lifecycle = update.status as IncidentLifecycle;
    const wording = {
      lifecycle, affectedAudience: `Customers using ${claims.map(claim => claim.name).join(", ")}`.slice(0, 250), customerImpact: event.title, whatStillWorks: "",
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
    await incidents.publish(attempt.id, author, { channels: update.notified ? ["email", "webhook", "chat", "sms"] : [], expectedVersion });
    attempt.published += 1;
  };
  const publishMaintenance = async (attempt: Attempt, update: OldUpdate) => {
    const { event, claims } = attempt;
    if (attempt.id === null) {
      attempt.id = (await maintenance.create({
        title: event.title, affectedAudience: `Customers using ${claims.map(claim => claim.name).join(", ")}`.slice(0, 250), customerImpact: event.title,
        startsAt: event.starts_at!, endsAt: event.ends_at!, componentIds: claims.map(claim => claim.id),
      }, author)).id;
    }
    const { state, autoStart } = (await maintenance.get(attempt.id))!;
    if (update.status === "Rescheduled") await maintenance.reschedule(attempt.id, { startsAt: update.starts_at!, endsAt: update.ends_at! }, author);
    if (update.status === "Started" && state === "Scheduled" && !autoStart) await maintenance.start(attempt.id, author);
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
  const lampSide = (attempt: Attempt, { notice, page, states }: Shown): LampSide => {
    const sent = (deliveries.get(notice.ownerId) ?? []).filter(row => row.noticeId === notice.id || row.noticeId === null
      && attempt.shown.reduce((near, other) => Math.abs(Date.parse(other.notice.at) - Date.parse(row.at)) < Math.abs(Date.parse(near.notice.at) - Date.parse(row.at)) ? other : near).notice.id === notice.id);
    const told = new Map(sent.map(row => [row.subscriberId, row.channel]));
    return {
      at: notice.at, status: notice.status, page, messages: sent.reduce((total, row) => total + weights.get(row.subscriberId)!, 0),
      reached: perChannel([...told].map(([id, channel]) => [channel, weights.get(id)!])),
      components: known.filter(component => !component.internal && attempt.keys.has(component.id)).map(({ id, name }) => ({ name, state: states.get(id)! })),
    };
  };
  const oldSide = (attempt: Attempt, update: OldUpdate): OldSide => ({
    at: update.at, status: update.status, notified: update.notified, estimated: update.notified && !update.reached,
    reached: !update.notified ? [] : update.reached ? perChannel(update.reached.map(({ channel, count }) => [channel, count]))
      : perChannel(audience.filter(group => { const chosen = follows.get(group); return !chosen || [...chosen].some(name => attempt.keys.has(name)); }).map(group => [group.channel, group.count])),
  });
  const row = (old: OldSide | null, lamp: LampSide | null): DryRunRow => ({ old, lamp, missed: beyond(old?.reached ?? [], lamp?.reached ?? []), extra: beyond(lamp?.reached ?? [], old?.reached ?? []) });

  const inPeriod = [...attempts.values()].filter(({ event }) => event.updates.some(({ at }) => at >= period.from && at < period.to));
  const cases = inPeriod.map((attempt): ReplayedCase => {
    const { event, refused } = attempt, updates = event.updates.toSorted((a, b) => a.at.localeCompare(b.at));
    const free = new Set(attempt.shown.filter(shown => ![...attempt.answers.values()].includes(shown)));
    const rows = updates.map(update => {
      // Lamp starts, reminds and completes by its own timer, so its notice can come before or after the old one.
      const lamp = attempt.answers.get(update) ?? [...free].find(({ notice }) => notice.status === update.status);
      if (lamp) free.delete(lamp);
      return row(oldSide(attempt, update), lamp ? lampSide(attempt, lamp) : null);
    });
    // After the period the old page may have said the same, so a lone Lamp notice there proves nothing.
    rows.push(...[...free].filter(({ notice }) => notice.at < period.to).map(shown => row(null, lampSide(attempt, shown))));
    return {
      title: event.title, kind: event.kind, at: updates[0].at, visible: attempt.id !== null && attempt.shown.length > 0 && onPage.has(attempt.id), refused,
      startsAt: updates.findLast(update => update.starts_at)?.starts_at ?? event.starts_at,
      // A component a later update brought in belongs to the event too.
      components: [...new Map([...event.components, ...updates.flatMap(update => update.components ?? [])].map(({ name }) => {
        const component = find(name);
        return [key(name), { name: component?.name ?? name, known: Boolean(component) }] as const;
      })).values()],
      rows: rows.sort((a, b) => (a.old ?? a.lamp)!.at.localeCompare((b.old ?? b.lamp)!.at)),
    };
  }).sort((a, b) => a.at.localeCompare(b.at));
  return {
    cases, outside: events.length - cases.length, estimated: cases.some(item => item.rows.some(({ old }) => old?.estimated)),
    oldAudience: audience.reduce((total, group) => total + group.count, 0), lampAudience: [...placed].reduce((total, [group, count]) => silent(group.channel) ? total : total + count, 0),
    disconnected: perChannel([...placed].filter(([group]) => silent(group.channel)).map(([group, count]) => [group.channel, count])),
  };
}
