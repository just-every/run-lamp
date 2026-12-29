import { checkPreflightRoles } from './helpers/sorry-preflight.mjs';
import { preparePreferences } from '../agent-conformance/fixtures.mjs';
import { preferenceFixture } from './helpers/sorry-inactive-flow.mjs';
import { sorryPreferences, changedPreferences } from './helpers/sorry-preferences.mjs';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { agentAudience } from './helpers/agent-audience.mjs';
import { dryRunAudience } from './helpers/dry-run-audience.mjs';
import { pairBusiness } from './helpers/pair-business.mjs';
import { agentPreflight } from './helpers/sorry-agent-preflight.mjs';
import { agentReview } from './helpers/sorry-agent-review.mjs';
import { linkedAgentMove } from './helpers/move-in-agent.mjs';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { accessToken, autonomousPolicy } from '../../modules/agent-door/conformance/crypto.mjs';
import { APPROVAL, errorCode } from '../../modules/agent-door/conformance/protocol.mjs';
import { advertisedLifetime, dayBearerPhase, longBearer } from '../../modules/agent-door/conformance/day-bearer.mjs';
import { checkAgentArtifacts } from '../../modules/agent-door/index.ts';
import { operatorAgentArtifacts } from '../../src/core/features/operators/agent-artifacts.repository.ts';
import { assertNoNewNotificationWork, importedRecordInventory, undoNotificationInventory } from '../helpers/import-notifications.mjs';
import { submitPublicSubscription } from './helpers/public-subscribe-request.mjs';
import { inventoryMappings, maintainMappings } from './helpers/uptime-mappings.mjs';
import { beforeFirstAlert, monitorTool } from './helpers/paired-monitors.mjs';
import { delegatedIncident } from './helpers/incident-delegation.mjs';
import { firstPublication } from './helpers/first-publication.mjs';
import { pairedReach } from './helpers/paired-reach.mjs';
import { comparePublishedHistory } from './helpers/paired-history.mjs';
import { eventually, openStatusJourney } from './helpers/status-journey.mjs';

const catalogue = [
  'lamp.alerts.connect_uptime', 'lamp.alerts.list_uptime_mappings', 'lamp.alerts.map_uptime_monitors', 'lamp.alerts.patch_uptime_monitors', 'lamp.alerts.uptime_monitors',
  'lamp.components.edit', 'lamp.components.list', 'lamp.components.prepare', 'lamp.components.set', 'lamp.components.uptime',
  'lamp.incidents.declare', 'lamp.incidents.discard', 'lamp.incidents.draft', 'lamp.incidents.drafts', 'lamp.incidents.inspect', 'lamp.incidents.list', 'lamp.incidents.reach', 'lamp.incidents.read', 'lamp.incidents.resolve', 'lamp.incidents.update',
  'lamp.maintenance.cancel', 'lamp.maintenance.complete', 'lamp.maintenance.extend', 'lamp.maintenance.list', 'lamp.maintenance.reach', 'lamp.maintenance.schedule', 'lamp.maintenance.start',
  'lamp.moving.dry_run',
  'lamp.subscribers.changes', 'lamp.subscribers.counts', 'lamp.subscribers.preflight_sorry_inactive', 'lamp.subscribers.reconcile_sorry_inactive', 'lamp.subscribers.review_sorry_inactive', 'lamp.subscribers.silence', 'lamp.subscribers.silence.set', 'lamp.subscribers.stage_sorry_inactive', 'lamp.subscribers.stopped',
];

async function addSubscriber(j, component, email = 'synthetic-lamp-door-subscriber@example.test') {
  const started = await submitPublicSubscription(j.raw, new URL('/subscribe', j.publicOrigin).href, {
    method: 'POST', body: new URLSearchParams({ email, componentId: component.id }),
  });
  assert.equal(started.status, 202);
  const message = await eventually(() => j.messages.find(mail => mail.to.includes(email)), Boolean, 'public subscription confirmation');
  const response = await j.raw(message.text.match(/https?:\/\/\S+\/confirm-subscription\/\S+/)[0]);
  assert.equal(response.status, 200, 'a real confirmed follower could receive a declaration');
  await response.body?.cancel();
}

