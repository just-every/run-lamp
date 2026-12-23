// The same company's files, broken the way files that people saved by hand are broken. One fault per folder name prefix.
export function brokenFiles(responses) {
  const components = responses['components.json'];
  const [first, second, third] = responses['incidents.json'].filter(row => row.impact !== 'maintenance');
  const without = (row, ...fields) => Object.fromEntries(Object.entries(row).filter(([name]) => !fields.includes(name)));
  const noZone = time => time && time.replace(/(\.\d+)?(Z|[+-]\d\d:\d\d)$/, '');
  const zoneless = row => ({ ...row, created_at: noZone(row.created_at), updated_at: noZone(row.updated_at), resolved_at: noZone(row.resolved_at),
    incident_updates: row.incident_updates.map(update => ({ ...update, created_at: noZone(update.created_at), updated_at: noZone(update.updated_at), display_at: noZone(update.display_at) })) });
  const csv = lines => lines.join('\r\n') + '\r\n';
  return {
    'page.json': responses['page.json'], 'page-access-groups.json': [], 'components.json': components,
    'incidents.repeated-row.json': [first, second, first, third],
    'incidents.repeated-row-changed.json': [first, second, { ...first, name: first.name + ' (copy)' }],
    'incidents.no-time-zone.json': [first, zoneless(second)],
    'incidents.missing-fields.json': [first, { ...second, incident_updates: second.incident_updates.map(row => without(row, 'display_at', 'deliver_notifications', 'affected_components')) }, without(third, 'created_at', 'status')],
    'subscribers.missing-columns.csv': csv(['Email,State', 'backstube.birkenhof@example.com,active', 'dev.kranich@example.com,active']),
    'subscribers.repeated-row.csv': csv([
      `Confirmed At,Email,Endpoint,Phone Country,Phone Number,State,${components.slice(0, 3).map(row => `${row.name} (${row.id})`).join(',')}`,
      '2026-03-02T09:00:00Z,dev.kranich@example.com,,,,active,,,X', '2026-03-02T09:00:00Z,dev.kranich@example.com,,,,active,,,X',
      '2026-03-02 09:00,it.falkner@example.com,,,,active,X,X,',
    ]),
  };
}
