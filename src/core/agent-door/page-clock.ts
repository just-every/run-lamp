import type { createApp } from "../app/server";
import { publicTime } from "../features/public-snapshot/format";

/** Approvers read each time as customers will: on the page's clock, with its offset. */
export async function pageClock(pageSettings: ReturnType<typeof createApp>["services"]["pageSettings"]) {
  const timezone = (await pageSettings.get())?.timezone ?? "UTC";
  return (instant: string) => publicTime(instant, timezone);
}
export type PageClock = Awaited<ReturnType<typeof pageClock>>;
