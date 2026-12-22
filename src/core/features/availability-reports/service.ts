import { componentDownloadName } from "./filename";
import { computeUptime, reportedStates } from "../public-snapshot/uptime";
import { defaultPublicSnapshotPolicies, type PublicSnapshotPolicies } from "../public-snapshot/policies";
import type { AvailabilityReportRepository } from "./repository";
import { reportPeriod } from "./period";
import type { AvailabilityReport, AvailabilityWindow, ClaimEvent } from "./types";

export interface AvailabilityReportService {
  report(input: { component: string; month?: string; quarter?: string }): Promise<AvailabilityReport | null>;
  /** The same figures for any period, with each stretch behind them. */
  window(input: { component: string; from: string; to: string }): Promise<AvailabilityWindow | null>;
  downloadName(componentId: string): Promise<string>;
}

const weightedStates = ["Major outage", "Partially unavailable", "Degraded performance", "Under maintenance", "Operational"] as const;
const downtimeWeights = (policies: PublicSnapshotPolicies) => weightedStates.map(state => `${state} ${policies.uptimeDowntimeWeight(state)}`).join(", ");
const downtime = (uptime: ReturnType<typeof computeUptime>) => uptime.percentage === null ? null : uptime.marks.reduce((sum, day) => sum + (day.downtimeMinutes ?? 0), 0).toFixed(2);
const minutes = (value: number) => Number((value / 60_000).toFixed(2));

function claimOverlaps(events: ClaimEvent[], start: number, end: number): boolean {
  return events.some((event, index) => event.state !== null && Date.parse(event.changedAt) < end && (events[index + 1] ? Date.parse(events[index + 1]!.changedAt) : Infinity) > start);
}

export function createAvailabilityReportService(repository: AvailabilityReportRepository, policies: PublicSnapshotPolicies = defaultPublicSnapshotPolicies, now: () => string = () => new Date().toISOString()): AvailabilityReportService {
  return {
    async downloadName(componentId) {
      return componentDownloadName(componentId, await repository.listComponents());
    },
    async window({ component, from, to }) {
      const generatedAt = Date.parse(now()), facts = await repository.read(component);
      if (!facts.component) return null;
      const startsAt = Date.parse(from), endsAt = Math.min(Date.parse(to), generatedAt);
      const { pageTimezone: timezone, component: { uptimeStartDate } } = facts;
      const uptime = computeUptime(facts, component, endsAt, timezone, policies, uptimeStartDate, { startsAt, endsAt });
      const last90Days = computeUptime(facts, component, generatedAt, timezone, policies, uptimeStartDate);
      const counted = downtime(uptime);
      const states = uptime.percentage === null ? [] : reportedStates(facts, component, Math.max(startsAt, Date.parse(uptime.trackingSince!)), endsAt);
      return {
        observedUntil: new Date(endsAt).toISOString(), uptime: uptime.percentage, downtimeMinutes: counted === null ? null : Number(counted), trackingSince: uptime.trackingSince,
        last90Days: { uptime: last90Days.percentage, coverageDays: last90Days.coverageDays },
        states: states.map(({ state, event, correction, ...span }) => {
          const record = [...facts.incidents, ...facts.maintenance].find(({ id }) => id === event?.causeId);
          return {
            state, from: new Date(span.startsAt).toISOString(), to: new Date(span.endsAt).toISOString(),
            minutes: minutes(span.endsAt - span.startsAt), countedMinutes: minutes((span.endsAt - span.startsAt) * policies.uptimeDowntimeWeight(state)),
            cause: { type: event?.causeType ?? "unknown", id: event?.causeId ?? null, reference: record?.reference ?? null, title: record?.title ?? null },
            correctionReason: correction?.reason ?? null,
          };
        }),
        method: `Downtime counted per minute: ${downtimeWeights(policies)}. Overlapping problems count once, under the latest change. Percentages round down to two decimals. Time before the first history or the uptime start date is left out.`,
      };
    },
    async report(input) {
      const generatedAt = now(), facts = await repository.read(input.component);
      if (!facts.component) return null;
      const range = reportPeriod(input, facts.pageTimezone);
      const startsAt = Date.parse(range.startsAt), endsAt = Date.parse(range.endsAt), observedEnd = Math.min(endsAt, Date.parse(generatedAt));
      const uptime = computeUptime(facts, input.component, observedEnd, facts.pageTimezone, policies, facts.component.uptimeStartDate, { startsAt, endsAt: observedEnd });
      const overlaps = (start: string, end: string | null) => Date.parse(start) < endsAt && (end ? Date.parse(end) : Infinity) > startsAt;
      const incidents = facts.incidents.filter(incident => {
        const events = facts.events.filter(event => event.causeType === "incident" && event.causeId === incident.id);
        // Older published attachments/history can precede the ledger's first
        // state change or release. Keep that evidenced prefix, too.
        const history = facts.history.filter(event => event.causeType === "incident" && event.causeId === incident.id);
        const firstClaim = [incident.attachedAt, history[0]?.changedAt].filter((at): at is string => Boolean(at)).sort()[0];
        if (events.length) {
          const prefixEnd = incident.endsAt && incident.endsAt < events[0]!.changedAt ? incident.endsAt : events[0]!.changedAt;
          return claimOverlaps(events, startsAt, endsAt) || Boolean(firstClaim && firstClaim < prefixEnd && overlaps(firstClaim, prefixEnd));
        }
        return firstClaim ? overlaps(firstClaim, incident.endsAt) : false;
      }).map(({ attachedAt: _attachedAt, ...incident }) => incident);
      const maintenance = facts.maintenance.filter(record => overlaps(record.startsAt, record.endsAt) || claimOverlaps(facts.events.filter(event => event.causeType === "maintenance" && event.causeId === record.id), startsAt, endsAt));
      return {
        ...range, component: { id: facts.component.id, name: facts.component.name }, timezone: facts.pageTimezone, generatedAt, observedUntil: new Date(observedEnd).toISOString(), basis: "claimed",
        uptime: uptime.percentage, downtimeMinutes: downtime(uptime),
        trackingSince: uptime.trackingSince, coverageDays: uptime.coverageDays, incidents, maintenance,
        method: `Calculated from component status history and corrections. Overlapping problems count once. Downtime counts per minute: ${downtimeWeights(policies)}. Percentages round down to two decimals. Only time with history counts, from the later of period start, first history and your uptime start date, in the page timezone. The end and future time are excluded. These figures use reported status. Maintenance rows show planned or cancelled work; they alone do not mean downtime.`,
      };
    },
  };
}
