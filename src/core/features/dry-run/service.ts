import type { AppBindings } from "../../app/types";
import type { BlobStore } from "../../platform/blobs/store";
import { createUlid, nowIso } from "../../shared/ids";
import { defaultPreferences } from "../subscribers/preferences";
import { createSmsRepository } from "../sms/repository";
import { subscribersSilent } from "../subscriber-silence/repository";
import type { SubscriberChannel } from "../subscribers/limits";
import { createDryRunHistoryRepository, type AudienceGroup } from "./history.repository";
import { compare, readReport } from "./report";
import { dryRunLimits, lampChannels, type DryRunAnswer, type DryRunInput, type DryRunReport, type DryRunScope } from "./schema";

const latest = "latest", key = (name: string) => `dry-runs/${name}.json`;

export interface DryRunService {
  run(input: DryRunInput): Promise<DryRunAnswer>;
  /** One saved run, or the newest when no ID is given. */
  read(id: string | null): Promise<DryRunReport | null>;
}

function suppliedAudience(groups: NonNullable<DryRunInput["subscribers"]>): AudienceGroup[] {
  return groups.map(({ channel, count, components, since, until }) => {
    const { eventKinds, minimumImpact } = defaultPreferences(channel);
    return { channel, count, since, until, follows: components ?? null, eventKinds: JSON.stringify(eventKinds), minimumImpact, webhookFormat: "lamp" };
  });
}

/** Reads the installation, replays in a throwaway database, and saves one
 * private report. No customer record, notice or live figure is written. */
export function createDryRunService(bindings: Pick<AppBindings, "DB" | "MOVE_IN_WORKER">, blobs: BlobStore, appOrigin: () => string, channelConfigured: (channel: SubscriberChannel) => boolean): DryRunService {
  const history = createDryRunHistoryRepository(bindings.DB);
  return {
    async run({ period, events, subscribers }) {
      const worker = bindings.MOVE_IN_WORKER;
      if (!worker) throw new Error("dry_run_unavailable");
      const [copy, rules, audience, old, paused] = await Promise.all([
        history.copy(), history.publishingRules(), subscribers ? suppliedAudience(subscribers) : history.audience(), events ?? history.imported(period),
        subscribersSilent(bindings.DB),
      ]);
      if (old.length > dryRunLimits.events || old.reduce((total, event) => total + event.updates.length, 0) > dryRunLimits.updates) throw new Error("dry_run_period_too_long");
      const disconnected = lampChannels.filter(channel => !channelConfigured(channel));
      const replayed = await worker.get(worker.newUniqueId()).dryRun({ copy, rules, audience, events: old, period, disconnected });
      const groupChannels = [...new Set(audience.map(group => group.channel))];
      const reported = replayed.cases.flatMap(item => item.rows.flatMap(row => row.old?.reached ?? []));
      const channels = new Set([...groupChannels, ...reported.map(row => row.channel)]);
      const scope: DryRunScope = {
        history: events ? "supplied" : "imported", subscriptions: subscribers ? "supplied" : "current",
        paused, groupChannels, disconnected: disconnected.filter(channel => channels.has(channel)),
      };
      const id = createUlid(), page = `${appOrigin()}/app/dry-run?run=${id}`;
      const { answer, cases } = compare(replayed, {
        period, ranAt: nowIso(), timezone: copy.timezone, scope, page,
        smsCountries: channels.has("sms") ? (await createSmsRepository(bindings.DB).settings()).countries.join(", ") : undefined,
      });
      const report = JSON.stringify({ id, timezone: copy.timezone, answer, cases, scope } satisfies DryRunReport);
      for (const name of [id, latest]) await blobs.putText(key(name), report, "application/json");
      return answer;
    },
    async read(id) {
      const saved = await blobs.getText(key(id ?? latest));
      return saved ? readReport(JSON.parse(saved.text)) : null;
    },
  };
}
