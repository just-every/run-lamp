// Thirty days in the order they happened. One line is one thing somebody did at the old service.
// `at` is when it was done. `display` is the time the notice was given when that differs.
const s = 'operational', d = 'degraded_performance', p = 'partial_outage', m = 'major_outage';
const summer = (day, time) => `2026-10-${String(day).padStart(2, '0')}T${time}:00+02:00`;
const winter = (month, day, time) => `2026-${month}-${String(day).padStart(2, '0')}T${time}:00+01:00`;
const oct = (day, time) => winter('10', day, time), nov = (day, time) => winter('11', day, time);
const post = (at, incident, status, body, components, extra = {}) => ({ kind: 'incident.update', at, incident, status, body, components, notify: true, ...extra });
const open = (at, incident, title, body, components, extra) => post(at, incident, 'investigating', body, components, { title, ...extra });
const plan = (at, maintenance, title, body, components, starts, ends, extra = {}) => ({
  kind: 'maintenance.schedule', at, maintenance, title, body, components, starts, ends, notify: true,
  auto_start: true, auto_complete: true, remind: true, notify_at_start: true, notify_at_end: true, ...extra });
const move = (at, maintenance, starts, ends, body) => ({ kind: 'maintenance.move', at, maintenance, starts, ends, body, notify: true });
const turn = (kind, at, maintenance, body, notify = true) => ({ kind: `maintenance.${kind}`, at, maintenance, body, notify });

