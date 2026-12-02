import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { incidentSnapshot } from '../../helpers/incident-snapshot.mjs';

export const directory = 'tests/fixtures/statuspage/nacre';
export const captureFiles = async () => Promise.all((await readdir(directory)).filter(name => name.endsWith('.json')).sort()
  .map(async name => ({ name, text: await readFile(join(directory, name), 'utf8') })));

function unique(rows) {
  const seen = new Map();
  for (const row of rows) {
    if (seen.has(row.id)) assert.deepEqual(row, seen.get(row.id), 'a repeated source ID must represent identical content');
    seen.set(row.id, row);
  }
  return [...seen.values()];
}

export function sourceInventory(files) {
  const data = Object.fromEntries(files.map(({ name, text }) => [name, JSON.parse(text)]));
  const groups = data['component-groups.json'];
  const components = data['components.json'].filter(row => !row.group);
  const stories = unique([...data['incidents.json'], ...data['incidents-scheduled.json']]);
  const subscriberFiles = Object.keys(data).filter(name => /^subscribers(?:-|\.)/.test(name));
  const subscribers = unique(subscriberFiles.flatMap(name => data[name].map(row => ({ ...row,
    expectedState: name.includes('unconfirmed') ? 'pending' : /quarantined|unsubscribed/.test(name) ? 'deactivated' : 'active',
  }))));
  return { page: data['page.json'], groups, components, incidents: stories.filter(row => !row.scheduled_for),
    maintenance: stories.filter(row => row.scheduled_for), subscribers,
    uptime: Object.entries(data).filter(([name]) => name.startsWith('uptime-')).map(([, row]) => row) };
}

async function nativeSubscribers(read) {
  const rows = [];
  for (let offset = 0; ; offset += 100) {
    const page = await read('/api/app/subscribers?limit=100&offset=' + offset);
    rows.push(...page.subscribers);
    if (!page.hasMore) break;
    assert.equal(page.subscribers.length, 100, 'a full page of subscribers precedes the next');
  }
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length);
  return rows;
}

export async function nativeInventory(read) {
  const [catalogue, incidents, windows, subscribers, settings] = await Promise.all([
    read('/api/app/components'), incidentSnapshot(async path => ({ status: 200, body: await read(path) })),
    read('/api/app/maintenance'), nativeSubscribers(read), read('/api/app/page-settings'),
  ]);
  return { page: settings.settings, groups: catalogue.groups, components: catalogue.components, incidents, maintenance: windows.maintenance, subscribers };
}

const iso = time => new Date(time).toISOString();
const texts = list => list.toSorted((a, b) => a.localeCompare(b));
const lookup = (rows, field, value, id) => {
  const found = rows.filter(row => row[field] === value);
  assert.equal(found.length, 1, id + ' must match one native record');
  return found[0];
};

function destination(row) {
  if (row.mode === 'sms') return '+1' + row.phone_number.replace(/\D/g, '');
  if (row.mode === 'webhook') return row.endpoint;
  return row.email.toLowerCase();
}

const state = { operational: 'Operational', degraded_performance: 'Degraded performance', partial_outage: 'Partially unavailable', major_outage: 'Major outage', under_maintenance: 'Under maintenance' };
const uptimeFields = row => [row.range_start, row.range_end, row.uptime_percentage, row.major_outage, row.partial_outage];
const periods = rows => rows.map(uptimeFields).sort(([a], [b]) => a.localeCompare(b));

