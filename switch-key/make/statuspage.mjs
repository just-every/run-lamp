// Folds a neutral history into the answers Statuspage's management API gives on the last day.
const noticeStatus = { 'maintenance.schedule': 'scheduled', 'maintenance.move': 'scheduled', 'maintenance.reminder': 'scheduled', 'maintenance.start': 'in_progress', 'maintenance.complete': 'completed' };
const impacts = ['operational', 'degraded_performance', 'partial_outage', 'major_outage'];
const utc = at => new Date(at).toISOString();

export function statuspageResponses(history) {
  const { page, components, subscribers, events } = history;
  const name = new Map(components.map(row => [row.id, row.name]));
  const records = new Map(), rows = new Map(components.map((row, index) => [row.id, {
    id: row.id, page_id: page.id, group_id: null, created_at: '2025-02-03T09:00:00.000Z', updated_at: '2025-02-03T09:00:00.000Z', group: false,
    name: row.name, description: null, position: index + 1, status: 'operational', showcase: true, only_show_if_degraded: false,
    automation_email: `component+${row.id}@notifications.example.com`, start_date: '2025-02-03',
  }]));
  let serial = 0;
  const notice = (record, event, status, affected, body) => record.incident_updates.unshift({
    id: 'qmu' + String(++serial).padStart(9, '0'), status, body, incident_id: record.id, created_at: utc(event.at), updated_at: utc(event.at), display_at: utc(event.display ?? event.at),
    affected_components: affected, deliver_notifications: event.notify, custom_tweet: null, tweet_id: null, twitter_updated_at: null, wants_twitter_update: false,
  });
  for (const event of events) {
    const key = event.incident ?? event.maintenance;
    if (event.kind === 'component.rename') {
      name.set(event.component, event.name);
      Object.assign(rows.get(event.component), { name: event.name, updated_at: utc(event.at) });
    } else if (event.kind === 'incident.update') {
      if (!records.has(key)) records.set(key, { id: key, page_id: page.id, name: event.title, status: event.status, impact: 'none', impact_override: null,
        created_at: utc(event.started ?? event.at), started_at: utc(event.started ?? event.at), updated_at: utc(event.at), monitoring_at: null, resolved_at: null, shortlink: `https://stspg.example.com/${key}`,
        scheduled_for: null, scheduled_until: null, reminder_intervals: null, backfilled: event.backfilled === true, postmortem_body: null, postmortem_published_at: null, postmortem_notified_subscribers: false,
        states: new Map(), incident_updates: [] });
      const record = records.get(key);
      const affected = Object.entries(event.components).map(([code, next]) => ({ code, name: name.get(code), old_status: record.states.get(code) ?? 'operational', new_status: next }));
      for (const row of affected) record.states.set(row.code, row.new_status);
      const worst = Math.max(0, ...affected.map(row => impacts.indexOf(row.new_status)));
      if (worst > ['none', 'minor', 'major', 'critical'].indexOf(record.impact)) record.impact = ['none', 'minor', 'major', 'critical'][worst];
      notice(record, event, event.status, affected.length ? affected : null, event.body);
      Object.assign(record, { status: event.status, updated_at: utc(event.at), resolved_at: event.status === 'resolved' ? utc(event.display ?? event.at) : null, ...(event.status === 'monitoring' ? { monitoring_at: utc(event.at) } : {}) });
    } else if (event.kind === 'incident.edit') {
      const record = records.get(key);
      Object.assign(record.incident_updates.at(-event.update), { body: event.body, updated_at: utc(event.at) });
      record.updated_at = utc(event.at);
    } else if (event.kind === 'incident.resolve_without_update') {
      Object.assign(records.get(key), { status: 'resolved', resolved_at: utc(event.at), updated_at: utc(event.at) });
    } else if (event.kind === 'incident.postmortem') {
      Object.assign(records.get(key), { status: 'postmortem', postmortem_body: event.body, postmortem_body_last_updated_at: utc(event.at), postmortem_published_at: utc(event.at), postmortem_notified_subscribers: event.notify, updated_at: utc(event.at) });
    } else if (event.kind.endsWith('.delete')) records.delete(key);
    else if (noticeStatus[event.kind]) {
      if (!records.has(key)) records.set(key, { id: key, page_id: page.id, name: event.title, status: 'scheduled', impact: 'maintenance', impact_override: null, created_at: utc(event.at), started_at: null, updated_at: utc(event.at), monitoring_at: null, resolved_at: null,
        shortlink: `https://stspg.example.com/${key}`, scheduled_for: null, scheduled_until: null, scheduled_remind_prior: event.remind, scheduled_reminded_at: null, scheduled_auto_in_progress: event.auto_start, scheduled_auto_completed: event.auto_complete,
        auto_transition_deliver_notifications_at_start: event.notify_at_start, auto_transition_deliver_notifications_at_end: event.notify_at_end, auto_transition_to_maintenance_state: true, auto_transition_to_operational_state: true,
        reminder_intervals: null, postmortem_body: null, postmortem_published_at: null, states: new Map(event.components.map(id => [id, 'operational'])), incident_updates: [] });
      const record = records.get(key), status = noticeStatus[event.kind];
      if (event.starts) Object.assign(record, { scheduled_for: event.starts, scheduled_until: event.ends });
      if (event.kind === 'maintenance.reminder') { record.scheduled_reminded_at = utc(event.at); continue; }
      const next = { scheduled: null, in_progress: 'under_maintenance', completed: 'operational' }[status];
      const affected = [...record.states].map(([code, old_status]) => ({ code, name: name.get(code), old_status, new_status: next ?? old_status }));
      for (const row of affected) record.states.set(row.code, row.new_status);
      notice(record, event, status, affected, event.body);
      Object.assign(record, { status, updated_at: utc(event.at), ...(status === 'in_progress' ? { started_at: utc(event.at) } : {}), resolved_at: status === 'completed' ? utc(event.at) : null });
    }
  }
  // An incident names its components as they are called on the day of the export.
  const finished = [...records.values()].reverse().map(({ states, ...record }) => ({ ...record, components: [...states.keys()].map(id => rows.get(id)) }));
  const list = state => subscribers.filter(row => (row.left ? 'unsubscribed' : row.state ?? 'active') === state).map(row => subscriber(row, row.joined ? utc(row.joined) : '2026-03-02T09:00:00.000Z', state));
  return {
    'page.json': { ...page, page_description: 'Service status of Quillmere Rota.', viewers_must_be_team_members: false, ip_restrictions: null, hidden_from_search: false, allow_page_subscribers: true, allow_incident_subscribers: true, allow_email_subscribers: true, allow_sms_subscribers: true, allow_webhook_subscribers: true },
    'page-access-groups.json': [], 'components.json': [...rows.values()],
    'incidents.json': finished, 'incidents-scheduled.json': finished.filter(row => row.impact === 'maintenance'),
    'subscribers.json': list('active'), 'subscribers-unconfirmed.json': list('unconfirmed'), 'subscribers-quarantined.json': list('quarantined'), 'subscribers-unsubscribed.json': list('unsubscribed'),
  };
}

function subscriber(row, created_at, state) {
  const national = row.channel === 'sms' ? row.address.replace(row.country === 'US' ? '+1' : '+44', '') : null;
  return { id: row.id, skip_confirmation_notification: false, mode: row.channel, email: row.channel === 'email' ? row.address : row.contact ?? null, endpoint: row.channel === 'webhook' ? row.address : null,
    phone_number: national, phone_country: row.country ?? null, display_phone_number: national && row.address, obfuscated_channel_name: null, workspace_name: null,
    quarantined_at: state === 'quarantined' ? '2026-08-11T06:00:00.000Z' : null, purge_at: null, components: row.components, page_access_user_id: null, created_at };
}