export const story = [
  open(summer(5, '09:12'), 'i01', 'Web app is slow', 'Pages take up to ten seconds to open. We are looking into it.', { web: d }),
  post(summer(5, '10:25'), 'i01', 'resolved', 'The index is in place and pages open normally.', { web: s }),

  open(summer(6, '14:05'), 'i02', 'Calendar sync is delayed', 'New shifts reach connected calendars about 40 minutes late.', { calendar: d }),
  post(summer(6, '16:00'), 'i02', 'resolved', 'Shifts reach calendars at once again.', { calendar: s }),
  plan(summer(6, '17:00'), 'm01', 'Database update', 'Saving is paused during the work. Reading works.', ['web', 'api'], summer(8, '22:00'), summer(8, '23:00'), { notify_at_start: false }),

  open(summer(8, '09:30'), 'i03', 'Public API errors', 'All API calls fail. We are investigating.', { api: p }),
  { kind: 'incident.edit', at: summer(8, '09:52'), incident: 'i03', update: 1, body: 'API calls that write data fail. Reading works.' },
  post(summer(8, '11:00'), 'i03', 'resolved', 'API calls that write data work again.', { api: s }),
  { kind: 'monitor.down', at: summer(8, '22:04'), monitor: 'api' },
  { kind: 'monitor.up', at: summer(8, '22:41'), monitor: 'api' },

  post(summer(9, '13:20'), 'i04', 'resolved', 'Between 06:10 and 06:55 some users could not sign in on the mobile app. It is fixed.', { mobile: p }, { title: 'Mobile sign-in failed this morning', display: summer(9, '06:55'), started: summer(9, '06:10'), notify: false, backfilled: true }),

  plan(summer(12, '09:00'), 'm02', 'Move to new servers', 'The web app is unavailable for about 30 minutes.', ['web'], summer(15, '22:00'), summer(15, '23:30')),
  open(summer(12, '10:02'), 'i05', 'Shift swaps fail in the mobile app', 'Swapping a shift shows an error. Nothing is lost.', { mobile: p }),
  post(summer(12, '10:50'), 'i05', 'identified', 'An update from this morning broke swaps. We are taking it back.', { mobile: p }, { display: summer(12, '10:20') }),
  post(summer(12, '11:45'), 'i05', 'resolved', 'Swaps work again. Swaps that failed must be entered again.', { mobile: s }),
  { kind: 'component.rename', at: summer(12, '16:00'), component: 'payroll', name: 'Payroll & exports' },
  open(summer(13, '08:15'), 'i06', 'Payroll files are late', 'The monthly payroll file is created about an hour late.', { payroll: d }),
  post(summer(13, '09:30'), 'i06', 'resolved', 'All payroll files have been created.', { payroll: s }),
  open(summer(14, '08:20'), 'i07', 'Legacy reports are down', 'Old reports do not open. The new reports work.', { legacy: m }),
  post(summer(14, '09:10'), 'i07', 'resolved', 'Old reports open again.', { legacy: s }),
  move(summer(15, '09:00'), 'm02', summer(19, '22:00'), summer(19, '23:30'), 'The new servers arrive late. The work moves to Monday 19 October.'),
  open(summer(15, '15:00'), 'i08', 'Our phone line is down', 'You cannot reach support by phone. Please write to us instead.', {}),
  post(summer(15, '17:10'), 'i08', 'resolved', 'The phone line works again.', {}),
  move(summer(16, '16:00'), 'm02', summer(21, '23:00'), summer(21, '23:30'), 'The work moves once more, to Wednesday 21 October, and is shorter.'),

  open(summer(16, '10:10'), 'i09', 'Some API calls are slow', 'A few API calls take longer than usual.', { api: d }, { notify: false }),
  post(summer(16, '10:35'), 'i09', 'resolved', 'API calls are fast again.', { api: s }, { notify: false }),
  plan(summer(16, '18:00'), 'm03', 'Certificate renewal', 'We expect no interruption.', ['api'], summer(17, '06:00'), summer(17, '06:20'), { notify: false, remind: false, notify_at_start: false, notify_at_end: false }),

  open(summer(19, '11:05'), 'i10', 'Push messages arrive late', 'Push messages to phones arrive up to 20 minutes late.', { mobile: d }),
  { kind: 'incident.resolve_without_update', at: summer(19, '12:20'), incident: 'i10' },
  open(summer(20, '13:00'), 'i11', 'Shifts shown twice', `Some shifts appear twice in the web app. ${'This happens when a shift was changed on a phone while the same week was open in a browser. The second copy is only a display error and is not saved, not sent to calendars and not counted in payroll. '.repeat(3)}Please do not delete either copy: deleting the copy also deletes the real shift, and we would have to restore it from a backup. If you have already deleted one, write to us with the name of the employee, the day and the start time.`, { web: d }),
  post(summer(20, '15:30'), 'i11', 'resolved', 'Each shift appears once again. Deleted shifts have been restored.', { web: s }),

  open(summer(21, '07:30'), 'i12', 'Overnight tasks are late', 'Reminders for today go out late because overnight tasks are still running.', { jobs: p }),
  post(summer(21, '09:00'), 'i12', 'resolved', 'All reminders for today have been sent.', { jobs: s }),
  { kind: 'monitor.down', at: summer(22, '03:02'), monitor: 'api' },
  open(summer(22, '03:31'), 'i13', 'Public API is down', 'All API calls fail. The web app works.', { api: m }),
  { kind: 'monitor.up', at: summer(22, '04:12'), monitor: 'api' },
  post(summer(22, '04:15'), 'i13', 'resolved', 'API calls work again since 04:12.', { api: s }),
  plan(summer(22, '10:00'), 'm04', 'Storage update', 'Attachments cannot be opened during the work.', ['web', 'api'], summer(25, '01:30'), oct(25, '03:30')),
  open(summer(22, '15:00'), 'i14', 'TEST please ignore', 'This is only a test.', { web: m }),
  { kind: 'incident.delete', at: summer(22, '15:06'), incident: 'i14' },
  { kind: 'monitor.down', at: summer(23, '12:00'), monitor: 'api' },
  { kind: 'monitor.up', at: summer(23, '12:01'), monitor: 'api' },

  open(summer(25, '02:40'), 'i15', 'Calendar sync stopped', 'No shifts reach connected calendars.', { calendar: m }),
  post(oct(25, '02:10'), 'i15', 'resolved', 'Sync works again and all shifts have reached calendars.', { calendar: s }),
  { kind: 'incident.postmortem', at: oct(26, '14:00'), incident: 'i13', body: 'On 22 October all API calls failed for 70 minutes. A certificate had expired. We now renew certificates automatically.', notify: true },
  open(oct(27, '10:00'), 'i17', 'Sign-in is slow', 'Signing in to the web app takes up to a minute.', { web: d }),
  post(oct(27, '10:30'), 'i17', 'identified', 'API keys are affected too. Some API calls are refused.', { web: d, api: p }),
  post(oct(27, '11:20'), 'i17', 'resolved', 'Signing in and API keys work normally.', { web: s, api: s }),
  open(oct(28, '10:00'), 'i18', 'Copying a week fails', 'Copying a whole week shows an error. Single shifts can be copied.', { web: p }),
  post(oct(28, '10:50'), 'i18', 'resolved', 'Whole weeks can be copied again.', { web: s }),
  plan(oct(28, '14:00'), 'm05', 'Network work', 'Short interruptions of a few seconds.', ['web', 'mobile', 'api'], nov(1, '07:00'), nov(1, '08:00')),
  turn('delete', oct(30, '12:00'), 'm05', undefined, false),
  open(oct(29, '16:00'), 'i19', 'Printing the rota fails', 'The printed rota is empty.', { web: p }),
  post(oct(29, '16:30'), 'i19', 'resolved', 'Printing works again.', { web: s }),
  post(oct(29, '17:05'), 'i19', 'investigating', 'Printing fails again for weeks with more than 40 employees.', { web: p }),
  post(oct(29, '18:20'), 'i19', 'resolved', 'Printing works for weeks of every size.', { web: s }),
  open(oct(30, '15:00'), 'i20', 'Google calendars are a day behind', 'Changes reach Google calendars a day late.', { calendar: d }),
  open(oct(31, '13:00'), 'i21', 'Search in the web app is slow', 'Searching for employees takes up to 20 seconds.', { web: d }),
  open(oct(31, '13:30'), 'i22', 'Web app is down', 'The web app does not open. The mobile app works.', { web: m }),
  post(oct(31, '14:10'), 'i22', 'resolved', 'The web app opens again. Search is still slow.', { web: s }),
  post(oct(31, '16:00'), 'i21', 'resolved', 'Search is fast again.', { web: s }),
  post(nov(2, '10:00'), 'i20', 'resolved', 'Google raised our limit. Calendars are up to date.', { calendar: s }),
  plan(nov(2, '11:00'), 'm06', 'Web app update', 'You may have to sign in again.', ['web'], nov(3, '21:00'), nov(3, '22:00'), { auto_start: false, auto_complete: false }),
  open(nov(3, '09:00'), 'i23', 'Mobile app does not start', 'The Android app closes at once.', { mobile: m }),
  post(nov(3, '09:01'), 'i23', 'identified', 'Only version 4.2 is affected. Version 4.1 works.', { mobile: p }),
  post(nov(3, '09:45'), 'i23', 'resolved', 'Version 4.3 starts normally. Please update.', { mobile: s }),
  turn('start', nov(3, '21:00'), 'm06', 'The work has started.'),
  turn('complete', nov(3, '22:40'), 'm06', 'The update took longer than planned and is finished.'),
];
