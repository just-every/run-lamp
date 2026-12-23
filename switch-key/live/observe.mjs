// Turns what crossed the network edge and what Lamp stored into one list of notices, without Lamp's own random ids.

const local = zone => {
  const format = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' });
  const offset = new Intl.DateTimeFormat('en', { timeZone: zone, timeZoneName: 'longOffset' });
  return at => format.format(at).replace(' ', 'T') + (offset.formatToParts(at).find(part => part.type === 'timeZoneName').value.replace('GMT', '') || '+00:00');
};

/** `records` maps the history's ids to Lamp's. Whatever Lamp opened by itself is named after the event that caused it. */
export async function observe(lamp, history, { records, component }) {
  const time = local(history.page.time_zone);
  const all = async sql => (await lamp.db.prepare(sql).all()).results;
  const name = new Map([...records].map(([ours, theirs]) => [theirs, ours]));
  const components = new Map([...component].map(([ours, theirs]) => [theirs, ours]));
  const deliveries = new Map((await all(`SELECT r.id, COALESCE(u.incident_id, p.incident_id) AS incident, r.maintenance_id AS maintenance, u.lifecycle, u.automation_attribution AS automatic,
      n.kind AS notice, c.component_id AS component, c.new_state AS state, r.incident_report_id AS report
    FROM notification_delivery_records r LEFT JOIN incident_updates u ON u.id=r.incident_update_id LEFT JOIN incident_reports p ON p.id=r.incident_report_id
      LEFT JOIN maintenance_notices n ON n.id=r.notification_event_id LEFT JOIN component_notification_events c ON c.id=r.component_event_id`)).map(row => [row.id, row]));
  const people = new Map(history.subscribers.toReversed().map(row => [row.address.toLowerCase(), row.id]));
  const about = row => {
    if (!row) return { about: 'no subscriber notice' };
    if (row.component) return { about: 'component ' + components.get(row.component), kind: 'component is now ' + row.state };
    if (row.maintenance) return { about: name.get(row.maintenance), kind: 'maintenance ' + row.notice };
    return { about: name.get(row.incident) ?? 'opened by Lamp', kind: row.report ? 'report' : (row.automatic ? 'automatic ' : '') + row.lifecycle };
  };
  const notices = new Map();
  for (const mail of lamp.sent) {
    const delivery = deliveries.get(mail.key.replace(/^notification\//, ''));
    const what = about(delivery);
    const row = { at: time(mail.at), during: mail.during, ...what, subject: delivery || mail.channel === 'webhook' ? undefined : mail.subject, to: {} };
    const key = JSON.stringify(row);
    if (!notices.has(key)) notices.set(key, row);
    // The window as the reader sees it, so that a clock change can be checked.
    if (delivery?.maintenance && mail.channel === 'email') notices.get(key).window ??= mail.text.split('\n').filter(line => /UTC/.test(line)).join(' | ');
    const list = notices.get(key).to[mail.channel] ??= [];
    for (const to of mail.to) list.push(people.get(to.toLowerCase()) ?? (to.endsWith('@example.test') ? 'owner' : to));
  }
  for (const row of notices.values()) for (const list of Object.values(row.to)) list.sort();
  const kept = [...notices.values()].filter(row => row.during !== 'setup' && !/sign in|sign-in/i.test(row.subject ?? ''));
  const stored = {
    subscribers: await all(`SELECT channel, state, count(*) AS count FROM subscriber_directory GROUP BY channel, state ORDER BY channel, state`),
    notices_by_outcome: await all(`SELECT channel, outcome, count(*) AS count FROM notification_delivery_records GROUP BY channel, outcome ORDER BY channel, outcome`),
    texts_waiting: await all(`SELECT kind, outcome, count(*) AS count, min(queued_at) AS first, max(queued_at) AS last FROM sms_deliveries GROUP BY kind, outcome ORDER BY kind`),
    incidents: (await all(`SELECT id, title, lifecycle, opened_at, resolved_at FROM incidents ORDER BY opened_at, id`)).map(({ id, ...row }) => ({ id: name.get(id) ?? 'opened by Lamp', ...row })),
    maintenance: (await all(`SELECT id, title, state, starts_at, ends_at FROM maintenance ORDER BY starts_at, id`)).map(({ id, ...row }) => ({ id: name.get(id), ...row })),
  };
  return { notices: kept.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || JSON.stringify(a).localeCompare(JSON.stringify(b))), stored };
}
