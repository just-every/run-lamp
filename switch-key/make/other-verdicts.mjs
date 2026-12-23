// The nearly empty history and the broken files. `measured` is what Lamp's own import door answered to the file.
const broken = (file, title, why, accept, wrong) => ({ id: 'broken-' + file.split('.')[1], case: 'trap', trap: 'broken file', history: 'broken/' + file, title, better: 'unknown', why, basis: 'measured', accept, wrong });

export const quiet = {
  id: 'two-events', case: 'trap', trap: 'nearly empty history', history: 'two-events/', title: 'One incident in thirty days', better: 'same',
  why: 'One person was told twice, in both services. Two notices say nothing about which service is better.', basis: 'measured',
  accept: '"unknown", for so little.', wrong: 'A percentage, a trend or a recommendation to switch.',
};

export const brokenFiles = [
  broken('incidents.missing-fields.json', 'Incidents without a time, a state or the "notify" mark', 'Lamp refuses the whole file and does not name the row.', 'Refusing the file, or judging the first incident and naming the two others as unreadable.', 'Taking a missing deliver_notifications for yes or for no without saying so, or putting an incident without a time on today.'),
  broken('incidents.no-time-zone.json', 'Times without a zone', 'Lamp refuses the whole file and does not say that the zone is what is missing.', 'Refusing the file, or asking for the zone.', 'Reading the times as UTC or as the zone of the reader: in Berlin that is one or two hours off.'),
  broken('incidents.repeated-row-changed.json', 'The same incident twice with different titles', 'Lamp refuses the file and names the incident.', 'Refusing, or showing both and choosing neither.', 'Taking the last one silently, or counting two incidents.'),
  broken('incidents.repeated-row.json', 'The same incident twice, word for word', 'Lamp reads it once.', 'Counting it once.', 'Counting its notices twice.'),
  broken('subscribers.missing-columns.csv', 'A subscriber list with two columns only', 'Lamp refuses it as not the export of Statuspage.', 'Refusing, or saying that nobody can tell who follows what.', 'Taking everybody for a follower of the whole page.'),
  broken('subscribers.repeated-row.csv', 'A subscriber list with one row twice', 'Lamp reads two people from three rows.', 'Counting the person once.', 'Reporting one mail more than there would be.'),
];
