import { createSubscriberSilenceRepository, subscribersSilent, type SubscriberSilence } from "./repository";

/** `neverSent`: the messages that waited and were settled when sending was turned on again. */
export type SubscriberSilenceChange = SubscriberSilence & { neverSent: number };

/** The owner's switch "Send nothing to subscribers", used by Settings and by the agent alike. */
export function createSubscriberSilenceService(db: D1Database, onChanged: () => Promise<unknown>) {
  const repository = createSubscriberSilenceRepository(db);
  return {
    silent: () => subscribersSilent(db),
    read: repository.read,
    /** Null when the person is not an active owner or admin. */
    async set(silent: boolean, operatorId: string): Promise<SubscriberSilenceChange | null> {
      const now = new Date().toISOString();
      const neverSent = silent ? (await repository.silence(operatorId, now) ? 0 : null) : await repository.resume(operatorId, now);
      if (neverSent === null) return null;
      // The public page says whether updates are sent: rebuild before answering.
      await onChanged();
      return { ...await repository.read(), neverSent };
    },
  };
}
export type SubscriberSilenceService = ReturnType<typeof createSubscriberSilenceService>;
