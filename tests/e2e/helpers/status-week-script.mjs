// One invented working week at an invented company. Times are the company's own
// clock, Europe/Amsterdam (UTC+1 in January). Change a number here and run
// `node tests/e2e/helpers/status-week.mjs` again.
export const company = {
  name: 'Kestrel Ledger', timezone: 'Europe/Amsterdam', offset: '+01:00', customers: 412, largeAccounts: 74,
  owner: 'Ilse Verbeek, owner', engineer: 'Tomas Okoye, platform engineer', support: 'Noor Haddad, support lead',
  components: ['Web app', 'Public API', 'Invoice search', 'Bank feeds'],
};

export const at = (day, time) => Date.parse(`2027-01-${String(day).padStart(2, '0')}T${time}:00${company.offset}`);
export const iso = (day, time) => new Date(at(day, time)).toISOString();

export const days = { 11: 'Mon 11 Jan', 12: 'Tue 12 Jan', 13: 'Wed 13 Jan', 14: 'Thu 14 Jan', 15: 'Fri 15 Jan' };

// The page opened a week before the story, so the figures have quiet days behind them.
export const pageOpened = at(4, '09:00');

export const people = [
  { email: 'accounts@alder-joinery.example.test', joins: [4, '10:05'], components: [] },
  { email: 'ops@birchmere-foods.example.test', joins: [4, '11:30'], components: [] },
  { email: 'finance@corrie-cycles.example.test', joins: [5, '09:12'], components: ['Bank feeds'], leaves: [13, '11:10'] },
  { email: 'it@dunlin-travel.example.test', joins: [6, '16:40'], components: ['Web app', 'Public API'] },
  { email: 'books@eider-print.example.test', joins: [7, '13:25'], components: ['Invoice search'], leaves: [15, '10:20'] },
  { email: 'dev@fulmar-freight.example.test', joins: [11, '15:10'], components: ['Public API'] },
  { email: 'admin@gannet-garden.example.test', joins: [13, '09:40'], components: [] },
  { email: 'office@heron-legal.example.test', joins: [13, '16:05'], components: [], neverConfirms: true },
  { email: 'pay@ibis-studios.example.test', joins: [14, '15:20'], components: ['Invoice search'] },
];

// This mailbox was closed on Wednesday, so its next notice bounces for good.
export const bounces = { email: 'dev@fulmar-freight.example.test', from: [13, '00:00'] };

export const maintenance = {
  title: 'Database upgrade', components: ['Web app', 'Public API'],
  audience: 'Everyone using the web app or the API', impact: 'You can read everything, but saving is paused.',
  starts: [12, '22:00'], ends: [12, '23:00'], overrunKnown: [12, '22:50'], newEnd: [12, '23:50'], reallyEnded: [12, '23:46'],
  overrunImpact: 'The upgrade needs longer than planned, until about 23:50. You can read everything, but saving is paused during the work.',
};

export const outage = {
  components: company.components, monitor: 'kl-web-login', monitorComponent: 'Web app',
  began: [13, '09:14'], declared: [13, '09:21'], identified: [13, '09:45'], recovered: [13, '10:47'],
  monitoring: [13, '10:49'], closed: [13, '10:53'], correction: [13, '11:30'],
  title: 'Kestrel Ledger is unavailable',
  first: 'Nobody can sign in, use the API or receive bank feeds. We are investigating.',
  mistake: 'A renewed security certificate was rejected. Invoices due today were not sent. Please send them again once we are back.',
  back: 'Sign-in, the API and bank feeds work again. We are watching them.',
  end: 'The outage is over. Sign-in, the API, search and bank feeds work normally.',
  corrected: 'Please do not send invoices again. Invoices due today were queued, not lost, and all of them went out by 11:15.',
};

export const falseAlarm = {
  component: 'Bank feeds', monitor: 'kl-bank-feeds', fired: [14, '02:10'], recovered: [14, '02:18'], explained: [14, '08:00'],
};

export const slowdown = {
  component: 'Invoice search', began: [14, '13:40'], declared: [14, '14:05'], update: [14, '15:00'], ended: [14, '16:25'],
  monitoring: [14, '16:30'], closed: [14, '16:40'],
  title: 'Invoice search is slow for large accounts',
  audience: 'The 74 accounts with more than 10,000 invoices',
  first: 'Searching invoices takes up to 40 seconds instead of 1. Other accounts are not affected.',
  still: 'Opening, sending and paying invoices work normally.',
  second: 'We found the slow database index and are rebuilding it. Search is still slow for large accounts.',
  back: 'The index is rebuilt and search is fast again. We are watching it.',
  end: 'Invoice search is back to normal for every account.',
};

export const report = { friday: [15, '16:00'], from: iso(11, '00:00'), to: iso(15, '16:00') };
