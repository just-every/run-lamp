import { z } from "zod";
import type { AppBindings } from "../../app/types";

export const CARRY_BATCH_SIZE = 1000;

const count = z.number().int().nonnegative().max(CARRY_BATCH_SIZE);
const counts = z.object({
  carried: count,
  already_confirmed: count,
  skipped_invalid: count,
  skipped_left: count,
  skipped_duplicate: count,
});
export type CarryCounts = z.infer<typeof counts>;
type CarryFailure = { ok: false; code: string; message: string; retryAt?: string };
export type CarryBatchResult = { ok: true; counts: CarryCounts } | CarryFailure;

const sources = new Set(["sorry", "statuspage", "better-stack", "instatus", "csv"]);
const failure = (code: string, message: string): CarryFailure => ({ ok: false, code, message });

/** Both Retry-After formats specify the earliest time the owner can retry this batch. */
function retryTime(header: string | null) {
  if (!header) return undefined;
  const now = Date.now();
  let time: number;
  if (/^\d+$/.test(header)) time = now + Number(header) * 1000;
  else if (/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(header)) time = Date.parse(header);
  else if (/^[A-Z][a-z]{2} [A-Z][a-z]{2} [ \d]\d \d{2}:\d{2}:\d{2} \d{4}$/.test(header)) time = Date.parse(`${header} GMT`);
  else {
    // RFC 9110 also requires accepting RFC 850 dates with a two-digit year.
    const match = /^[A-Z][a-z]+, (\d{2})-([A-Z][a-z]{2})-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT$/.exec(header);
    if (!match) return undefined;
    const [, day, month, shortYear, clock] = match;
    const latest = new Date(now);
    latest.setUTCFullYear(latest.getUTCFullYear() + 50);
    const year = latest.getUTCFullYear() - (latest.getUTCFullYear() - Number(shortYear)) % 100;
    const date = new Date(`${day} ${month} ${year} ${clock} GMT`);
    if (date > latest) date.setUTCFullYear(year - 100);
    time = date.getTime();
  }
  const date = new Date(Math.max(time, now));
  return Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
}

function refusal(response: Response, code: unknown): CarryFailure {
  if (response.status === 403 && code === "agent_action_not_granted") {
    return failure(code, 'Relay refused the carry (HTTP 403). Tick “Move data in” on the computer that issued the sender, then retry in Move in.');
  }
  if (response.status === 403 && code === "business_mail_carried_suspended") {
    return failure(code, "The relay suspended subscriber carry for this business (HTTP 403). Subscribers stay subscribed in Lamp.");
  }
  if (response.status === 400 && code === "subscriber_carry_source_invalid") {
    return failure(code, "The relay rejected the import source (HTTP 400).");
  }
  if (response.status === 429) {
    const retryAt = retryTime(response.headers.get("Retry-After"));
    const reason = code === "subscriber_carry_limit" ? "The business reached its subscriber carry limit" : "The relay rate-limited subscriber carry";
    return {
      ok: false, code: code === "subscriber_carry_limit" ? code : "relay_rate_limited", retryAt,
      message: retryAt ? `${reason} (HTTP 429). Retry in Move in at or after ${retryAt}.`
        : `${reason} (HTTP 429). The relay supplied no valid Retry-After time.`,
    };
  }
  return failure("relay_http_error", `The relay refused subscriber carry (HTTP ${response.status}).`);
}

/** Post one batch; the import retains progress and owns retry. Only counts and fixed error text leave this client. */
export async function carrySubscriberBatch(
  bindings: Pick<AppBindings, "MAIL_RELAY_URL" | "MAIL_API_KEY">,
  source: string,
  emails: readonly string[],
): Promise<CarryBatchResult> {
  if (!bindings.MAIL_API_KEY?.trim()) return failure("relay_key_missing", "Subscriber carry needs MAIL_API_KEY on this installation.");
  const wireSource = source === "betterstack" ? "better-stack" : source;
  if (!sources.has(wireSource)) return failure("subscriber_carry_source_invalid", "Subscriber carry needs a supported import source.");
  if (!emails.length || emails.length > CARRY_BATCH_SIZE) return failure("carry_batch_size_invalid", "Subscriber carry needs 1 to 1000 addresses per request.");

  const relay = URL.parse(bindings.MAIL_RELAY_URL ?? "");
  if (relay?.protocol !== "https:" || relay.username || relay.password) {
    return failure("relay_url_invalid", "Subscriber carry needs an HTTPS MAIL_RELAY_URL without URL credentials.");
  }
  let response: Response;
  try {
    response = await fetch(new URL("/api/managed-mail/subscribers/carry", relay.origin), {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${bindings.MAIL_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ list: "updates", source: wireSource, emails }),
    });
  } catch {
    return failure("relay_unreachable", "Lamp could not reach the relay to confirm subscriber carry. Retry in Move in.");
  }
  const body = await response.json<{ code?: unknown; error?: unknown }>().catch(() => null);
  if (!response.ok) return refusal(response, body?.code ?? body?.error);
  const result = counts.safeParse(body);
  if (!result.success || Object.values(result.data).reduce((sum, value) => sum + value, 0) !== emails.length) {
    return failure("carry_counts_invalid", "The relay returned invalid subscriber carry counts. Retry in Move in to reconcile this batch.");
  }
  return { ok: true, counts: result.data };
}