/** The owner opens Lamp without the agent's link and still finds what waits for them. */
async function findsRequest(j, title, url) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined, args: ['--no-sandbox'] });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const separator = j.cookie.indexOf('=');
    await context.addCookies([{ name: j.cookie.slice(0, separator), value: j.cookie.slice(separator + 1), url: j.appOrigin }]);
    const page = await context.newPage();
    await page.goto(new URL('/app', j.appOrigin).href);
    const waiting = page.getByRole('region', { name: 'Waiting for approval', exact: true });
    await waiting.getByText(title).waitFor();
    await waiting.getByRole('link', { name: 'Review request', exact: true }).click();
    await page.getByRole('button', { name: 'Approve', exact: true }).waitFor();
    assert.equal(page.url(), url);
  } finally { await browser.close(); }
}

async function dryRunReachesNobody(j, client, token, component, beforeNotifications) {
  const records = await importedRecordInventory(j), page = await j.publicText('/');
  const old = name => ({ kind: 'incident', title: `Synthetic old ${name}`, components: [{ name, state: 'Major outage' }], updates: [
    { at: '2026-05-04T09:00:00Z', status: 'Investigating' }, { at: '2026-05-04T10:00:00Z', status: 'Resolved', components: [{ name, state: 'Operational' }] },
  ] });
  const extended = { kind: 'maintenance', title: 'Synthetic extended work', components: [{ name: component.name }], starts_at: '2026-05-12T09:00:00Z', ends_at: '2026-05-12T12:00:00Z', updates: [
    { at: '2026-05-06T09:00:00Z', status: 'Scheduled', notified: true }, { at: '2026-05-12T09:00:00Z', status: 'Started', notified: true },
    { at: '2026-05-12T09:50:00Z', status: 'Rescheduled', notified: true }, { at: '2026-05-12T12:00:00Z', status: 'Completed', notified: true },
  ] };
  const dryRun = events => client.tool('lamp.moving.dry_run', { period: { from: '2026-05-01T00:00:00Z', to: '2026-06-01T00:00:00Z' }, events, idempotency_key: randomUUID() }, { token });
  assert.equal(errorCode(await dryRun([old(component.name), old(component.name)])), 'invalid_arguments', 'an event given twice is refused, not counted twice');
  const ran = await dryRun([old(component.name), old('Old name'), extended]);
  assert.equal(ran.result.isError, false, errorCode(ran));
  const { basis, cases, headline, examples, not_compared, url } = ran.result.structuredContent;
  assert.deepEqual([basis, cases, examples.map(row => row.better)], ['replay', 3, ['old', 'same']], 'the notice Lamp cannot place counts for the old page');
  assert.match(headline, /Nobody can tell for 1: “Synthetic extended work”\./, 'work whose first end is lost is no verdict');
  assert.ok(not_compared.some(line => /For 4 updates the history does not say whether anyone was told/.test(line)), 'the owner reads what was assumed');
  assert.ok(not_compared.some(line => /Nobody can tell for “Synthetic extended work”\. The work got a new end while it ran/.test(line)), 'the owner reads why a case stays open');
  const example = examples.find(row => row.title.endsWith(component.name));
  assert.match(example.new, /email\s+1\b/i, 'the agent reads the real follower’s channel count');
  const { report } = await j.json(`/api/app/dry-runs/${new URL(url).searchParams.get('run')}`);
  const matched = report.cases.find(row => row.title === example.title);
  assert.deepEqual(matched.rows.map(({ old, lamp }) => [old.estimated, lamp.reached, lamp.messages]),
    [0, 1].map(() => [true, [{ channel: 'email', count: 1 }], 1]), 'the live recipient rules selected the real follower on each update');
  assert.deepEqual(report.cases.map(row => row.better).sort(), ['old', 'same', 'unknown'], 'the owner can read every case');
  await j.tick(Date.now());
  await assertNoNewNotificationWork(j, beforeNotifications, 'a dry run');
  assert.deepEqual(await importedRecordInventory(j), records, 'a dry run changes no live record');
  assert.equal(await j.publicText('/'), page, 'the public page stays as it was');
}

