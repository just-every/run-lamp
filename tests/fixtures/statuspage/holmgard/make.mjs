// Writes the saved Statuspage responses of an invented hosting company.
//   node tests/fixtures/statuspage/holmgard/make.mjs --out DIR [--now 2026-12-22T09:00:00Z]
// The same --now gives the same bytes. Give the current time to rehearse a move
// today: the open incident starts that morning and the maintenance is two days on.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

export const PAGE = 'hg0page00001';
const ZONE = 'Europe/Stockholm';

export function company(nowText = '2026-12-22T09:00:00Z') {
  const now = Math.floor(Date.parse(nowText) / 60_000) * 60_000;
  let seed = 20261222;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const pick = list => list[Math.floor(random() * list.length)];
  const id = (kind, n) => `hg${kind}${String(n).padStart(12 - 2 - kind.length, '0')}`;
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  // Statuspage writes a time with the page zone's offset. The page was on UTC
  // for its first months, so its oldest rows carry Z.
  const utcUntil = now - 480 * DAY;
  const iso = at => {
    if (at < utcUntil) return new Date(at).toISOString();
    const name = new Intl.DateTimeFormat('en', { timeZone: ZONE, timeZoneName: 'longOffset' }).formatToParts(at)
      .find(part => part.type === 'timeZoneName').value.slice(3) || '+00:00';
    const minutes = (name[0] === '-' ? -1 : 1) * (Number(name.slice(1, 3)) * 60 + Number(name.slice(4)));
    return new Date(at + minutes * MIN).toISOString().replace('Z', name);
  };
  const date = at => new Date(at).toISOString().slice(0, 10);
  const born = now - 900 * DAY;

  const page = {
    id: PAGE, created_at: iso(born), updated_at: iso(now - 3 * DAY), name: 'Holmgård Hosting',
    page_description: 'Drift och underhåll för Holmgård Hosting. Status in Swedish and English.', headline: '', branding: 'premium',
    subdomain: 'holmgard', domain: 'status.holmgard.example.net', url: 'https://www.holmgard.example.net', support_url: 'https://www.holmgard.example.net/hjälp',
    hidden_from_search: false, allow_page_subscribers: true, allow_incident_subscribers: true, allow_email_subscribers: true,
    allow_sms_subscribers: true, allow_rss_atom_feeds: true, allow_webhook_subscribers: true,
    notifications_from_email: 'status@holmgard.example.net', notifications_email_footer: 'Holmgård Hosting AB · Frågor? Svara inte på detta mejl, skriv till support@holmgard.example.net.',
    activity_score: 412, twitter_username: '', viewers_must_be_team_members: false, ip_restrictions: null,
    city: 'Göteborg', state: '', country: 'Sweden', time_zone: ZONE,
    css_body_background_color: '#ffffff', css_font_color: '#1d2a33', css_light_font_color: '#8a969e', css_greens: '#2f855a', css_yellows: '#d69e2e',
    css_oranges: '#dd6b20', css_blues: '#2b6cb0', css_reds: '#c53030', css_border_color: '#e2e8f0', css_graph_color: '#2b6cb0', css_link_color: '#1f5fa8', css_no_data: '#cbd5e0',
    favicon_logo: { updated_at: iso(born), original_url: 'https://assets.holmgard.example.net/favicon.png', size: 1406, normal_url: 'https://assets.holmgard.example.net/favicon-n.png', retina_url: 'https://assets.holmgard.example.net/favicon-r.png' },
    transactional_logo: null, hero_cover: null, email_logo: null, twitter_logo: null,
  };

  // Two groups hold an "API", two places have "Backups": the names repeat, as they do on real pages.
  const layout = [
    ['Webbhotell', 'Shared hosting', ['Web servers', 'Databases', 'PHP workers', 'File transfer (SFTP)', 'Backups']],
    ['Virtual servers', null, ['Göteborg VPS', 'Nürnberg VPS', 'Kraków VPS', '東京 VPS', 'Block storage', 'Backups', 'API']],
    ['E-post', 'Mail', ['Inbound mail', 'Outbound mail', 'Webmail', 'Spam filter']],
    ['Domains & DNS', 'Registrations and name servers', ['Name servers', 'Domain registration', 'DNSSEC signing', 'API']],
    ['Customer area', null, ['Kundzon login', 'Billing & invoices']],
    [null, null, ['Company website', 'Phone support']],
  ];
  const groups = [], components = [];
  let position = 0, number = 0;
  layout.forEach(([name, description, members], g) => {
    const groupId = name ? id('g', g + 1) : null;
    const stamps = { created_at: iso(born + g * HOUR), updated_at: iso(born + g * HOUR) };
    if (name) position++;
    const rows = members.map((member, index) => ({
      id: id('c', ++number), page_id: PAGE, group_id: groupId, created_at: iso(born + number * HOUR), updated_at: iso(now - (number % 9) * DAY),
      group: false, name: member, description: [2, 8, 15].includes(number) ? null : member === '東京 VPS' ? 'アジア向け仮想サーバー' : `${member}${name ? ' · ' + name : ''}`,
      position: name ? index + 1 : ++position, status: 'operational', showcase: member !== 'Phone support', only_show_if_degraded: member === 'DNSSEC signing',
      automation_email: `component+${id('a', number)}@notifications.example.net`, start_date: number % 7 === 0 ? null : date(born),
    }));
    if (name) {
      groups.push({ id: groupId, page_id: PAGE, name, description, components: rows.map(row => row.id), position, ...stamps });
      components.push({ id: groupId, page_id: PAGE, group_id: null, ...stamps, group: true, name, description, position, status: 'operational', showcase: false, only_show_if_degraded: false, automation_email: null, start_date: null });
    }
    components.push(...rows);
  });
  const real = components.filter(row => !row.group);
  const named = (name, group) => real.find(row => row.name === name && (!group || row.group_id === groups.find(g => g.name === group).id));
  // A component deleted on Statuspage last winter. Old updates still name it.
  const retired = { id: id('c', 99), name: 'Legacy FTP' };

  let updateNumber = 0;
  const update = (incident, status, at, body, affected = [], extra = {}) => ({
    id: id('u', ++updateNumber), status, body, incident_id: incident, created_at: iso(at), updated_at: iso(at), display_at: iso(at),
    affected_components: affected.map(([row, before, after]) => ({ code: row.id, name: row.name, old_status: before, new_status: after })),
    deliver_notifications: true, custom_tweet: null, tweet_id: null, ...extra,
  });
  const incident = (key, name, impact, created, rows, updates, extra = {}) => {
    const last = updates.at(-1);
    return {
      id: key, components: rows, created_at: iso(created), impact, impact_override: null, incident_updates: updates.reverse(), metadata: {},
      monitoring_at: updates.find(row => row.status === 'monitoring')?.display_at ?? null, name, page_id: PAGE,
      postmortem_body: null, postmortem_body_last_updated_at: null, postmortem_ignored: false, postmortem_notified_subscribers: false, postmortem_notified_twitter: false, postmortem_published_at: null,
      resolved_at: ['resolved', 'postmortem'].includes(last.status) ? last.display_at : null, scheduled_auto_completed: false, scheduled_auto_in_progress: false,
      scheduled_for: null, scheduled_remind_prior: false, scheduled_reminded_at: null, scheduled_until: null,
      shortlink: `https://stspg.example/${key[2]}${key.slice(-5)}`, started_at: iso(created), status: last.status, updated_at: last.updated_at, reminder_intervals: null, ...extra,
    };
  };

  const incidents = [];
  const stories = [
    ['Slow web servers', 'Vissa webbplatser svarar långsamt. Some sites answer slowly.', 'Web servers'],
    ['Databases unreachable for some customers', 'En databasserver har startat om. One database server restarted.', 'Databases'],
    ['Outbound mail delayed', 'Utgående e-post köas och levereras senare; inget går förlorat. Mail is queued, nothing is lost.', 'Outbound mail'],
    ['Nürnberg VPS: Netzwerkstörung', 'Ein Teil der Server in Nürnberg ist nicht erreichbar.', 'Nürnberg VPS'],
    ['東京 VPS 接続障害', '東京リージョンで接続できない場合があります。', '東京 VPS'],
    ['Kundzon login errors', 'Inloggning kan misslyckas. Sign-in may fail.', 'Kundzon login'],
    ['Kraków VPS — awaria sieci', 'Część serwerów w Krakowie jest niedostępna. Pracujemy nad rozwiązaniem.', 'Kraków VPS'],
    ['Name servers answering slowly', 'Lookups took up to two seconds from some networks.', 'Name servers'],
  ];
  for (let n = 1; n <= 72; n++) {
    const start = now - Math.round((548 - n * 7.4) * DAY) + Math.floor(random() * 20) * HOUR + Math.floor(random() * 60) * MIN;
    const [title, body, where] = stories[n % stories.length];
    const row = named(where), bad = pick(['degraded_performance', 'partial_outage', 'major_outage']);
    const key = id('i', n), minutes = 25 + Math.floor(random() * 200);
    const updates = [update(key, 'investigating', start, body, [[row, 'operational', bad]])];
    if (n % 3) updates.push(update(key, 'identified', start + minutes * 0.4 * MIN, 'Felet är hittat. We found the cause and are fixing it.', [[row, bad, bad]]));
    updates.push(update(key, 'monitoring', start + minutes * 0.8 * MIN, 'Åtgärdat, vi övervakar. Fixed; we are watching it.', [[row, bad, 'operational']]));
    updates.push(update(key, 'resolved', start + minutes * MIN, 'Löst. Resolved.', [[row, 'operational', 'operational']]));
    const item = incident(key, title, { degraded_performance: 'minor', partial_outage: 'major', major_outage: 'critical' }[bad], start, [row], updates);
    if (n % 9 === 0) {
      Object.assign(item, { postmortem_body: `## What happened\n\nThe ${where} service failed for **${minutes} minutes**.\n\n- Cause: a full disk on node ${n}\n- Fix: [runbook](https://wiki.holmgard.example.net/rb/${n})\n\nVi beklagar störningen.`, postmortem_body_last_updated_at: iso(start + 2 * DAY) });
      // One was written and never published.
      if (n !== 63) Object.assign(item, { postmortem_published_at: iso(start + 2 * DAY), postmortem_notified_subscribers: true, status: 'postmortem' });
    }
    incidents.push(item);
  }
  // The outage customers still ask about, last year: long, with one very large update.
  const lastYear = now - 385 * DAY, storage = named('Block storage'), vps = named('Göteborg VPS'), big = id('i', 201);
  const log = Array.from({ length: 150 }, (_, n) => `${String(n + 1).padStart(3, '0')}. Volume vol-gbg-${1000 + n} checked and attached; owner told by ticket HG-${41000 + n}.`).join('\n');
  incidents.push(incident(big, 'Storage failure in Göteborg', 'critical', lastYear, [vps, storage], [
    update(big, 'investigating', lastYear, 'Block storage in Göteborg stopped answering. Servers using it are down.', [[storage, 'operational', 'major_outage'], [vps, 'operational', 'major_outage']]),
    update(big, 'identified', lastYear + 50 * MIN, 'Two storage controllers failed within minutes of each other. We are restoring from the third copy.', [[storage, 'major_outage', 'major_outage'], [vps, 'major_outage', 'partial_outage']]),
    update(big, 'monitoring', lastYear + 7 * HOUR, `Every volume is back. The full list:\n\n${log}`, [[storage, 'major_outage', 'operational'], [vps, 'partial_outage', 'operational']]),
    update(big, 'resolved', lastYear + 9 * HOUR + 12 * MIN, 'All volumes are healthy. Credits of 10% for December are on the next invoice.', []),
  ], { status: 'postmortem', postmortem_body: 'Both controllers ran firmware 7.2.1, which stops after 497 days of uptime. We now restart controllers one at a time every quarter.\n\n| Volume | Lost data |\n| --- | --- |\n| all | none |', postmortem_published_at: iso(lastYear + 4 * DAY), postmortem_body_last_updated_at: iso(lastYear + 4 * DAY), postmortem_notified_subscribers: true }));
  // The retired component, a page-wide notice, a backfilled entry and the same report filed twice.
  const old = now - 430 * DAY, ftp = id('i', 202);
  incidents.push(incident(ftp, 'Legacy FTP switched off', 'none', old, [], [update(ftp, 'resolved', old, 'Legacy FTP is closed. Use SFTP.', [[retired, 'operational', 'operational']])]));
  const wide = id('i', 203), wideAt = now - 210 * DAY;
  incidents.push(incident(wide, 'Phishing mail in our name', 'none', wideAt, [], [
    update(wide, 'investigating', wideAt, 'Mail asking for your Kundzon password is not from us. Our systems are not affected.', []),
    update(wide, 'resolved', wideAt + 2 * DAY, 'The sending site is taken down.', []),
  ]));
  const back = id('i', 204), backAt = now - 95 * DAY;
  incidents.push(incident(back, 'Webmail search returned nothing', 'minor', backAt, [named('Webmail')], [
    update(back, 'resolved', backAt, 'Search in Webmail was empty between 02:10 and 04:40. Entered afterwards.', [[named('Webmail'), 'operational', 'operational']], { created_at: iso(backAt + 3 * DAY), updated_at: iso(backAt + 3 * DAY), deliver_notifications: false }),
  ], { created_at: iso(backAt + 3 * DAY), started_at: iso(backAt) }));
  for (const n of [205, 206]) {
    const key = id('i', n), at = now - 140 * DAY + (n - 205) * 6 * MIN;
    incidents.push(incident(key, 'Billing & invoices unavailable', 'major', at, [named('Billing & invoices')], [
      update(key, 'investigating', at, 'Invoices cannot be opened.', [[named('Billing & invoices'), 'operational', 'partial_outage']]),
      update(key, 'resolved', at + 40 * MIN, n === 205 ? 'Invoices open again.' : 'Duplicate of the notice above.', [[named('Billing & invoices'), 'partial_outage', 'operational']]),
    ]));
  }

  // Open on the day.
  const live = id('i', 301), liveAt = now - 95 * MIN, nur = named('Nürnberg VPS'), api = named('API', 'Virtual servers');
  nur.status = 'partial_outage'; api.status = 'degraded_performance';
  incidents.push(incident(live, 'Nürnberg VPS: packet loss', 'major', liveAt, [nur, api], [
    update(live, 'investigating', liveAt, 'Some servers in Nürnberg lose packets. Vi undersöker.', [[nur, 'operational', 'partial_outage']]),
    update(live, 'identified', liveAt + 35 * MIN, 'A carrier line is failing. We are moving traffic to the second carrier. Nästa uppdatering inom 60 minuter.', [[nur, 'partial_outage', 'partial_outage'], [api, 'operational', 'degraded_performance']]),
  ], { resolved_at: null }));

  const window = (key, name, start, hours, rows, status, updates, extra = {}) => incident(key, name, 'maintenance', start - 6 * DAY, rows, updates, {
    status, scheduled_for: iso(start), scheduled_until: iso(start + hours * HOUR), scheduled_remind_prior: true, scheduled_auto_in_progress: true, scheduled_auto_completed: true,
    auto_transition_deliver_notifications_at_start: true, auto_transition_deliver_notifications_at_end: true, auto_transition_to_maintenance_state: true, auto_transition_to_operational_state: true,
    started_at: null, resolved_at: status === 'completed' ? iso(start + hours * HOUR) : null, ...extra,
  });
  const scheduled = [];
  for (let n = 1; n <= 17; n++) {
    const key = id('m', n), start = now - (530 - n * 30) * DAY + 13 * HOUR, row = pick(real), hours = pick([1, 2, 3]);
    scheduled.push(window(key, `Planerat underhåll: ${row.name}`, start, hours, [row], 'completed', [
      update(key, 'scheduled', start - 6 * DAY, `Vi uppdaterar ${row.name}. Short interruptions are possible.`),
      update(key, 'in_progress', start, 'Scheduled maintenance is currently in progress. We will provide updates as necessary.', [[row, 'operational', 'under_maintenance']]),
      update(key, 'completed', start + hours * HOUR, 'The scheduled maintenance has been completed.', [[row, 'under_maintenance', 'operational']]),
    ]));
  }
  // Nobody pressed Complete on this one eight months ago.
  const forgotten = id('m', 50), forgottenAt = now - 240 * DAY;
  scheduled.push(window(forgotten, 'Spam filter rule update', forgottenAt, 1, [named('Spam filter')], 'scheduled', [update(forgotten, 'scheduled', forgottenAt - 6 * DAY, 'New filter rules. No interruption expected.')],
    { scheduled_auto_in_progress: false, scheduled_auto_completed: false, scheduled_remind_prior: false }));
  const nextAt = Math.floor((now + 2 * DAY) / DAY) * DAY + 22 * HOUR, next = id('m', 60), dbs = named('Databases'), php = named('PHP workers');
  scheduled.push(window(next, 'Database upgrade, shared hosting', nextAt, 3, [dbs, php], 'scheduled', [
    update(next, 'scheduled', now - 4 * DAY, 'Vi uppgraderar databaserna natten mot fredag. Each site is unavailable for up to ten minutes.'),
  ]));
  const newestFirst = (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at);

  // 900 subscribers. Destinations are reserved test names and numbers.
  const cohorts = { active: [], unconfirmed: [], quarantined: [], unsubscribed: [] };
  let subscriberNumber = 0;
  const choices = () => random() < 0.45 ? [] : [...new Set(Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(real).id))].sort();
  const subscriber = (cohort, mode, address, extra = {}) => {
    const n = ++subscriberNumber, at = born + Math.floor(random() * 880) * DAY + n * MIN;
    const row = { id: id('s', n), mode, created_at: iso(at), skip_confirmation_notification: false, quarantined_at: cohort === 'quarantined' ? iso(now - (5 + n % 60) * DAY) : null, purge_at: ['quarantined', 'unsubscribed'].includes(cohort) ? iso(now + (10 + n % 60) * DAY) : null, components: choices(), ...address, ...extra };
    cohorts[cohort].push(row);
    return row;
  };
  const firsts = ['åsa', 'jürgen', 'zofia', 'mikael', 'yuki', 'renée', 'olof', 'siân', 'tomás', 'ines'];
  const plain = word => word.normalize('NFD').replace(/\p{M}/gu, '');
  const email = n => ({ email: `${plain(firsts[n % 10])}.${n}@${['kund.example.com', 'byra.example.org', 'shop.example.net'][n % 3]}` });
  const phone = n => n <= 76 && n % 4 === 1 ? { phone_country: 'SE', phone_number: `7017406${String(5 + n).padStart(2, '0')}`, display_phone_number: `+46 70 174 06 ${String(5 + n).padStart(2, '0')}` }
    : n % 3 === 0 ? { phone_country: 'US', phone_number: `202555${String(100 + n % 100).padStart(4, '0')}`, display_phone_number: `+1 (202) 555-${String(100 + n % 100).padStart(4, '0')}` }
    : { phone_country: 'GB', phone_number: `7700900${String(n).padStart(3, '0')}`, display_phone_number: `+44 7700 900${String(n).padStart(3, '0')}` };
  const hook = n => ({ email: `ops.${n}@byra.example.org`, endpoint: `https://hooks.byra.example.org/statuspage/${n}` });
  for (let n = 1; n <= 672; n++) subscriber('active', 'email', email(n));
  for (let n = 1; n <= 76; n++) subscriber('active', 'sms', phone(n));
  for (let n = 1; n <= 44; n++) subscriber('active', 'webhook', hook(n));
  for (let n = 1; n <= 46; n++) subscriber('unconfirmed', 'email', email(1000 + n));
  for (let n = 1; n <= 6; n++) subscriber('unconfirmed', 'sms', phone(200 + 3 * n + 1));
  for (let n = 1; n <= 9; n++) subscriber('quarantined', 'email', email(1100 + n));
  for (let n = 1; n <= 3; n++) subscriber('quarantined', 'webhook', hook(100 + n));
  for (let n = 1; n <= 28; n++) subscriber('unsubscribed', 'email', email(1200 + n));
  for (let n = 1; n <= 8; n++) subscriber('unsubscribed', 'sms', phone(300 + 3 * n + 1));
  // The mess. Same person in capitals, a second row with other choices, two who
  // left and came back, one who left under other capitals, and an old row with
  // no creation date.
  subscriber('active', 'email', { email: 'Asa.10@Byra.example.org' }, { components: [named('Webmail').id] });
  const twice = subscriber('active', 'email', email(20), { components: [named('Databases').id] });
  cohorts.active.find(row => row.email === twice.email).components = [named('Web servers').id];
  subscriber('unsubscribed', 'email', email(30), { created_at: iso(born + DAY) });
  subscriber('unsubscribed', 'email', { email: 'JURGEN.31@byra.example.org' }, { created_at: iso(born + DAY) });
  subscriber('unsubscribed', 'email', { email: 'Tomas.1048@Byra.Example.org' });
  subscriber('active', 'webhook', { ...hook(1), email: 'second@byra.example.org' }, { components: [named('API', 'Domains & DNS').id] });
  delete subscriber('active', 'email', { email: 'first.customer@kund.example.com' }, { components: [] }).created_at;
  subscriber('active', 'email', { email: 'drift+status@holmgard.example.net' }, { components: [] });

  const followers = [
    { mode: 'email', email: 'nurnberg.only@kund.example.com' }, { mode: 'email', email: cohorts.active[4].email },
    { mode: 'sms', ...phone(401) }, { mode: 'webhook', ...hook(200) },
  ].map((row, n) => ({ id: id('f', n + 1), incident_id: live, created_at: iso(liveAt + (n + 5) * MIN), quarantined_at: null, purge_at: null, skip_confirmation_notification: false, ...row }));

  const folder = [{ id: id('tg', 1), name: 'Incidents' }, { id: id('tg', 2), name: 'Underhåll' }];
  const template = (n, group, name, title, body, update_status, rows, notify = true) => ({ id: id('t', n), page_id: PAGE, name, title, body, group_id: group?.id ?? null, update_status, should_tweet: false, should_send_notifications: notify, components: rows });
  const templates = [
    template(1, folder[0], 'Network loss', '[REGION] VPS: packet loss', 'Some servers in [REGION] lose packets. Vi undersöker.\n\nNext update within 60 minutes.', 'investigating', [nur]),
    template(2, folder[0], 'Mail queue', 'Outbound mail delayed', 'Utgående e-post köas; inget går förlorat.\n\nNext update within 60 minutes.', 'identified', [named('Outbound mail')]),
    template(3, folder[0], 'Database restart', 'Databases unreachable for some customers', 'En databasserver har startat om.', 'investigating', [dbs]),
    template(4, folder[0], 'All clear', 'Resolved', 'Löst. Resolved. Tack för tålamodet.', 'resolved', []),
    template(5, folder[1], 'Monthly patching', 'Planerat underhåll: [SERVICE]', 'Vi uppdaterar [SERVICE]. Short interruptions are possible.', 'scheduled', []),
    template(6, null, 'OLD do not use', 'Legacy FTP', 'See Legacy FTP.', 'investigating', [], false),
  ];

  // The API answers at most six calendar months per request, so three for 18 months.
  const uptime = [];
  const month = at => { const day = new Date(at); return Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1); };
  const plus = (at, months) => { const day = new Date(at); return Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + months, 1); };
  const first = plus(month(now), -17);
  for (const row of real.filter(item => item.showcase)) for (let part = 0; part < 3; part++) {
    const from = plus(first, part * 6), to = Math.min(plus(from, 6) - DAY, Math.floor(now / DAY) * DAY - DAY);
    const seconds = (to - from) / 1000 + 86_400, major = Math.floor(random() * 9000), partial = Math.floor(random() * 20_000);
    uptime.push({ id: row.id, name: row.name, range_start: date(from), range_end: date(to), uptime_percentage: Number((100 - (major + partial * 0.3) / seconds * 100).toFixed(4)), major_outage: major, partial_outage: partial, warnings: [] });
  }

  const files = {};
  const paged = (name, rows) => { for (let at = 0, n = 1; at <= rows.length; at += 100, n++) files[n === 1 ? `${name}.json` : `${name}-${n}.json`] = rows.slice(at, at + 100); };
  files['page.json'] = page;
  files['page-access-groups.json'] = [];
  files['component-groups.json'] = groups;
  paged('components', components);
  paged('incidents', [...incidents, ...scheduled].sort(newestFirst));
  paged('incidents-scheduled', scheduled.toSorted(newestFirst));
  files['incident-templates.json'] = templates;
  files['incident-template-groups.json'] = folder;
  for (const [cohort, rows] of Object.entries(cohorts)) paged(cohort === 'active' ? 'subscribers' : `subscribers-${cohort}`, rows);
  files[`incident-subscribers-${live}.json`] = followers;
  files['uptime.json'] = uptime;

  // The same people as the download in the account writes them: no IDs, no
  // creation date, no Slack.
  const quote = value => /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  const csv = [['Confirmed At', 'Email', 'Endpoint', 'Phone Country', 'Phone Number', 'State', ...real.map(row => `${row.name} (${row.id})`)],
    ...Object.entries(cohorts).flatMap(([cohort, rows]) => rows.map(row => [cohort === 'unconfirmed' ? '' : row.created_at ?? '', row.email ?? '', row.endpoint ?? '', row.phone_country ?? '', row.phone_number ?? '', cohort,
      ...real.map(item => (row.components.length ? row.components.includes(item.id) : cohort === 'active') ? 'X' : '')])),
  ].map(row => row.map(quote).join(',')).join('\n') + '\n';
  return { files, csv, live, next, forgotten, big, groups, components: real, incidents, scheduled, cohorts, followers, templates, uptime };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const { values } = parseArgs({ options: { out: { type: 'string' }, now: { type: 'string' } } });
  if (!values.out) throw new Error('Name an empty folder with --out.');
  const made = company(values.now), responses = join(values.out, 'responses');
  await mkdir(responses, { recursive: true });
  for (const [name, value] of Object.entries(made.files)) await writeFile(join(responses, name), JSON.stringify(value) + '\n');
  await writeFile(join(values.out, 'subscribers.csv'), made.csv);
  const counts = Object.fromEntries(Object.entries(made.cohorts).map(([key, rows]) => [key, rows.length]));
  console.log(JSON.stringify({ groups: made.groups.length, components: made.components.length, incidents: made.incidents.length, maintenance: made.scheduled.length, uptime: made.uptime.length, templates: made.templates.length, subscribers: counts }));
}
