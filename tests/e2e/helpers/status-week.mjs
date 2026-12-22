import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { autonomousPolicy } from '../../../modules/agent-door/conformance/crypto.mjs';
import { APPROVAL, ERROR, errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { pairBusiness } from './pair-business.mjs';
import { submitPublicSubscription } from './public-subscribe-request.mjs';
import { openStatusJourney } from './status-journey.mjs';
import * as week from './status-week-script.mjs';

const RealDate = Date;
const hour = 3_600_000;
const receiptKey = Buffer.from('synthetic-lamp-week-receipts-1');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** The built Worker on a local store. This process and the Worker share the invented clock. */
async function openWeek(trace) {
  let now = week.pageOpened;
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const j = await openStatusJourney({ builtWorker: true, signInInitially: false, resendWebhookSecret: 'whsec_' + receiptKey.toString('base64url') });
  const { restart, close } = j;
  const setClock = async at => {
    now = at;
    assert.equal((await j.raw('/test/clock', { method: 'PUT', body: JSON.stringify({ now }) })).status, 204);
  };
  let answered = 0;
  /** The mail provider's part: a signed receipt for every notice it accepted. */
  async function receipts() {
    for (let seen = -1; seen !== j.messages.length; await pause(150)) seen = j.messages.length;
    for (; answered < j.mailReceipts.length; answered++) {
      const { id: email_id, idempotencyKey } = j.mailReceipts[answered];
      if (!idempotencyKey?.startsWith('notification/')) continue;
      const to = j.messages[Number(email_id.split('-').at(-1)) - 1].to.join();
      const bounced = to.includes(week.bounces.email) && now >= week.at(...week.bounces.from);
      const id = 'receipt-' + email_id, timestamp = String(Math.floor(now / 1000));
      const body = JSON.stringify({ type: bounced ? 'email.bounced' : 'email.delivered', data: { email_id, ...(bounced && { bounce: { type: 'Permanent' } }) } });
      const signature = createHmac('sha256', receiptKey).update(`${id}.${timestamp}.${body}`).digest('base64');
      const response = await j.raw(j.publicOrigin + '/api/intake/mail-events', { method: 'POST', body,
        headers: { 'Content-Type': 'application/json', 'svix-id': id, 'svix-timestamp': timestamp, 'svix-signature': 'v1,' + signature } });
      assert.equal(response.status, 200, await response.text());
    }
  }
  return Object.assign(j, {
    setClock, receipts,
    restart: async options => { await restart(options); await setClock(now); },
    /** Let time pass with the minute job running each hour, and at the minute reached. */
    async until([day, time]) {
      const target = week.at(day, time);
      assert.ok(target >= now, `January ${day} ${time} is still ahead`);
      for (let step = (Math.floor(now / hour) + 1) * hour; step < target; step += hour) {
        await setClock(step);
        await j.tick(step);
      }
      await setClock(target);
      await j.tick(target);
      await receipts();
      trace.at = `${week.days[day] ?? day + ' Jan'} ${time}`;
    },
    close: async () => { globalThis.Date = RealDate; await close(); },
  });
}

export async function runStatusWeek({ print = () => {} } = {}) {
  const trace = Object.assign([], { at: '4 Jan 09:00' });
  const say = (who, what, detail) => {
    const row = { at: trace.at, who, what, ...(detail === undefined ? {} : { detail }) };
    trace.push(row);
    print(row);
  };
  const j = await openWeek(trace);
  try { return await story(j, trace, say); } finally { await j.close(); }
}

async function story(j, trace, say) {
  // Set-up by the owner, before the agent arrives.
  await j.setClock(week.pageOpened);
  await j.signIn();
  const { settings } = await j.json('/api/app/page-settings');
  await j.json('/api/app/page-settings', 'PUT', {
    ...Object.fromEntries(['tagline', 'accentColor', 'hostname', 'mailFromAddress', 'template', 'footerCreditEnabled', 'widgetAllowedOrigins'].map(key => [key, settings[key]])),
    pageName: week.company.name, timezone: week.company.timezone,
  });
  const component = {};
  for (const name of week.company.components) component[name] = (await j.component(name)).id;
  const ids = names => names.map(name => component[name]);
  const client = await pairBusiness(j);
  client.seq = client.revision = 1;
  await j.tick(Date.now());

  // The agent: only what tools/list, the answers and docs/agents.md say.
  const tools = new Map((await client.mcp('tools/list')).result.tools.map(tool => [tool.name, tool]));
  const accepts = (name, field) => Boolean(tools.get(name)?.inputSchema.properties?.[field]);
  const readOnly = name => tools.get(name)?.annotations?.readOnlyHint;
  async function agent(name, args = {}) {
    name = 'lamp.' + name;
    if (!tools.has(name)) throw Error(`${name} is not in tools/list`);
    if (!readOnly(name)) args = { ...args, idempotency_key: randomUUID() };
    let answer = await client.tool(name, args);
    if (answer.result?.resultType === 'input_required') {
      say('agent', name, { args, held: answer.result._meta[APPROVAL].id });
      const decided = await client.decideApproval(answer);
      say('OWNER', 'approves ' + name, decided.body.approval?.state);
      answer = await client.tool(name, args);
    }
    const code = answer.result?.isError === false ? null : errorCode(answer);
    const data = code === null ? answer.result.structuredContent : undefined;
    const refusal = answer.result?._meta?.[ERROR];
    say('agent', name, { args, ...(code === null ? { answer: data } : { refused: code, refusal }) });
    return { ok: code === null, code, refusal, data };
  }
  const must = async (name, args) => {
    const answer = await agent(name, args);
    assert.ok(answer.ok, `${trace.at} ${name}: ${answer.code}`);
    return answer.data;
  };
  const stuck = text => say('agent', 'STUCK', text);
  const page = async () => Object.fromEntries(JSON.parse(await j.publicText('/api/public/v1/components')).data.map(row => [row.name, row.state]));
  const see = async what => { await j.receipts(); await j.tick(Date.now()); say('customer', what, await page()); };

  // Provider's and customers' parts.
  async function join(person) {
    const before = j.messages.length;
    const form = new URLSearchParams({ email: person.email });
    for (const id of ids(person.components)) form.append('componentId', id);
    const start = Date.now();
    const started = await submitPublicSubscription(j.raw, j.publicOrigin + '/subscribe', { method: 'POST', body: form },
      { waitForChallenge: async wait => j.setClock(start + wait) });
    assert.equal(started.status, 202, await started.text());
    for (let tries = 0; tries < 60 && !j.messages.slice(before).some(mail => mail.to.includes(person.email)); tries++) await pause(50);
    const mail = j.messages.slice(before).find(mail => mail.to.includes(person.email));
    if (!person.neverConfirms) assert.equal((await j.raw(mail.text.match(/https?:\/\/\S+\/confirm-subscription\/\S+/)[0])).status, 200);
    say('SUBSCRIBER', `${person.email} ${person.neverConfirms ? 'asks to join and never confirms' : 'joins'}`, person.components.join(', ') || 'everything');
  }
  async function leave(person) {
    const mail = j.messages.findLast(mail => mail.to.includes(person.email) && mail.headers?.['List-Unsubscribe']);
    const link = mail.headers['List-Unsubscribe'].match(/<(https:[^>]+)>/)[1];
    const response = await j.raw(link, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    assert.equal(response.status, 200, await response.text());
    say('SUBSCRIBER', person.email + ' leaves');
  }
  const moves = week.people.flatMap(person => [{ when: person.joins, run: () => join(person) },
    ...(person.leaves ? [{ when: person.leaves, run: () => leave(person) }] : [])])
    .sort((left, right) => week.at(...left.when) - week.at(...right.when));
  /** Move on to the next scene, with subscribers coming and going on the way. */
  async function until(when) {
    while (moves.length && week.at(...moves[0].when) <= week.at(...when)) {
      const move = moves.shift();
      await j.until(move.when);
      await move.run();
    }
    await j.until(when);
  }
  const signIn = async () => { await j.signIn(undefined, { fresh: true }); client.person.cookie = j.cookie; };

  // Monday. The agent looks round, connects the monitors and announces the maintenance.
  await until([11, '09:00']);
  await signIn();
  const listed = await must('components.list');
  assert.deepEqual(listed.components.map(row => row.name).sort(), [...week.company.components].sort());
  const mondayCount = await must('subscribers.counts');
  const key = randomBytes(32).toString('base64url');
  const { address_base } = await must('alerts.connect_uptime', { key, monitor_mappings: [
    { monitor_id: week.outage.monitor, component_id: component[week.outage.monitorComponent] },
    { monitor_id: week.falseAlarm.monitor, component_id: component[week.falseAlarm.component] },
  ] });
  /** The monitoring provider's part. Its receipt carries the incident ID that the agent is given. */
  async function monitor(monitorId, incidentKey, recovered) {
    const response = await j.raw(`${address_base}/${key}`, { method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Lamp-Timestamp': new Date().toISOString() },
      body: JSON.stringify({ schemaVersion: 2, id: `${incidentKey}:${recovered ? 'recovery' : 'trigger'}`, monitorId, incidentKey,
        title: `${recovered ? 'Recovered' : 'Down'}: ${monitorId}`, kind: recovered ? 'recovery' : 'trigger', state: recovered ? 'recovered' : 'firing',
        eventType: `uptime.incident.${recovered ? 'recovered' : 'firing'}`, observedAt: Date.now(), probes: [], explanation: 'Expected HTTP 200' }) });
    const body = await response.json();
    assert.equal(response.status, 202, JSON.stringify(body));
    say('MONITOR', `${monitorId} ${recovered ? 'recovered' : 'is failing'}`, body);
    return body.incidentId;
  }

  await until([11, '10:00']);
  const plan = week.maintenance;
  say('ENGINEER', `${plan.title}: ${plan.starts.join(' ')} to ${plan.ends.join(' ')}`);
  const maintenance = await must('maintenance.schedule', { title: plan.title, affected_audience: plan.audience, customer_impact: plan.impact,
    starts_at: week.iso(...plan.starts), ends_at: week.iso(...plan.ends), component_ids: ids(plan.components) });
  await see('page after the maintenance notice');
  await client.adopt(autonomousPolicy());
  say('OWNER', 'lets the agent publish by itself from now on');

  // Tuesday night. The maintenance overruns.
  await until(plan.overrunKnown);
  say('ENGINEER', `The upgrade needs longer, until about ${plan.newEnd[1]}. Saving is still paused.`);
  const running = (await must('maintenance.list')).maintenance.find(row => row.id === maintenance.id);
  let extended = false;
  if (tools.has('lamp.maintenance.extend')) {
    await must('maintenance.extend', { id: running.id, revision: running.revision, ends_at: week.iso(...plan.newEnd),
      affected_audience: plan.audience, customer_impact: plan.overrunImpact });
    extended = true;
  } else {
    await agent('maintenance.cancel', { id: running.id, revision: running.revision });
    stuck('No tool moves the end of running maintenance or finishes it. At 23:00 Lamp will tell customers that the work is completed. A person must extend it in Maintenance.');
  }
  await see('page once the overrun is known');
  await until([12, '23:05']);
  await see('page five minutes after the planned end');
  const holding = [];
  if (!extended) for (const row of (await must('components.list')).components.filter(row => plan.components.includes(row.name))) {
    // The only thing left is a standing claim beside a notice that says Completed.
    const set = await agent('components.set', { id: row.id, state: 'Under maintenance', revision: row.revision });
    if (set.ok) holding.push(row.id);
  }
  if (holding.length) await see('page after the agent works around it');
  await until(plan.reallyEnded);
  say('ENGINEER', 'The upgrade is done. Saving works again.');
  if (tools.has('lamp.maintenance.complete')) {
    const current = (await must('maintenance.list')).maintenance.find(row => row.id === maintenance.id);
    await must('maintenance.complete', { id: current.id, revision: current.revision });
  }
  for (const row of (await must('components.list')).components.filter(row => holding.includes(row.id))) await must('components.set', { id: row.id, state: null, revision: row.revision });
  await see('page once the work has really ended');

  // Wednesday. A full outage, then a notice with a mistake.
  const down = week.outage;
  await until(down.began);
  const incident = await monitor(down.monitor, 'outage-13-jan', false);
  await until(down.declared);
  const intake = await must('incidents.inspect', { id: incident });
  const states = state => down.components.map(name => ({ id: component[name], state }));
  let draft = await must('incidents.draft', { id: incident, revision: intake.revision, title: down.title, body: down.first,
    affected_audience: 'Every customer', next_update_at: week.iso(13, '09:50'), components: states('Major outage') });
  let live = await must('incidents.declare', { ...draft, channels: ['email'] });
  await see('page during the outage');
  await until(down.identified);
  const update = async (tool, args, extra = {}) => {
    const next = { id: args.id, body: args.body, lifecycle: args.lifecycle, ...extra };
    let saved = await agent('incidents.draft', { ...next, revision: args.revision });
    if (saved.code === 'revision_conflict') {
      const { revision } = await must('incidents.inspect', { id: args.id });
      if (!revision) {
        stuck('Nobody touched this incident, yet the revision no longer fits and inspect has none to give. The update is due now.');
        const id = args.id;
        const components = extra.components?.map(row => ({ componentId: row.id, state: row.state }));
        await j.save(id, { lifecycle: args.lifecycle, customerImpact: args.body, affectedAudience: args.audience, whatStillWorks: '', details: '', nextUpdateAt: extra.next_update_at ?? null, ...(components && { componentChanges: components }) });
        await j.publish(id, { channels: ['email'] });
        say('OWNER', 'has to write and publish the update in the console', args.body);
        const after = await must('incidents.inspect', { id });
        return { data: { id, revision: after.revision, update_id: after.updates.at(-1).id } };
      }
      saved = await agent('incidents.draft', { ...next, revision });
    }
    assert.ok(saved.ok, `${trace.at} incidents.draft: ${saved.code}`);
    return agent('incidents.' + tool, { ...saved.data, channels: ['email'] });
  };
  live = (await update('update', { ...live, audience: 'Every customer', body: down.mistake, lifecycle: 'Identified' }, { next_update_at: week.iso(13, '11:00') })).data;
  const wrong = live.update_id;
  await until(down.recovered);
  await monitor(down.monitor, 'outage-13-jan', true);
  await until(down.monitoring);
  live = (await update('update', { ...live, audience: 'Every customer', body: down.back, lifecycle: 'Monitoring' }, { next_update_at: week.iso(13, '11:15'), components: states('Operational') })).data;
  await see('page when the service is back');
  draft = await must('incidents.draft', { id: incident, revision: live.revision, body: down.end, lifecycle: 'Resolved' });
  const early = await agent('incidents.resolve', { ...draft, channels: ['email'] });
  assert.equal(early.code, 'incident_recovery_required');
  await until(down.closed);
  live = await must('incidents.resolve', { ...draft, channels: ['email'] });
  await see('page after the outage');

  await until(down.correction);
  say('SUPPORT', 'Customers are sending invoices twice. They were queued, not lost: do not ask anyone to send them again.');
  const correction = { body: down.corrected, lifecycle: 'Resolved' };
  const linked = accepts('lamp.incidents.draft', 'corrects_update_id');
  draft = await must('incidents.draft', { id: incident, revision: live.revision, ...correction, corrects_update_id: wrong });
  live = await must('incidents.resolve', { ...draft, channels: ['email'] });
  if (!linked) stuck('History shows corrects_update_id, so the agent sent it. No tool offers it, and the answer did not say it was dropped.');
  const { reference, updates, opened_at, resolved_at } = await must('incidents.inspect', { id: incident });
  assert.deepEqual([opened_at, resolved_at], [week.iso(...down.began), week.iso(...down.closed)], 'the correction moves neither end of the outage');
  const incidentPage = async () => (await j.publicText('/incidents/' + reference)).includes(`data-corrects-update-id="${wrong}"`);
  await see('page after the correction');
  say('customer', 'the wrong notice is marked as corrected', { on_page: await incidentPage(), in_history: updates.at(-1).corrects_update_id === wrong });

  // Thursday. A false alarm at night, a slow afternoon for some.
  const alarm = week.falseAlarm;
  await until(alarm.fired);
  const falseIncident = await monitor(alarm.monitor, 'false-14-jan', false);
  const alarmDraft = await must('incidents.inspect', { id: falseIncident });
  await until(alarm.recovered);
  await monitor(alarm.monitor, 'false-14-jan', true);
  await until(alarm.explained);
  say('ENGINEER', 'Bank feeds were fine. The monitor could not reach its own network. Do not publish this.');
  await agent('incidents.discard', { id: falseIncident, revision: alarmDraft.revision });
  await agent('incidents.inspect', { id: falseIncident });
  await see('page after the false alarm');

  const slow = week.slowdown;
  await until([14, '13:58']);
  say('SUPPORT', 'Since 13:40 large accounts wait up to 40 seconds for invoice search. Everyone else is fine. No monitor saw it.');
  await until(slow.declared);
  draft = await must('incidents.draft', { title: slow.title, body: slow.first, affected_audience: slow.audience, what_still_works: slow.still,
    ...(accepts('lamp.incidents.draft', 'opened_at') && { opened_at: week.iso(...slow.began) }), next_update_at: week.iso(14, '15:05'), components: [{ id: component[slow.component], state: 'Degraded performance' }] });
  const slowIncident = draft.id;
  live = await must('incidents.declare', { ...draft, channels: ['email'] });
  await until(slow.update);
  live = (await update('update', { ...live, audience: slow.audience, body: slow.second, lifecycle: 'Identified' }, { next_update_at: week.iso(14, '16:30') })).data;
  await until(slow.monitoring);
  say('ENGINEER', `Search has been fast again since ${slow.ended[1]}.`);
  live = (await update('update', { ...live, audience: slow.audience, body: slow.back, lifecycle: 'Monitoring' }, { next_update_at: week.iso(14, '17:00'), components: [{ id: component[slow.component], state: 'Operational' }] })).data;
  await until(slow.closed);
  live = (await update('resolve', { ...live, audience: slow.audience, body: slow.end, lifecycle: 'Resolved' })).data;
  await see('page after the slow afternoon');

  // Friday. The report to the owner, from what the door can answer.
  await until(week.report.friday);
  await signIn();
  const told = [];
  const window = component_id => ({ component_id, from: week.report.from, to: week.report.to });
  const history = async (tool, collection, component_id) => {
    const rows = [];
    for (let cursor = null; ;) {
      const answer = await must(tool, { window: window(component_id), limit: 50, ...(cursor && { cursor }) });
      rows.push(...answer[collection]);
      if (!(cursor = answer.next_cursor)) return rows;
    }
  };
  const seen = new Set();
  for (const id of Object.values(component)) {
    for (const row of await history('incidents.list', 'incidents', id)) for (const item of row.updates) if (!seen.has(item.id)) {
      seen.add(item.id);
      const reach = (await must('incidents.reach', { id: row.id, update_id: item.id })).channels.find(channel => channel.channel === 'email');
      told.push({ when: item.published_at, about: row.title, what: `${item.lifecycle}: ${item.body}`, ...(item.corrects_update_id && { corrects: item.corrects_update_id }), sent: reach?.committed, delivered: reach?.delivered, bounced: reach?.bounced });
    }
    for (const row of await history('maintenance.list', 'maintenance', id)) if (row.notice && !seen.has(row.notice.id)) {
      seen.add(row.notice.id);
      told.push({ when: row.notice.published_at, about: row.title, what: `${row.notice.kind}: ${row.notice.body}`, sent: 'not readable' });
    }
  }
  told.sort((left, right) => left.when.localeCompare(right.when));
  const count = await must('subscribers.counts');
  const figures = {};
  if (tools.has('lamp.components.uptime')) for (const [name, component_id] of Object.entries(component)) figures[name] = await must('components.uptime', { window: window(component_id) });
  else stuck('No tool answers with an uptime figure, how long a state was shown or why. A person must open the availability report in Lamp and read it out.');
  if (figures[slow.component]) assert.equal(figures[slow.component].states.at(-1).from, week.iso(...slow.began), 'the figure counts from the start customers read');
  const owner = {};
  for (const [name, id] of Object.entries(component)) owner[name] = await j.json(`/api/app/availability-report?component=${id}&month=2027-01&format=json`);
  assert.ok(!(await j.publicText('/history')).includes(alarm.monitor), 'the false alarm never reached a customer');
  return { trace, told, figures, owner, subscribers: { monday: mondayCount, friday: count }, incidents: { outage: incident, slow: slowIncident, falseIncident }, component };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const print = row => console.log(`${row.at.padEnd(10)} ${row.who.padEnd(10)} ${row.what} ${row.detail === undefined ? '' : JSON.stringify(row.detail)}`);
  const result = await runStatusWeek({ print });
  if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(result, null, 2) + '\n');
  for (const row of result.told) console.log('TOLD', JSON.stringify(row));
  console.log('FIGURES', JSON.stringify(result.figures, null, 1), 'SUBSCRIBERS', JSON.stringify(result.subscribers));
}
