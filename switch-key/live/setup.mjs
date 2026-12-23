// Moves the company into Lamp through the real import door and gives it its settings.
import { readdir, readFile } from 'node:fs/promises';
import { moveInDoor } from '../../tests/helpers/import-notifications.mjs';

export const states = { operational: 'Operational', degraded_performance: 'Degraded performance', partial_outage: 'Partially unavailable', major_outage: 'Major outage' };

/** The import door as the owner's screen drives it. */
export function door(lamp) {
  return moveInDoor(async (path, body, headers = {}) => {
    const { status, body: answer } = await lamp.api(path, { method: body === undefined ? 'GET' : 'POST', headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status, body: answer };
  });
}

/** The API answer each saved file holds, under the name Lamp's own reader gives it. */
export async function savedAnswers(folder) {
  const names = (await readdir(folder)).filter(name => /\.(json|csv)$/.test(name)).sort();
  return Promise.all(names.map(async name => ({ name, text: await readFile(new URL(name, folder), 'utf8') })));
}

export async function setUp(lamp, history, settings, firstDay) {
  await lamp.signIn();
  const { settings: page } = await lamp.json('/api/app/page-settings');
  const kept = Object.fromEntries(['tagline', 'accentColor', 'hostname', 'mailFromAddress', 'template', 'footerCreditEnabled', 'widgetAllowedOrigins'].map(key => [key, page[key]]));
  await lamp.json('/api/app/page-settings', 'PUT', { ...kept, pageName: history.page.name, timezone: history.page.time_zone });

  const moveIn = door(lamp);
  const reviewed = await moveIn.preview({ source: 'statuspage', files: firstDay });
  if (reviewed.status !== 200) throw new Error('The first day was refused: ' + JSON.stringify(reviewed.body).slice(0, 900));
  const applied = await moveIn.apply(reviewed.body);
  if (applied.status !== 200) throw new Error('The first day was not applied: ' + JSON.stringify(applied.body).slice(0, 900));
  await moveIn.waitForPublication();

  const { components: rows } = await lamp.json('/api/app/components');
  const component = new Map(history.components.map(row => [row.id, rows.find(({ name }) => name === row.name)?.id]));
  for (const id of settings.components.internal.filter(id => component.has(id))) {
    const { groupId, name, description, displayOrder, note } = rows.find(row => row.id === component.get(id));
    await lamp.json(`/api/app/components/${component.get(id)}`, 'PUT', { groupId, name, description: description ?? '', internal: true, displayOrder, note: note ?? '' });
  }
  for (const id of settings.components.removed.filter(id => component.has(id))) {
    await lamp.json(`/api/app/components/${component.get(id)}`, 'DELETE', undefined, 204);
    component.delete(id);
  }
  for (const { email, name, role } of settings.people.slice(1)) {
    await lamp.json('/api/app/operators/invite', 'POST', { email, displayName: name, role }, 202);
    await lamp.settle();
    await lamp.signIn(email);
  }
  await lamp.signIn();
  const monitors = new Map();
  for (const check of settings.checks.filter(row => component.has(row.monitor))) monitors.set(check.monitor, await connect(lamp, check, component));
  return { component, monitors, review: reviewed.body };
}

/** One Pingdom check with an approved rule on its component. */
async function connect(lamp, { monitor, name, preset, rule, template }, component) {
  const componentId = component.get(monitor);
  const { source } = await lamp.json('/api/app/intake/sources', 'POST', { name, preset, componentId, credentialKind: 'bearer-token' }, 201);
  const saved = await lamp.json('/api/app/incident-templates', 'POST', { ...template, components: [{ componentId, state: rule.state, relationship: 'Primary' }] }, 201);
  await lamp.json(`/api/app/intake/rules/${source.id}/${componentId}`, 'PUT', { ...rule, templateId: saved.template.id });
  return async state => {
    const response = await lamp.raw(source.endpointUrl, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${source.token ?? source.credential}` },
      body: JSON.stringify({ check_id: 7001, check_name: name, current_state: state, previous_state: state === 'UP' ? 'DOWN' : 'UP', state_changed_timestamp: Math.floor(lamp.now / 1000) }) });
    if (response.status !== 202) throw new Error(`The check was refused: ${response.status} ${await response.text()}`);
  };
}
