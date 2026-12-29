import type { ChannelCount, DryRunRow, DryRunScope } from "./schema";

const names = new Map(Object.entries({ email: "Email", sms: "SMS", webhook: "Webhook", slack: "Slack", teams: "Teams" }));
export const channelName = (channel: string) => names.get(channel) ?? channel;
export const number = (value: number) => value.toLocaleString("en-US");
export const list = (counts: ChannelCount[]) => counts.map(({ channel, count }) => `${channelName(channel)} ${number(count)}`).join(" · ");

export function channelsIn(rows: DryRunRow[], scope: DryRunScope | null) {
  const channels = new Set<string>(scope?.groupChannels);
  for (const { old, lamp } of rows) {
    for (const { channel } of old?.reached ?? []) channels.add(channel);
    for (const { channel } of lamp?.reached ?? []) channels.add(channel);
  }
  // Keep Lamp's five channels in view even when a source also has its own channels.
  return [...channels].sort((a, b) => Number(names.has(b)) - Number(names.has(a)));
}

function tally(counts: ChannelCount[]) {
  const channels = new Map<string, { sum: number; peak: number; notices: number }>();
  for (const { channel, count } of counts) {
    const prior = channels.get(channel) ?? { sum: 0, peak: 0, notices: 0 };
    channels.set(channel, { sum: prior.sum + count, peak: Math.max(prior.peak, count), notices: prior.notices + 1 });
  }
  return channels;
}

/** A peak describes one notice. A sum can count a subscription again on every update.
 * Neither identifies a person, even when the numbers on both pages agree. */
export function channelSummary(rows: DryRunRow[], scope: DryRunScope | null) {
  const old = rows.flatMap(row => row.old ?? []);
  const reported = tally(old.flatMap(row => row.estimated ? [] : row.reached));
  const estimates = tally(old.flatMap(row => row.estimated ? row.reached : []));
  const eligible = tally(rows.flatMap(row => row.lamp?.reached ?? []));
  const quiet = old.filter(row => row.notified === false).length;
  const channels = channelsIn(rows, scope);
  const notices = old.filter(row => row.notified !== false || row.reached.length).length;
  const summary = (field: "sum" | "peak") => {
    const previous = [], modeled = [];
    for (const channel of channels.slice(0, 5)) {
      const name = channelName(channel), known = reported.get(channel), estimate = estimates.get(channel);
      const missing = notices - (known?.notices ?? 0) - (estimate?.notices ?? 0);
      const parts = [];
      if (known) parts.push(`${number(known[field])} reported`);
      if (estimate) parts.push(`${number(estimate[field])} estimated`);
      if (missing > 0) parts.push(parts.length ? `unknown on ${missing} ${missing === 1 ? "notice" : "notices"}` : "unknown");
      if (parts.length) previous.push(`${name} ${parts.join(", ")}`);
      const value = eligible.get(channel);
      const unavailable = !names.has(channel) ? "unsupported"
        : !scope ? "unknown"
        : scope.disconnected.some(key => key === channel) ? "disconnected"
        : scope.groupChannels.includes(channel) ? "0 eligible" : "no group in model";
      modeled.push(`${name} ${value ? `${number(value[field])} eligible` : unavailable}`);
    }
    if (quiet) previous.push(`${quiet} marked quiet`);
    const more = channels.length > 5 ? " · See other channels in the report" : "";
    return {
      old: (previous.join(" · ") || "Unknown") + more,
      new: (modeled.join(" · ") || "0 eligible page subscriptions") + more,
    };
  };
  return { sum: summary("sum"), peak: summary("peak"), copies: rows.reduce((sum, row) => sum + (row.lamp?.messages ?? 0), 0) };
}