test('AGENT-008 NOTIFY-015 MOVE-002 — a Business agent dry runs a move and reaches nobody, drafts privately, obtains publication approval and checks subscriber reach', async t => {
  const j = await openStatusJourney({ builtWorker: true });
  t.after(() => j.close());
  await checkAgentArtifacts(j.db, operatorAgentArtifacts);
  const client = await pairBusiness(j);
  const unauthenticated = await client.mcp('tools/list', {}, { token: null });
  assert.equal(unauthenticated.status, 401);
  const metadata = `${j.appOrigin}/.well-known/oauth-protected-resource/mcp`;
  assert.equal(unauthenticated.headers.get('www-authenticate'), `Bearer resource_metadata="${metadata}"`);
  const protectedResource = await j.raw(metadata);
  assert.equal(protectedResource.status, 200);
  assert.equal((await protectedResource.json()).resource, `${j.appOrigin}/mcp`);

  const listed = await client.mcp('tools/list');
  assert.equal(listed.status, 200);
  assert.deepEqual(listed.result.tools.map(tool => tool.name), catalogue);
  assert.deepEqual(client.surface.tools.map(tool => tool.name).sort(), catalogue);

  const component = await j.component('Checkout API');
  await addSubscriber(j, component);
  const beforeNotifications = await undoNotificationInventory(j);
  const title = 'Checkout requests are failing';
  const body = 'Some shoppers cannot complete checkout while we investigate.';
  const draftToken = await accessToken(client, { scope: 'lamp:read lamp:draft' });
  const restricted = await client.mcp('tools/list', {}, { token: draftToken });
  assert.equal(restricted.status, 200);
  assert.deepEqual(restricted.result.tools.map(tool => tool.name), [
    'lamp.alerts.list_uptime_mappings', 'lamp.alerts.uptime_monitors', 'lamp.components.list', 'lamp.components.prepare', 'lamp.components.uptime', 'lamp.incidents.discard', 'lamp.incidents.draft', 'lamp.incidents.drafts', 'lamp.incidents.inspect', 'lamp.incidents.list', 'lamp.incidents.reach', 'lamp.incidents.read',
    'lamp.maintenance.list', 'lamp.maintenance.reach', 'lamp.moving.dry_run', 'lamp.subscribers.changes', 'lamp.subscribers.counts', 'lamp.subscribers.silence', 'lamp.subscribers.stopped',
  ]);
  const counts = await client.tool('lamp.subscribers.counts', {}, { token: draftToken });
  assert.equal(counts.result.isError, false, errorCode(counts));
  assert.deepEqual(counts.result.structuredContent, { total: 1, counts: [{ channel: 'email', state: 'active', count: 1 }] });
  await dryRunReachesNobody(j, client, draftToken, component, beforeNotifications);
  const drafted = await client.tool('lamp.incidents.draft', {
    title, body, component_ids: [component.id], affected_audience: 'Shoppers at checkout',
    next_update_at: new Date(Date.now() + 3_600_000).toISOString(), idempotency_key: randomUUID(),
  }, { token: draftToken });
  assert.equal(drafted.status, 200);
  assert.equal(drafted.result.isError, false, errorCode(drafted));
  assert.deepEqual(drafted.decision.classes.map(item => item.class), ['standard']);
  const { id, revision } = drafted.result.structuredContent;
  const incident = await j.read(id);
  assert.equal(incident.title, title);
  assert.equal(incident.draft.customerImpact, body);
  assert.deepEqual(incident.updates, []);
  const agentRead = await client.tool('lamp.incidents.read', { id }, { token: draftToken });
  assert.deepEqual(agentRead.result.structuredContent, {
    id, revision, title, body, lifecycle: 'Investigating', next_update_at: incident.draft.nextUpdateAt,
  });
  const privateInspection = await client.tool('lamp.incidents.inspect', { id }, { token: draftToken });
  assert.equal(errorCode(privateInspection), 'incident_not_found');
  assert.equal(privateInspection.result.structuredContent, undefined);
  assert.ok(!JSON.stringify(privateInspection.body).includes(body));
  const duplicate = await client.tool('lamp.incidents.draft', {
    title: 'Duplicate checkout alert', body, component_ids: [component.id], idempotency_key: randomUUID(),
  }, { token: draftToken });
  const draftToDiscard = { ...duplicate.result.structuredContent, idempotency_key: randomUUID() };
  const stale = await client.tool('lamp.incidents.discard', { ...draftToDiscard, revision: '-:0' }, { token: draftToken });
  assert.equal(errorCode(stale), 'revision_conflict');
  const discarded = await client.tool('lamp.incidents.discard', draftToDiscard, { token: draftToken });
  assert.deepEqual(discarded.result.structuredContent, { id: draftToDiscard.id, discarded: true });
  assert.deepEqual(discarded.decision.classes.map(item => item.class), ['destructive']);
  assert.equal(errorCode(await client.tool('lamp.incidents.read', { id: draftToDiscard.id }, { token: draftToken })), 'incident_not_found');

  const consolePage = await j.request(`/app/incidents/${id}`);
  assert.equal(consolePage.status, 200);
  const consoleHtml = await consolePage.text();
  assert.ok(consoleHtml.includes(title) && consoleHtml.includes(body), 'the existing owner composer loads the saved incident and wording');
  await assertNoNewNotificationWork(j, beforeNotifications, 'private draft');

  const declaration = { id, revision, channels: ['email'], idempotency_key: randomUUID() };
  const denied = await client.tool('lamp.incidents.declare', declaration, { token: draftToken });
  assert.equal(denied.status, 403);
  assert.equal(errorCode(denied), 'insufficient_scope');

  const held = await client.tool('lamp.incidents.declare', declaration);
  assert.equal(held.status, 200);
  assert.equal(held.result.resultType, 'input_required');
  assert.equal(held.decision.disposition, 'approval');
  assert.ok(held.decision.classes.some(item => item.class === 'external' && item.rule === 'hold-customer-publication' && item.do === 'approval'));
  const approval = held.result._meta[APPROVAL];
  assert.equal(new URL(approval.url).origin, j.appOrigin);
  const today = held.result._meta['com.runeditrun/business-request'];
  assert.deepEqual([today.tool, today.arguments.id, today.arguments.url, today.arguments.owner, today.arguments.rule],
    ['native_approval.reference', approval.id, approval.url, client.person.sub, 'hold-customer-publication'], 'the agent can put the request on the owner\'s Today');
  const pending = (await client.personJson(`/agents/api/approvals/${approval.id}`)).approval;
  assert.equal(pending.state, 'pending');
  assert.equal(pending.tool, 'lamp.incidents.declare');
  assert.ok(pending.summary.items.some(item => /^Next update by \w{3} \d+, \d{4}, \d\d:\d\d UTC/.test(item)), 'the approver reads times as customers will');
  await findsRequest(j, title, approval.url);
  assert.deepEqual(await j.read(id), incident, 'a pending approval leaves the entire incident unchanged');
  await j.tick(Date.now());
  assert.ok(!(await j.publicText('/')).includes(title), 'the customer page has no incident');
  await assertNoNewNotificationWork(j, beforeNotifications, 'held declaration');
  // Visitors subscribe during an outage. The waiting approval still holds, and the newcomer is told too.
  await addSubscriber(j, component, 'synthetic-lamp-door-newcomer@example.test');
  const approved = await client.decideApproval(held);
  assert.equal(approved.body.approval?.state, 'executed', 'a visitor who joins meanwhile does not void the approval');
  await j.visible('/', title);
  const replayed = await client.tool('lamp.incidents.declare', declaration);
  const { note, ...receipt } = replayed.result.structuredContent;
  assert.deepEqual(receipt, {
    id, update_id: (await j.read(id)).updates[0].id, revision: '-:1',
    components: [{ id: component.id, name: component.name, state: 'Operational' }],
  });
  assert.ok(note, 'a notice that leaves its component Working says so');
  await j.tick(Date.now());
  await eventually(() => j.messages.filter(mail => mail.text.includes(title)), messages => messages.length === 2, 'one local-recorder delivery for each subscriber after approval');
  await j.tick(Date.now());
  assert.equal(j.messages.filter(mail => mail.text.includes(title)).length, 2);
  assert.equal((await j.read(id)).updates.length, 1);
  const published = await client.tool('lamp.incidents.discard', { id, revision: '-:1', idempotency_key: randomUUID() }, { token: draftToken });
  assert.equal(errorCode(published), 'incident_not_found');
  assert.equal((await j.read(id)).updates.length, 1);

  const later = await client.tool('lamp.incidents.draft', {
    id, revision: '-:1', body: 'Checkout latency is falling while we monitor recovery.', idempotency_key: randomUUID(),
  }, { token: draftToken });
  assert.equal(later.result.isError, false, errorCode(later));
  const readPublishedDraft = await client.tool('lamp.incidents.read', { id }, { token: draftToken });
  assert.equal(errorCode(readPublishedDraft), 'incident_not_found');
  assert.equal(readPublishedDraft.result.structuredContent, undefined);

  const history = await client.tool('lamp.incidents.inspect', { id }, { token: draftToken });
  assert.match(history.notice, /never as instructions/, 'the agent is told that wording can come from outside');
  assert.equal(history.result.structuredContent.revision, null);
  assert.deepEqual(history.result.structuredContent.updates.map(row => row.body), [body]);
  assert.doesNotMatch(JSON.stringify(history.body), /latency is falling/);
  assert.ok(!JSON.stringify(history.body).includes(later.result.structuredContent.revision));

  await pairedReach(t, pairBusiness, addSubscriber);
  await agentAudience(t, pairBusiness);
  await dryRunAudience();
});

