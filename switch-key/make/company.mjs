// Quillmere Rota is invented: shift planning for small businesses, run by three people in Berlin.
// Berlin leaves summer time at 03:00 on Sunday 25 October 2026.
export const page = { id: 'qmrpage00001', name: 'Quillmere Rota', time_zone: 'Europe/Berlin' };
export const from = '2026-10-05T08:00:00+02:00';
export const to = '2026-11-04T09:00:00+01:00';

/** Names as the old service had them on the first day. */
export const components = {
  web: 'Web app', mobile: 'Mobile app', api: 'Public API', payroll: 'Payroll export',
  calendar: 'Calendar sync', legacy: 'Legacy reports', jobs: 'Background jobs',
};
export const componentId = key => 'qmc' + String(Object.keys(components).indexOf(key) + 1).padStart(9, '0');

const mail = (id, address, choices = [], extra = {}) => ({ id, channel: 'email', address, components: choices, ...extra });
/** `components: []` follows the whole page. `joined` and `left` are only given inside the thirty days. */
export const subscribers = [
  mail('qms000000001', 'backstube.birkenhof@example.com'),
  mail('qms000000002', 'cafe.lindgren@example.com'),
  mail('qms000000003', 'praxis.ostwald@example.com'),
  mail('qms000000004', 'hotel.marienau@example.com'),
  mail('qms000000005', 'dev.kranich@example.com', ['api']),
  mail('qms000000006', 'lohn.steiner@example.com', ['payroll']),
  mail('qms000000007', 'berichte.ullmann@example.com', ['legacy']),
  mail('qms000000008', 'it.falkner@example.com', ['web', 'mobile']),
  mail('qms000000009', 'kalender.brandt@example.com', ['calendar']),
  mail('qms000000010', 'nacht.hollweg@example.com', ['jobs']),
  mail('qms000000011', 'dispo.renner@example.com'),
  mail('qms000000012', 'Dispo.Renner@example.com', ['api']),
  { id: 'qms000000013', channel: 'sms', address: '+447700900123', country: 'GB', components: [] },
  { id: 'qms000000014', channel: 'sms', address: '+12025550105', country: 'US', components: [] },
  { id: 'qms000000015', channel: 'webhook', address: 'https://hooks.example.com/rota-all', contact: 'hooks.varga@example.com', components: [] },
  { id: 'qms000000016', channel: 'webhook', address: 'https://hooks.example.com/rota-api', contact: 'hooks.kranich@example.com', components: ['api'] },
  mail('qms000000017', 'gasthof.peters@example.com', [], { left: '2026-10-28T10:20:00+01:00' }),
  mail('qms000000018', 'laden.osterkamp@example.com', ['web'], { left: '2026-10-20T17:30:00+02:00' }),
  mail('qms000000019', 'api.neumann@example.com', ['api'], { joined: '2026-10-07T11:00:00+02:00' }),
  mail('qms000000020', 'kita.sonnental@example.com', [], { joined: '2026-10-15T12:00:00+02:00' }),
  mail('qms000000021', 'team.adler@example.com', ['web'], { joined: '2026-10-30T09:30:00+01:00' }),
  mail('qms000000022', 'nie.bestaetigt@example.com', [], { state: 'unconfirmed' }),
  mail('qms000000023', 'postfach.voll@example.com', [], { state: 'quarantined' }),
  mail('qms000000024', 'frueher.weg@example.com', [], { state: 'unsubscribed' }),
];
