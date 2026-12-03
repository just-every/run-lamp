import { createUlid } from "../../shared/ids";
import type { HeldAlertDigest, HeldAlertsRepository, HeldOperatorAlert } from "./held-alerts.repository";
import { HELD_ALERT_DIGEST_AGE_MS, SUBSCRIBER_NOTICE_PREFIX } from "./mail-off";

interface Envelope { recipients: string[] }

function envelope(row: HeldOperatorAlert): Envelope | null {
  try {
    const payload = JSON.parse(row.payloadJson) as { recipients?: unknown };
    return Array.isArray(payload.recipients) && payload.recipients.every(recipient => typeof recipient === "string") ? { recipients: payload.recipients } : null;
  } catch { return null; }
}

const utc = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

function digestText(count: number, since: string, until: string, overview: string) {
  const span = since === until ? `on ${utc(since)}` : `between ${utc(since)} and ${utc(until)}`;
  return [
    `Lamp held ${count === 1 ? "1 operator alert" : `${count} operator alerts`} for you ${span}, while no mail sender was connected.`,
    "Now that mail is on, they are not sent one by one. Anything still open is on Overview:",
    overview,
  ].join("\n\n");
}

/**
 * When a sender binds: held operator alerts older than a day go as one digest per current operator (frozen
 * recipients that are still active operators; removed ones get nothing), younger ones are due again on their
 * own, and rows an operator dismissed complete unsent. The subscriber's webhook notice is not an operator
 * alert, so it is released on its own at any age.
 */
export async function settleHeldOperatorAlerts(repository: HeldAlertsRepository, input: { activeOperatorEmails: string[]; appOrigin: string; now: Date }) {
  const held = await repository.list();
  if (!held.length) return;
  const now = input.now.toISOString(), cutoff = new Date(input.now.getTime() - HELD_ALERT_DIGEST_AGE_MS).toISOString();
  const active = new Map(input.activeOperatorEmails.map(email => [email.toLowerCase(), email]));
  const perOperator = new Map<string, { count: number; since: string; until: string }>();
  const digested: string[] = [], dismissed: string[] = [], released: string[] = [];
  for (const row of held) {
    if (row.dismissed) { dismissed.push(row.id); continue; }
    const stored = envelope(row);
    // An unreadable envelope is released so dispatch fails it visibly rather than summarising it away.
    if (row.createdAt >= cutoff || row.aggregateId.startsWith(SUBSCRIBER_NOTICE_PREFIX) || !stored) { released.push(row.id); continue; }
    digested.push(row.id);
    for (const email of new Set(stored.recipients.map(recipient => recipient.toLowerCase()))) {
      if (!active.has(email)) continue;
      const tally = perOperator.get(email);
      if (!tally) perOperator.set(email, { count: 1, since: row.createdAt, until: row.createdAt });
      else { tally.count += 1; tally.until = row.createdAt; }
    }
  }
  // Held rows are read oldest first, so the oldest summarised row names this bind's digests.
  const overview = new URL("/app", input.appOrigin).href;
  const digests: HeldAlertDigest[] = [...perOperator].map(([email, tally]) => ({
    id: createUlid(),
    aggregateId: `held-alert-digest/${digested[0]}/${email}`,
    // From is left to the bound sender at send time, as for every row held while mail was off.
    payloadJson: JSON.stringify({ from: "", recipients: [active.get(email)!], title: `Lamp held ${tally.count === 1 ? "1 operator alert" : `${tally.count} operator alerts`} while mail was off`, text: digestText(tally.count, tally.since, tally.until, overview) }),
  }));
  await repository.settle({ digested, digests, dismissed, released, now });
}