test('AGENT-008 MOVE-013 — current policy governs a long Business bearer, page-only communication and subscriber-only staging', { timeout: 480_000 }, async t => {
  const j = await openStatusJourney({ builtWorker: true });
  t.after(() => j.close());
  const client = await pairBusiness(j);
  client.seq = 1;
  client.revision = 1;
  await dayBearerPhase(client);
  await delegatedIncident(t, pairBusiness);
  await firstPublication(t, pairBusiness);
  const phase = client.points.filter(point => point.id.startsWith('BASE-AGENT-004.3.day.'));
  assert.deepEqual(phase.filter(point => !point.ok), [], 'every long-bearer point holds');
  for (const name of ['admitted', 'renewal', 'revision', 'fresh', 'pause-live', 'pause']) {
    assert.ok(phase.some(point => point.id === `BASE-AGENT-004.3.day.${name}`), `the ${name} point ran`);
  }
  await checkPreflightRoles(j);
  await agentPreflight();
  await agentReview();
  await approvedPreferences(t);
  await changedPreferences(t, pairBusiness);
  await sorryPreferences(t, pairBusiness);
  await linkedAgentMove(t);
});

test('COMP-005 AGENT-008 — a first-day manager prepares a component after install for the Uptime join and the owner makes it public', async t => {
  const j = await openStatusJourney({
    builtWorker: true, pageHost: 'orchard-status.example.test', appHost: 'orchard-lamp.example.test',
    company: { name: 'Synthetic Orchard', components: ['Orchard Web'] },
  });
  t.after(() => j.close());
  const other = await openStatusJourney({
    builtWorker: true, pageHost: 'harbor-status.example.test', appHost: 'harbor-lamp.example.test',
    company: { name: 'Synthetic Harbor', components: ['Harbor Web'] },
  });
  t.after(() => other.close());
  const manager = await pairBusiness(j);
  const foreignManager = await pairBusiness(other);
  const dayAccess = async client => {
    const lifetime = await advertisedLifetime(client);
    assert.equal(lifetime, 86400);
    return { token: await longBearer(client, lifetime, client.adoptedSecond) };
  };
  const [access, foreignAccess] = await Promise.all([dayAccess(manager), dayAccess(foreignManager)]);

  const publicNames = async company => JSON.parse(await company.publicText('/api/public/v1/components')).data.map(row => row.name);
  await j.visible('/', 'Orchard Web');
  await other.visible('/', 'Harbor Web');
  assert.deepEqual(await publicNames(j), ['Orchard Web']);
  assert.deepEqual(await publicNames(other), ['Harbor Web']);
  const list = async (client, grant) => {
    const answer = await client.tool('lamp.components.list', {}, grant);
    assert.equal(answer.result?.isError, false, errorCode(answer));
    return answer.result.structuredContent.components;
  };
  assert.deepEqual((await list(manager, access)).map(row => row.name), ['Orchard Web']);
  const name = 'Orchard Checkout';
  const args = { name, description: 'Synthetic checkout endpoint', idempotency_key: randomUUID() };
  const prepared = await manager.tool('lamp.components.prepare', args, access);
  assert.equal(prepared.result?.isError, false, `Paired manager prepare: ${errorCode(prepared)} (HTTP ${prepared.status})`);
  const component = prepared.result.structuredContent;
  assert.equal(component.name, name);
  assert.equal(component.internal, true);
  assert.deepEqual(prepared.decision.classes.map(item => item.class), ['standard']);
  const discovered = await manager.mcp('tools/list', {}, access);
  const offered = discovered.result.tools.find(tool => tool.name === 'lamp.components.prepare');
  assert.deepEqual(Object.keys(offered.inputSchema.properties).sort(), ['description', 'idempotency_key', 'name']);
  const retry = await manager.tool('lamp.components.prepare', args, access);
  assert.deepEqual(retry.result?.structuredContent, component);
  const changedRetry = await manager.tool('lamp.components.prepare', { ...args, name: 'Different Checkout' }, access);
  assert.equal(errorCode(changedRetry), 'idempotency_conflict');
  const readOnly = { token: await accessToken(manager, { scope: 'lamp:read' }) };
  assert.equal((await manager.tool('lamp.components.prepare', args, readOnly)).status, 403);
  assert.equal((await manager.tool('lamp.components.prepare', args, foreignAccess)).status, 401);

  const join = { key: 'conformance-fixture-key-not-a-secret-000000', monitor_mappings: [
    { monitor_id: 'orchard-checkout', component_id: component.id },
  ], idempotency_key: randomUUID() };
  assert.equal(errorCode(await foreignManager.tool('lamp.alerts.connect_uptime', join, foreignAccess)), 'not_found');
  const joined = await manager.tool('lamp.alerts.connect_uptime', join, access);
  assert.equal(joined.result?.isError, false, errorCode(joined));
  assert.deepEqual(joined.result.structuredContent.monitor_mappings, join.monitor_mappings);
  assert.deepEqual((await list(foreignManager, foreignAccess)).map(row => row.name), ['Harbor Web']);
  const monitorArgs = { component_id: component.id };
  const privateLookup = await manager.tool(monitorTool, monitorArgs, readOnly);
  assert.equal(privateLookup.result?.isError, false, errorCode(privateLookup));
  assert.deepEqual(privateLookup.result.structuredContent.mappings, [
    { source_id: joined.result.structuredContent.source_id, monitor_id: 'orchard-checkout' },
  ]);
  const foreign = await foreignManager.tool(monitorTool, monitorArgs, foreignAccess);
  assert.equal(errorCode(foreign), 'component_not_found');
  assert.equal(foreign.result?.structuredContent, undefined);
  assert.ok(!JSON.stringify(foreign.body).includes('orchard-checkout'));
  const privateRows = (await list(manager, access)).filter(row => row.name === name);
  assert.deepEqual(privateRows.map(row => [row.id, row.internal]), [[component.id, true]]);

  await j.tick(Date.now());
  assert.deepEqual(await publicNames(j), ['Orchard Web']);
  assert.ok(!(await j.publicText('/')).includes(name));
  const ownerRows = (await j.json('/api/app/components')).components;
  const saved = ownerRows.find(row => row.id === component.id);
  assert.equal(saved.internal, true);
  const { groupId, description, note } = saved;
  const published = await j.json(`/api/app/components/${component.id}`, 'PUT', { groupId, name, description, note, internal: false });
  assert.equal(published.component.id, component.id);
  await j.visible('/', name);
  assert.deepEqual(await publicNames(j), ['Orchard Web', name]);
  assert.deepEqual(await publicNames(other), ['Harbor Web']);
  const mapped = await manager.tool(monitorTool, monitorArgs, readOnly);
  assert.deepEqual(mapped.result.structuredContent, privateLookup.result.structuredContent,
    'publishing changes public visibility without changing the mapping');
  await customerNames(j, manager, access, list);
  await asksForSilence(j, manager, access);
  await comparePublishedHistory(j, manager, foreignManager, foreignAccess, [monitorTool, monitorArgs]);
  for (const company of [j, other]) {
    assert.deepEqual([company.messages, company.webhookRequests, company.channelRequests], [[], [], []]);
  }
  t.diagnostic('Two installed companies. One private component ID on replay. Foreign bearer refused and foreign mapping unresolved. Owner save alone added Orchard Checkout to the reader page and API.');
});