// Compare independent owner reads to the input, including the second subscriber
// page. Assertion labels and the returned receipt carry source IDs only.
export async function checkCompanyRecords(source, native, read) {
  for (const kind of ['groups', 'components', 'incidents', 'maintenance', 'subscribers']) assert.equal(native[kind].length, source[kind].length, kind);
  assert.equal(native.page.pageName, source.page.name);
  assert.equal(native.page.timezone, source.page.time_zone);
  for (const row of source.groups) {
    const saved = lookup(native.groups, 'name', row.name, row.id);
    assert.equal(saved.description, row.description, row.id + ' group description');
  }
  for (const row of source.components) {
    const saved = lookup(native.components, 'name', row.name, row.id);
    assert.equal(saved.description, row.description, row.id + ' description');
    assert.equal(saved.groupName, source.groups.find(group => group.id === row.group_id)?.name ?? null, row.id + ' group');
    assert.equal(saved.onlyShowIfDegraded, row.only_show_if_degraded, row.id + ' visibility');
    assert.equal(saved.publicState, state[row.status], row.id + ' state');
    const history = await read('/api/app/components/' + saved.id + '/history');
    assert.deepEqual(periods(history.statuspageUptime), periods(source.uptime.filter(period => period.id === row.id)), row.id + ' historical uptime');
  }
  for (const row of source.incidents) {
    const saved = lookup(native.incidents, 'title', row.name, row.id);
    assert.equal(saved.lifecycle.toLowerCase(), row.status, row.id + ' lifecycle');
    assert.equal(saved.openedAt, iso(row.started_at ?? row.created_at), row.id + ' opened');
    assert.equal(saved.resolvedAt, row.resolved_at ? iso(row.resolved_at) : null, row.id + ' resolved');
    assert.equal(saved.effectiveImpact, row.impact, row.id + ' impact');
    assert.equal(saved.updates.length, row.incident_updates.length, row.id + ' update count');
    for (const item of row.incident_updates) {
      const changed = lookup(saved.updates, 'publishedAt', iso(item.display_at), item.id);
      assert.equal(changed.customerImpact, item.body, item.id + ' complete wording');
      assert.equal(changed.lifecycle.toLowerCase(), item.status, item.id + ' update lifecycle');
      assert.equal(changed.createdAt, iso(item.created_at), item.id + ' written');
      assert.equal(changed.updatedAt, iso(item.updated_at), item.id + ' edited');
    }
  }
  for (const row of source.maintenance) {
    const saved = lookup(native.maintenance, 'title', row.name, row.id);
    assert.equal(saved.startsAt, iso(row.scheduled_for), row.id + ' starts');
    assert.equal(saved.endsAt, iso(row.scheduled_until), row.id + ' ends');
    assert.deepEqual(texts(saved.components.map(c => c.componentName)), texts(row.components.map(c => c.name)), row.id + ' services');
    assert.equal(saved.importedUpdates.length, row.incident_updates.length, row.id + ' update count');
    for (const item of row.incident_updates) {
      const changed = lookup(saved.importedUpdates, 'publishedAt', iso(item.display_at), item.id);
      assert.equal(changed.body, item.body, item.id + ' wording');
      assert.equal(JSON.parse(changed.sourceStates).status, item.status, item.id + ' source state');
    }
  }
  for (const row of source.subscribers) {
    const saved = lookup(native.subscribers, 'destination', destination(row), row.id);
    assert.equal(saved.channel, row.mode, row.id + ' channel');
    assert.equal(saved.state, row.expectedState, row.id + ' subscription state');
    assert.equal(saved.selectionMode, row.components.length ? 'selected' : 'all', row.id + ' scope');
    assert.deepEqual(texts(saved.componentSelections.map(c => c.name)),
      texts(row.components.map(id => source.components.find(c => c.id === id).name)), row.id + ' selected services');
    if (row.expectedState === 'pending') assert.ok(Date.parse(saved.createdAt) > Date.parse(row.created_at), row.id + ' pending confirmation clock starts at import');
    else assert.equal(saved.createdAt, iso(row.created_at), row.id + ' original joined time');
    if (row.mode === 'webhook') assert.ok(saved.contactEmail === row.email, row.id + ' webhook contact');
  }
  return {
    page: 1, groups: native.groups.length, components: native.components.length, uptimePeriods: source.uptime.length,
    incidents: native.incidents.length, incidentUpdates: native.incidents.reduce((n, row) => n + row.updates.length, 0),
    maintenance: native.maintenance.length, maintenanceUpdates: native.maintenance.reduce((n, row) => n + row.importedUpdates.length, 0),
    subscribers: native.subscribers.length, subscriberStates: Object.fromEntries(['active', 'pending', 'deactivated'].map(state => [state, native.subscribers.filter(s => s.state === state).length])),
  };
}

export async function checkPublicCompany(source, readPublic) {
  const [publicIncidents, publicMaintenance, publicComponents] = await Promise.all([
    readPublic('/api/v2/incidents.json'), readPublic('/api/v2/scheduled-maintenances.json'), readPublic('/api/public/v1/components.json'),
  ]);
  assert.equal(publicIncidents.page.name, source.page.name);
  assert.equal(publicIncidents.page.time_zone, source.page.time_zone);
  for (const [expected, actual] of [[source.incidents, publicIncidents.incidents], [source.maintenance, publicMaintenance.scheduled_maintenances]]) {
    assert.equal(actual.length, expected.length);
    for (const row of expected) {
      const publicRow = lookup(actual, 'id', row.id, row.id);
      assert.equal(publicRow.name, row.name, row.id + ' public name');
      assert.equal(publicRow.status, row.status, row.id + ' public state');
      assert.equal(publicRow.incident_updates.length, row.incident_updates.length, row.id + ' public update count');
      for (const item of row.incident_updates) {
        const saved = lookup(publicRow.incident_updates, 'id', item.id, item.id);
        assert.equal(saved.body, item.body, item.id + ' complete public wording');
        assert.equal(saved.status, item.status, item.id + ' public lifecycle');
        for (const key of ['created_at', 'updated_at', 'display_at']) assert.equal(saved[key], iso(item[key]), item.id + ' public ' + key);
        assert.deepEqual(saved.affected_components, item.affected_components, item.id + ' public component changes');
      }
    }
  }
  assert.equal(publicComponents.data.length, source.components.length);
  for (const row of source.components) {
    const saved = lookup(publicComponents.data, 'name', row.name, row.id);
    assert.deepEqual(periods(saved.statuspageUptime), periods(source.uptime.filter(range => range.id === row.id)), row.id + ' published uptime periods');
  }
}
