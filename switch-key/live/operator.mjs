// The operator does in Lamp, at the same moment, what they did at the old service.
import { states } from './setup.mjs';

const lifecycles = { investigating: 'Investigating', identified: 'Identified', monitoring: 'Monitoring', resolved: 'Resolved' };
const iso = value => new Date(value).toISOString();

export function openOperator(lamp, history, choices, { component, monitors }) {
  const names = new Map(history.components.map(row => [row.id, row.name]));
  const records = new Map(), titles = new Map(), planned = new Map(), log = [];
  let refused = [];
  /** One request. A refusal is an answer worth keeping, not a failure of the run. */
  async function ask(path, method, body, headers) {
    const answer = await lamp.api(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if (answer.status < 300) return answer.body ?? {};
    refused.push(`${answer.status} ${answer.body?.error ?? answer.text}${answer.body?.issues ? ' ' + answer.body.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; ') : ''}`);
    return null;
  }
  const audience = ids => 'Everyone using ' + ids.map(id => names.get(id)).join(' and ');
  const channels = notify => notify ? choices.publish_channels : [];
  const known = list => Object.entries(list ?? {}).filter(([id]) => component.has(id)).map(([id, state]) => ({ componentId: component.get(id), state: states[state], relationship: 'Primary' }));

  async function publish(id, event, words, extra = {}) {
    const resolved = event.status === 'resolved';
    const saved = await ask(`/api/app/incidents/${id}/draft`, 'PUT', {
      lifecycle: lifecycles[event.status], affectedAudience: audience(titles.get(event.incident).components).slice(0, 250), whatStillWorks: '', details: '', ...words,
      nextUpdateAt: resolved ? null : iso(lamp.now + choices.next_update_minutes * 60_000), componentChanges: resolved ? [] : known(event.components),
    });
    return saved && ask(`/api/app/incidents/${id}/publish`, 'POST', { channels: channels(event.notify), ...(event.display ? { publishedAt: iso(event.display) } : {}), ...extra });
  }
  async function wordsFor(id, event) {
    if (event.body.length <= 250) return { customerImpact: event.body };
    await publish(id, event, { customerImpact: event.body });
    return choices.shortened[event.incident];
  }
  async function begin(event) {
    const made = await ask('/api/app/incidents', 'POST', { title: event.title ?? titles.get(event.incident).title, components: known(event.components), ...(event.started ? { openedAt: iso(event.started) } : {}) });
    return made?.incident.id;
  }
  const acts = {
    async 'incident.update'(event) {
      const seen = titles.get(event.incident) ?? { title: event.title, components: [] };
      titles.set(event.incident, { ...seen, components: [...new Set([...seen.components, ...Object.keys(event.components)])] });
      if (event.title) {
        const run = choices.continues_automatic_incident.includes(event.incident) && (await ask('/api/app/intake/rule-runs', 'GET')).runs.find(row => !row.releasedAt);
        const id = run ? run.incidentId : await begin(event);
        if (id) records.set(event.incident, id);
      }
      const id = records.get(event.incident);
      if (!id) return 'nothing: there is no incident to post to';
      const done = await publish(id, event, await wordsFor(id, event));
      if (done) return 'published';
      if ((await lamp.read(id)).lifecycle !== 'Resolved' || event.status === 'resolved') return 'refused';
      const again = await begin(event);
      records.set(event.incident, again);
      return await publish(again, event, { customerImpact: event.body }) ? 'published as a new incident' : 'refused';
    },
    async 'incident.edit'(event) {
      const id = records.get(event.incident), update = (await lamp.read(id)).updates.at(-event.update);
      return await ask(`/api/app/incidents/${id}/updates/${update.id}`, 'PATCH', { customerImpact: event.body }, { 'If-Match': `"${update.updatedAt}"` }) ? 'reworded in place' : 'refused';
    },
    async 'incident.resolve_without_update'() { return 'nothing: an incident is only resolved by an update'; },
    async 'incident.delete'(event) { return await ask(`/api/app/incidents/${records.get(event.incident)}`, 'DELETE', { reason: 'Published by mistake.' }) ? 'deleted' : 'refused'; },
    async 'incident.postmortem'(event) {
      const path = `/api/app/incidents/${records.get(event.incident)}/report`;
      const saved = await ask(path, 'PUT', { summary: event.body, timeline: 'Down from 03:02 to 04:12.', cause: 'A certificate had expired.', remediation: 'Certificates are renewed automatically.' });
      return saved && await ask(path + '/publish', 'POST', { channels: channels(event.notify) }) ? 'report published' : 'refused';
    },
    async 'maintenance.schedule'(event) {
      const made = await ask('/api/app/maintenance', 'POST', { title: event.title, affectedAudience: audience(event.components), customerImpact: event.body, startsAt: iso(event.starts), endsAt: iso(event.ends),
        componentIds: event.components.map(id => component.get(id)), autoStart: event.auto_start, autoComplete: event.auto_complete });
      if (!made) return 'refused';
      records.set(event.maintenance, made.maintenance.id);
      planned.set(event.maintenance, { autoStart: event.auto_start, autoComplete: event.auto_complete, affectedAudience: audience(event.components) });
      return 'scheduled';
    },
    async 'maintenance.move'(event) {
      return await ask(`/api/app/maintenance/${records.get(event.maintenance)}/window`, 'PUT', { ...planned.get(event.maintenance), customerImpact: event.body, startsAt: iso(event.starts), endsAt: iso(event.ends) }) ? 'moved' : 'refused';
    },
    async 'maintenance.delete'(event) { return await ask(`/api/app/maintenance/${records.get(event.maintenance)}/cancel`, 'POST', {}) ? 'cancelled' : 'refused'; },
    async 'maintenance.start'(event) { return await ask(`/api/app/maintenance/${records.get(event.maintenance)}/start`, 'POST') ? 'started' : 'refused'; },
    async 'maintenance.complete'(event) { return await ask(`/api/app/maintenance/${records.get(event.maintenance)}/complete`, 'POST') ? 'completed' : 'refused'; },
    async 'component.rename'() { return 'nothing: nobody renamed it in Lamp'; },
    async 'monitor.down'(event) { await monitors.get(event.monitor)('DOWN'); return 'alert received'; },
    async 'monitor.up'(event) { await monitors.get(event.monitor)('UP'); return 'recovery received'; },
  };
  async function act(event, id = event.id) {
    refused = [];
    const did = await acts[event.kind](event);
    log.push({ id, did, ...(refused.length ? { refused } : {}) });
  }
  return {
    act, log, records,
    /** The old service closed this one by itself; in Lamp a person does it the next morning. */
    closeLater: ({ incident, body, notify }) => act({ kind: 'incident.update', incident, status: 'resolved', body, notify, components: {} }, 'close ' + incident),
  };
}