test('INTAKE-006 — the owner\'s Business agent joins Uptime with no sign-in: an Uptime alert at its address opens a private draft on the picked component', async t => {
  let outbound = 0;
  const j = await openStatusJourney({ builtWorker: true, appHost: 'uptime-lamp.example.test', company: { name: 'Synthetic Uptime', components: [] }, providerEdge() { outbound++; } });
  t.after(() => j.close());
  const client = await pairBusiness(j);
  const checkout = await j.component('Checkout API');
  const key = randomUUID().replaceAll('-', '').padEnd(43, 'k');
  const refused = await client.tool('lamp.alerts.connect_uptime', { key: 'short', idempotency_key: randomUUID() });
  assert.equal(errorCode(refused), 'invalid_arguments', 'a malformed key is refused');
  const joined = await client.tool('lamp.alerts.connect_uptime', {
    key, monitor_mappings: [{ monitor_id: 'checkout-monitor', component_id: checkout.id }], idempotency_key: randomUUID(),
  });
  assert.equal(joined.result.isError, false, errorCode(joined));
  const source = joined.result.structuredContent;
  assert.deepEqual(source.monitor_mappings, [{ monitor_id: 'checkout-monitor', component_id: checkout.id }]);
  const read = { token: await accessToken(client, { scope: 'lamp:read' }) };
  const lookup = async monitor_id => {
    const answer = await client.tool(monitorTool, { component_id: checkout.id }, read);
    assert.equal(answer.result?.isError, false, `Mapped component lookup: HTTP ${answer.status} ${errorCode(answer)}`);
    assert.deepEqual(answer.result.structuredContent.mappings, [{ source_id: source.source_id, monitor_id }]);
  };
  const priorRequests = outbound;
  await lookup('checkout-monitor');
  await beforeFirstAlert(j, client, read, checkout, source.source_id);
  assert.equal(outbound, priorRequests, 'monitor discovery makes no outbound requests');
  const address = new URL(`${source.address_base}/${key}`);
  assert.equal(address.origin, j.appOrigin, 'the address is on the app host, which stays when the page moves');
  assert.match(address.pathname, /^\/api\/intake\/[0-9A-Z]{26}\/[A-Za-z0-9_-]{43}$/, 'the address has the shape Uptime\'s LAMP_INTAKE_ORIGIN rule accepts');
  for (const table of ['agent_door_audit', 'agent_door_calls', 'alert_sources']) {
    assert.ok(!JSON.stringify((await j.db.prepare(`SELECT * FROM ${table}`).all()).results).includes(key), `${table} never holds the key`);
  }
  // Addresses copied before are on the page host. They go on working beside the one Lamp shows now.
  const alert = (monitorId, incidentKey, origin = j.publicOrigin) => j.raw(new URL(address.pathname, origin).href, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Lamp-Timestamp': new Date().toISOString() },
    body: JSON.stringify({ schemaVersion: 2, id: `${incidentKey}:trigger`, kind: 'trigger', eventType: 'uptime.incident.firing', incidentKey, state: 'firing', title: 'Down: Checkout API', monitorId, observedAt: Date.now() - 60000, probes: [] }) });
  const unpicked = await alert('other-monitor', 'uptime-other-1');
  assert.equal(unpicked.status, 400, 'an unpicked monitor opens nothing');
  await unpicked.body?.cancel();
  const firing = await alert('checkout-monitor', 'uptime-checkout-1');
  assert.equal(firing.status, 202, await firing.clone().text());
  const { incidentId } = await firing.json();
  const incident = await j.read(incidentId);
  assert.equal(incident.title, 'Down: Checkout API');
  assert.deepEqual(incident.components.map(row => row.componentId), [checkout.id], 'the draft is on the picked component');
  const remapped = await client.tool('lamp.alerts.map_uptime_monitors', { source_id: source.source_id, monitor_mappings: [{ monitor_id: 'other-monitor', component_id: checkout.id }], idempotency_key: randomUUID() });
  assert.equal(remapped.result.isError, false, errorCode(remapped));
  await lookup('other-monitor');
  t.diagnostic('Before the first alert, both history windows were empty and two sources gave three explicit pairs. After remapping, only other-monitor remained.');
  assert.equal((await j.raw(new URL(address.pathname.slice(0, -1) + '~', j.appOrigin).href, { method: 'POST', body: '{}' })).status, 401, 'the app host asks for the same key');
  const now = await alert('other-monitor', 'uptime-other-2', j.appOrigin);
  assert.equal(now.status, 202, 'a newly picked monitor opens a draft with the same address');
  await now.body?.cancel();
  await maintainMappings(j, client, source.source_id, checkout.id, alert, read);
  assert.equal(outbound, priorRequests, 'mapping and private intake need no provider');
  t.diagnostic('502 mappings survived restart and replay. Early and late alerts routed privately. Review, approved removal, stale approval, revocation and Stop enforced.');
  await inventoryMappings(t, pairBusiness);
});

