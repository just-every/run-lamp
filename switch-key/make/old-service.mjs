// What the old service did with each event, by the rules stated in run.md.
const ms = Date.parse;
const reminderLead = 60 * 60_000;

/** Subscribers who were active at that moment and follow the whole page or one of these components. */
export function audience(subscribers, components, at) {
  return subscribers.filter(row => !row.state && (!row.joined || ms(row.joined) <= ms(at)) && (!row.left || ms(row.left) > ms(at))
    && (!row.components.length || row.components.some(id => components.includes(id)))).map(row => row.id);
}

/** Adds the notices the old service sent by itself: reminder, start and end of a window. */
export function withAutomaticNotices(events) {
  const windows = new Map(), automatic = [];
  for (const event of events) {
    if (event.kind === 'maintenance.schedule') windows.set(event.maintenance, { ...event });
    if (event.kind === 'maintenance.move') Object.assign(windows.get(event.maintenance), { starts: event.starts, ends: event.ends, movedAt: event.at });
    if (event.kind === 'maintenance.delete') windows.delete(event.maintenance);
  }
  for (const row of windows.values()) {
    const base = { maintenance: row.maintenance, automatic: true };
    if (row.remind && ms(row.starts) - reminderLead > ms(row.movedAt ?? row.at)) automatic.push({ ...base, kind: 'maintenance.reminder', at: before(row.starts), notify: true, body: 'This maintenance starts in 60 minutes.' });
    if (row.auto_start) automatic.push({ ...base, kind: 'maintenance.start', at: row.starts, notify: row.notify_at_start, body: 'Scheduled maintenance is currently in progress.' });
    if (row.auto_complete) automatic.push({ ...base, kind: 'maintenance.complete', at: row.ends, notify: row.notify_at_end, body: 'The scheduled maintenance has been completed.' });
  }
  return [...events, ...automatic].sort((a, b) => ms(a.at) - ms(b.at));
}

function before(iso) {
  const zone = iso.slice(-6), shift = (zone[0] === '-' ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(4))) * 60_000;
  return new Date(ms(iso) - reminderLead + shift).toISOString().slice(0, 19) + zone;
}

/** Who the old service told, event by event. A reminder goes by email and text message, not to webhooks. */
export function told(events, subscribers) {
  const scope = new Map();
  return events.map(event => {
    const key = event.incident ?? event.maintenance;
    if (!key) return event;
    const chosen = Array.isArray(event.components) ? event.components : Object.keys(event.components ?? {});
    const components = [...new Set([...(scope.get(key) ?? []), ...chosen])];
    scope.set(key, components);
    if (!event.notify) return { ...event, told: [] };
    const reached = audience(subscribers, components, event.at);
    return { ...event, told: event.kind === 'maintenance.reminder' ? reached.filter(id => subscribers.find(row => row.id === id).channel !== 'webhook') : reached };
  });
}