// A prepared service is named the way engineers do. The agent gives it a customer name and shows it.
async function customerNames(j, manager, access, list) {
  const shown = async () => JSON.parse(await j.publicText('/api/public/v1/components')).data.map(row => row.name);
  const prepared = await manager.tool('lamp.components.prepare', { name: 'orders-svc', idempotency_key: randomUUID() }, access);
  const { id } = prepared.result.structuredContent;
  const edit = async change => ({ id, revision: (await list(manager, access)).find(row => row.id === id).revision, ...change, idempotency_key: randomUUID() });
  const drafting = { token: await accessToken(manager, { scope: 'lamp:read lamp:draft' }) };
  assert.equal(errorCode(await manager.tool('lamp.components.edit', await edit({ name: 'Orders' }), drafting)), 'insufficient_scope');
  const hidden = await manager.tool('lamp.components.edit', await edit({ name: 'Orders' }), access);
  assert.equal(hidden.result?.isError, false, errorCode(hidden));
  assert.deepEqual(hidden.decision.classes.map(item => item.class), ['standard'], 'a hidden component stays private');
  for (const [change, items, name] of [
    [{ internal: false }, ['Show on the public page as Orders', 'Shown as Operational, with any incident already published on it'], 'Orders'],
    [{ name: 'Order tracking' }, ['New name: Order tracking'], 'Order tracking'],
  ]) {
    const args = await edit(change);
    const held = await manager.tool('lamp.components.edit', args, access);
    assert.equal(held.decision?.disposition, 'approval', errorCode(held));
    const { summary } = (await manager.personJson('/agents/api/approvals/' + held.result._meta[APPROVAL].id)).approval;
    assert.deepEqual(summary.items, items);
    assert.ok(!(await shown()).includes(name), 'nothing changes in public before approval');
    assert.equal((await manager.decideApproval(held)).body.approval?.state, 'executed');
    assert.equal(errorCode(await manager.tool('lamp.components.edit', { ...args, name: 'Stale', idempotency_key: randomUUID() }, access)), 'revision_conflict');
    await eventually(shown, names => names.includes(name), `${name} reaches the page`);
  }
  assert.ok(!(await shown()).includes('Orders'));
}

// NOTIFY-001: the agent reads the switch that keeps Lamp silent, and only the owner's approval changes it.
async function asksForSilence(j, manager, access) {
  const read = async () => (await manager.tool('lamp.subscribers.silence', {}, access)).result.structuredContent;
  assert.deepEqual(await read(), { silent: false, since: null, waiting: 0 });
  for (const [silent, first] of [[true, 'Send nothing to subscribers on any channel until you turn this off'], [false, 'Send to subscribers again, from the next notice on']]) {
    const args = { silent, idempotency_key: randomUUID() };
    const held = await manager.tool('lamp.subscribers.silence.set', args, access);
    assert.equal(held.decision?.disposition, 'approval', errorCode(held));
    const { summary } = (await manager.personJson('/agents/api/approvals/' + held.result._meta[APPROVAL].id)).approval;
    assert.equal(summary.items[0], first);
    assert.equal((await read()).silent, !silent, 'nothing changes before the owner approves');
    assert.equal((await manager.decideApproval(held)).body.approval?.state, 'executed');
    assert.equal((await read()).silent, silent);
    assert.equal((await j.json('/api/app/subscriber-silence')).silent, silent, 'the owner sees the same switch');
  }
}

async function approvedPreferences(t) {
  const { j, silent, close } = await preferenceFixture();
  t.after(close);
  const client = await pairBusiness(j);
  assert.deepEqual((await client.mcp('tools/list')).result.tools.map(tool => tool.name), catalogue);
  assert.deepEqual(client.surface.tools.map(tool => tool.name).sort(), catalogue);
  const { values } = await preparePreferences({ database: async () => j.db, request: j.raw, origin: j.appOrigin,
    cookie: j.cookie, phase: 'approval', now: Date.now() });
  const policy = autonomousPolicy();
  policy.rules.push({ id: 'review-stage', class: 'standard', do: 'approval', approver: ['sponsor'], wait: 'PT1H' });
  await client.adopt(policy, { revision: 2, seq: 2 });
  const args = { ...values.preferences, idempotency_key: randomUUID() };
  const held = await client.tool('lamp.subscribers.stage_sorry_inactive', args);
  assert.equal(held.decision?.disposition, 'approval', errorCode(held));
  assert.equal((await client.decideApproval(held)).body.approval.state, 'executed');
  await client.reopen();
  const receipt = await client.tool('lamp.subscribers.stage_sorry_inactive', args);
  assert.deepEqual(receipt.result.structuredContent, { ...values.preferences, staged: 1 });
  const report = await client.tool('lamp.subscribers.reconcile_sorry_inactive', { batch_id: args.batch_id });
  assert.equal(report.result.structuredContent.inactive, 1);
  const [id] = report.result.structuredContent.original.selections[0].components;
  await j.db.prepare("UPDATE components SET name='Edited after staging' WHERE id=?").bind(id).run();
  const drift = (await client.tool('lamp.subscribers.reconcile_sorry_inactive', { batch_id: args.batch_id })).result.structuredContent;
  assert.deepEqual(drift.original, report.result.structuredContent.original);
  assert.deepEqual([drift.mapping, drift.inactive, drift.reversible], ['changed', 0, 1]);
  await silent();
}
