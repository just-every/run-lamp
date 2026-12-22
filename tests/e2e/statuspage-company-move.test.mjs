import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { hashToken } from '../../node_modules/@runeditrun/rer/modules/operator-auth/crypto.mjs';
import { createMoveInClient } from '../../src/core/features/statuspage-import/move-in-client.ts';
import { test } from 'node:test';
import { checkCaptureFormats, packFirstUptimePeriods } from './helpers/statuspage-company-invalid.mjs';
import { openStatusJourney } from './helpers/status-journey.mjs';
import { importedRecordInventory, moveInDoor, notificationInventory } from '../helpers/import-notifications.mjs';
import { openWorkFlow } from './helpers/statuspage-open-work.mjs';
import { captureFiles, checkCompanyRecords, checkPublicCompany, nativeInventory, sourceInventory } from './helpers/statuspage-company-records.mjs';

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

test('MOVE-001 MOVE-002 MOVE-003 — a company carries complete Statuspage responses through review, silent publication and repeat', { timeout: 600_000 }, async t => {
  const files = await captureFiles();
  const source = sourceInventory(files);
  const runtime = await openStatusJourney();
  try {
    const read = path => runtime.json(path);
    const send = (path, body, headers) => runtime.api(path, body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) });
    const move = moveInDoor(send);
    const input = { source: 'statuspage', files: packFirstUptimePeriods(files) };
    const before = digest(await nativeInventory(read));
    const quiet = digest(await notificationInventory(runtime));
    await checkCaptureFormats(move, input);
    const review = await move.preview(input);
    assert.equal(review.status, 200, review.body?.error);
    assert.equal(review.body.report.state, 'dry run');
    assert.equal(digest(await nativeInventory(read)), before, 'preview leaves settings and every native record intact');
    assert.equal(digest(await notificationInventory(runtime)), quiet, 'preview is silent');
    const load = await move.apply(review.body);
    assert.equal(load.status, 200, load.body?.error);
    assert.equal(load.body.job.state, 'completed');
    for (const { cutover, childCounts } of [review.body.report, load.body.report]) {
      assert.deepEqual(childCounts, {
        uptimeRanges: { read: 24, carried: 24 },
        incidentUpdates: { read: 58, carried: 58 },
        maintenanceUpdates: { read: 13, carried: 13 },
      });
      assert.equal(cutover.subscribers, source.subscribers.length);
      assert.equal(cutover.inactiveSubscribers, source.subscribers.filter(row => row.expectedState !== 'active').length);
    }
    await move.waitForPublication();
    const inventory = await nativeInventory(read);
    const census = await checkCompanyRecords(source, inventory, read);
    await checkPublicCompany(source, async path => (await runtime.publicResponse(path)).json());
    assert.deepEqual(census, { page: 1, groups: 3, components: 12, uptimePeriods: 24, incidents: 15, incidentUpdates: 58, maintenance: 4, maintenanceUpdates: 13, subscribers: 157, subscriberStates: { active: 129, pending: 11, deactivated: 17 } });
    const evidence = await read('/api/app/statuspage-import/jobs/' + load.body.job.id + '/verification');
    assert.match(evidence.mapping.policy, /statuspage/i);
    for (const counts of [evidence.sourceCounts, evidence.nativeCounts]) {
      assert.equal(counts.page, 1);
      assert.equal(counts.subscriber, source.subscribers.length);
    }
    assert.equal(evidence.unexplainedDifferences, 0, JSON.stringify(evidence.differences));
    const native = digest(await importedRecordInventory(runtime));
    const repeatReview = await move.preview(input);
    assert.equal(repeatReview.status, 200, repeatReview.body?.error);
    assert.equal(repeatReview.body.report.state, 'already imported');
    const repeat = await move.apply(repeatReview.body);
    assert.equal(repeat.status, 200, repeat.body?.error);
    assert.equal(repeat.body.job.id, load.body.job.id, 'repeat addresses the original job');
    assert.equal(digest(await nativeInventory(read)), digest(inventory), 'repeat preserves the complete owner read');
    assert.equal(digest(await importedRecordInventory(runtime)), native, 'repeat preserves native identities, children and history');
    assert.equal(digest(await notificationInventory(runtime)), quiet, 'apply and repeat queue and send nothing on any channel');
    t.diagnostic(JSON.stringify(census));
  } finally { await runtime.close(); }
});

test('MOVE-001 MOVE-013 — the rer agent can move an original Statuspage subscriber CSV without contacting anyone', async () => {
  const issuer = 'https://business.example.test';
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const secret = randomUUID() + randomUUID();
  const runtime = await openStatusJourney({ signInInitially: false, extraBindings: {
    SESSION_SECRET: secret, RER_IMPORT_DOOR: 'on', RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: randomUUID(),
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ fixture: publicKey.export({ format: 'jwk' }) }),
  } });
  try {
    const agent = randomUUID(), token = randomBytes(32).toString('base64url'), now = Date.now();
    await runtime.db.batch([
      runtime.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,'operator@rer.invalid','rer operator','member','active',?)").bind(agent, now),
      runtime.db.prepare("INSERT INTO oa_tokens(id,token_hash,kind,operator_id,operator_version,return_to,created_at,expires_at) VALUES(?,?,'magic',?,1,'/app',?,?)")
        .bind(randomUUID(), await hashToken(secret, 'link', token), agent, now, now + 60_000),
    ]);
    const session = await runtime.raw('/auth/confirm', { method: 'POST', headers: { Origin: runtime.appOrigin, 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    assert.equal(session.status, 303, await session.clone().text());
    const cookie = session.headers.get('set-cookie').split(';')[0];
    function client(source) {
      return createMoveInClient(source, async (action, body) => {
        const response = await runtime.raw(`/api/operator/import/${action}`, { method: 'POST',
          headers: { Cookie: cookie, Origin: runtime.appOrigin, 'Content-Type': 'application/json', 'X-Import-Source': source }, body: JSON.stringify(body) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        return result;
      });
    }
    const files = (await captureFiles()).filter(file => ['page.json', 'page-access-groups.json', 'component-groups.json', 'components.json'].includes(file.name));
    const name = 'Nacre subscribers.csv';
    const text = await readFile(new URL(`../fixtures/statuspage/downloads/${name}`, import.meta.url), 'utf8');
    const input = { source: 'statuspage', files: [...files, { name, text }] };
    const move = client('statuspage');
    await assert.rejects(move.plan(input), /import_authority_required/, 'a reserved email alone carries no authority');
    await runtime.db.prepare("INSERT INTO oa_auth_audit(id,actor_id,action,value,created_at) VALUES(?,'rer signin --as operator','operator:rer-added',?,?)").bind(randomUUID(), agent, now).run();
    await assert.rejects(client('sorry').plan({ ...input, source: 'sorry' }), /import_authority_required/);
    const quiet = digest(await notificationInventory(runtime));
    const review = await move.plan(input);
    assert.deepEqual(review.report.subscriberChannels.map(row => [row.channel, row.carried, row.inactive ?? 0]),
      [['Email', 1, 5], ['SMS / phone', 1, 0], ['Webhook', 1, 0]]);
    const applied = await move.apply(review.planId, review.fingerprint);
    assert.equal(applied.state, 'completed');
    const subscribers = (await runtime.db.prepare(`SELECT destination,state,deactivation_reason,
      (SELECT count(*) FROM subscriber_components c WHERE c.subscriber_id=s.id) AS choices
      FROM subscribers s`).all()).results;
    assert.ok(subscribers.some(row => row.destination === '+12025550105' && row.state === 'active' && row.choices === 2));
    assert.ok(subscribers.some(row => row.destination === 'pending@nacre.example.test' && row.state === 'pending' && row.choices === 1));
    assert.ok(subscribers.some(row => row.destination === 'unsubscribed@nacre.example.test' && row.state === 'deactivated' && row.deactivation_reason === 'Unsubscribed at Statuspage'));
    assert.equal((await runtime.db.prepare("SELECT operator_id FROM audit_entries WHERE action='import-approved'").first()).operator_id, agent);
    assert.equal((await move.plan(input)).jobId, applied.id);
    assert.equal((await move.undo(review.planId)).state, 'undone');
    assert.equal((await runtime.db.prepare('SELECT count(*) AS n FROM subscribers').first()).n, 0);
    assert.equal(digest(await notificationInventory(runtime)), quiet);
  } finally { await runtime.close(); }
});

test('MOVE-003 — catch-up and undo honor cleared group descriptions and component settings', async () => {
  const runtime = await openStatusJourney();
  try {
    const send = (path, body, headers) => runtime.api(path, body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) });
    const move = moveInDoor(send);
    const file = (name, value) => ({ name, text: JSON.stringify(value) });
    const page = { id: 'p1', name: 'Regional status', viewers_must_be_team_members: false, ip_restrictions: null };
    const shared = { page_id: page.id, name: 'Regional dispatch', position: 1, created_at: '2026-01-01T00:00:00Z' };
    async function apply(description, degradedOnly, startDate) {
      const review = await move.preview({ source: 'statuspage', files: [
        file('page.json', page), file('page-access-groups.json', []),
        file('component-groups.json', [{ ...shared, id: 'g1', description, components: ['c1'] }]),
        file('components.json', [{ ...shared, id: 'c1', group_id: 'g1', status: 'operational', only_show_if_degraded: degradedOnly, start_date: startDate }]),
      ] });
      assert.equal(review.status, 200, review.body.error);
      const result = await move.apply(review.body);
      assert.equal(result.status, 200, result.body.error);
      assert.equal(result.body.job.state, 'completed');
      return result.body;
    }
    async function settings() {
      const { groups, components } = await runtime.json('/api/app/components');
      const group = groups.find(row => row.name === shared.name);
      const component = components.find(row => row.groupId === group.id);
      return [group.description ?? null, component.onlyShowIfDegraded, component.uptimeStartDate];
    }
    const original = ['Available to all regions', false, null];
    const corrected = [null, true, '2026-01-02'];
    await apply(...original);
    assert.deepEqual(await settings(), original);
    const catchup = await apply(...corrected);
    assert.deepEqual(await settings(), corrected);
    const receipt = await runtime.json('/api/app/statuspage-import/jobs/' + catchup.job.id + '/verification');
    assert.equal(receipt.sourceCounts.page, 1);
    assert.equal(receipt.nativeCounts.page, 1, 'the unchanged source page is still present after catch-up');
    const undone = await move.undo(catchup.door);
    assert.equal(undone.status, 200, undone.body.error);
    assert.equal(undone.body.job.state, 'undone');
    assert.deepEqual(await settings(), original);
  } finally { await runtime.close(); }
});

test('MOVE-003 — later Statuspage uptime responses correct the same period and keep previously imported periods', async t => {
  const runtime = await openStatusJourney();
  t.after(() => runtime.close());
  const move = moveInDoor((path, body, headers) => runtime.api(path, {
    method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
  }));
  const files = await captureFiles();
  const source = sourceInventory(files);
  const component = { ...source.components[0], group_id: null };
  const [october, november] = source.uptime.filter(range => range.id === component.id).sort((a,b) => a.range_start.localeCompare(b.range_start));
  const corrected = { ...november, major_outage: 864, uptime_percentage: 99.9667 };
  const december = { ...november, range_start: '2026-12-01', range_end: '2026-12-01' };
  const presentation = files.filter(file => ['page.json', 'page-access-groups.json'].includes(file.name));
  const load = async (periods, description) => {
    const files = [...presentation,
      { name: 'components.json', text: JSON.stringify([{ ...component, description }]) },
      ...(periods.length ? [{ name: 'uptime.json', text: JSON.stringify(periods) }] : []),
    ];
    const review = await move.preview({ source: 'statuspage', files });
    assert.equal(review.status, 200, review.body.error);
    const applied = await move.apply(review.body);
    assert.equal(applied.status, 200, applied.body.error);
    assert.equal(applied.body.job.state, 'completed');
    assert.deepEqual(applied.body.report.childCounts.uptimeRanges, { read: periods.length, carried: periods.length });
    return applied.body.door;
  };
  await load([october, november], component.description);
  const [native] = (await runtime.json('/api/app/components')).components;
  const periods = async () => (await runtime.json('/api/app/components/' + native.id + '/history')).statuspageUptime;
  assert.deepEqual(await periods(), [october, november]);
  const second = await load([corrected, december], component.description);
  assert.deepEqual(await periods(), [october, corrected, december], 'only the measured period named in the correction is replaced');
  const third = await load([], 'Revised component description');
  assert.deepEqual(await periods(), [october, corrected, december], 'editing the component without collecting uptime keeps its prior measurements');
  for (const job of [third, second]) assert.equal((await move.undo(job)).status, 200);
  assert.deepEqual(await periods(), [october, november], 'undo restores the former measurement and removes the added period');
});

test('MOVE-003 — an incident catch-up updates component history even when the component response is unchanged', async t => {
  const runtime = await openStatusJourney();
  t.after(() => runtime.close());
  const move = moveInDoor((path, body, headers) => runtime.api(path, {
    method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
  }));
  const source = sourceInventory(await captureFiles());
  const component = source.components[0];
  const incident = source.incidents.find(row => row.id === 'ni0000000013');
  const capture = (components, incidents) => Object.entries({
    'page.json': source.page, 'page-access-groups.json': [], 'components.json': components,
    'incidents.json': incidents,
  }).map(([name, body]) => ({ name, text: JSON.stringify(body) }));
  const load = async files => {
    const review = await move.preview({ source: 'statuspage', files });
    assert.equal(review.status, 200, review.body.error);
    const moved = await move.apply(review.body);
    assert.equal(moved.status, 200, moved.body.error);
    assert.equal(moved.body.job.state, 'completed');
  };
  const affected = new Set(incident.components.map(row => row.id));
  const components = source.components.filter(row => affected.has(row.id)).map(row => ({ ...row, group_id: null }));
  await load(capture(components, []));
  const native = (await runtime.json('/api/app/components')).components.find(row => row.name === component.name);
  const history = async () => (await runtime.json('/api/app/components/' + native.id + '/history')).history
    .filter(row => row.causeType === 'incident').map(row => [row.changedAt, row.newState]);
  assert.deepEqual(await history(), []);
  await load(capture(components, [incident]));
  const original = await history();
  assert.deepEqual(original, [['2026-11-21T13:02:00.000Z', 'Operational'], ['2026-11-21T12:25:00.000Z', 'Major outage']]);
  await load(capture(components.map(row => ({ ...row, description: row.description + ' (revised)' })), []));
  assert.deepEqual(await history(), original, 'a later capture that omitted the incident preserves its recorded transitions');
});

test('MOVE-003 — a Statuspage catch-up belongs to the original source page', async t => {
  const runtime = await openStatusJourney();
  t.after(() => runtime.close());
  const move = moveInDoor((path, body, headers) => runtime.api(path, {
    method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
  }));
  const captured = await captureFiles();
  const file = (name, value) => ({ name, text: JSON.stringify(value) });
  const page = JSON.parse(captured.find(f => f.name === 'page.json').text);
  const component = { ...JSON.parse(captured.find(f => f.name === 'components.json').text).find(c => !c.group), group_id: null };
  const publicInput = source => {
    const publicUrl = 'https://status.example.org/';
    const page = { id: source.id, name: source.name, url: publicUrl };
    return { publicUrl, components: [{ id: component.id, name: component.name }], files: [
      file('public-summary.json', { page, status: { indicator: 'none', description: 'Operational' }, components: [{ ...component, page_id: page.id }], incidents: [], scheduled_maintenances: [] }),
      file('public-incidents.json', { page, incidents: [] }),
    ] };
  };
  const savedInput = source => ({ files: [file('page.json', source), file('page-access-groups.json', []),
    file('components.json', [{ ...component, page_id: source.id }])] });
  const other = { ...page, id: 'otherpage001', name: 'Another synthetic page' };
  const firstReview = await move.preview(publicInput(page));
  assert.equal(firstReview.status, 200, firstReview.body.error);
  const applied = await move.apply(firstReview.body);
  assert.equal(applied.status, 200, applied.body.error);
  for (const input of [savedInput(other), publicInput(other)]) {
    const reviewed = await move.preview(input);
    assert.equal(reviewed.status, 400, 'a capture of another page cannot become the catch-up');
    assert.match(reviewed.body.error, /different Statuspage page/i);
  }
  const same = await move.preview(savedInput(page));
  assert.equal(same.status, 200, same.body.error);
  const full = await move.apply(same.body);
  assert.equal(full.status, 200, full.body.error);
  const managed = await move.preview(savedInput(other));
  assert.equal(managed.status, 400);
  assert.match(managed.body.error, /different Statuspage page/i);
  for (const job of [full.body.door, applied.body.door]) assert.equal((await move.undo(job)).status, 200);
  const fresh = await move.preview(savedInput(other));
  assert.equal(fresh.status, 200, fresh.body.error);
});

test('MOVE-002 MOVE-005 MOVE-009 MOVE-013 MAINT-006 — restored native records keep public Statuspage IDs, aliases and feeds without import custody, and a moved company’s open work reaches its carried subscribers', async t => {
  await openWorkFlow(t);
  const original = await openStatusJourney();
  t.after(() => original.close());
  const saved = await captureFiles();
  const rows = name => JSON.parse(saved.find(file => file.name === name).text);
  const files = saved.filter(file => ['page.json', 'page-access-groups.json', 'component-groups.json', 'components.json'].includes(file.name));
  const incident = rows('incidents.json').find(row => row.id === 'ni0000000001');
  const [window] = rows('incidents-scheduled.json');
  files.push({ name: 'incidents.json', text: JSON.stringify([incident]) },
    { name: 'incidents-scheduled.json', text: JSON.stringify([window]) });
  const move = moveInDoor((path, body, headers) => original.api(path, {
    method: body === undefined ? 'GET' : 'POST', headers, body: JSON.stringify(body),
  }));
  const review = await move.preview({ files });
  assert.equal(review.status, 200, review.body.error);
  const applied = await move.apply(review.body);
  assert.equal(applied.status, 200, applied.body.error);
  const archive = await original.json('/api/app/page-data');
  const restored = await openStatusJourney();
  t.after(() => restored.close());
  const { check } = await restored.json('/api/app/page-data/restore', 'POST', archive);
  assert.equal(check.ok, true);
  assert.equal(await restored.db.prepare('SELECT count(*) FROM ik_jobs').first('count(*)'), 0);
  await restored.visible('/', rows('page.json').name);
  const get = async path => (await restored.publicResponse(path)).json();
  const { components } = await get('/api/v2/components.json');
  assert.deepEqual(components.map(row => row.id).sort(), rows('components.json').filter(row => row.status !== 'operational' || !row.only_show_if_degraded).map(row => row.id).sort());
  for (const [path, collection, story] of [['incidents', 'incidents', incident], ['scheduled-maintenances', 'scheduled_maintenances', window]]) {
    const records = (await get('/api/v2/' + path + '.json'))[collection];
    const restoredStory = records.find(row => row.name === story.name);
    assert.equal(restoredStory.id, story.id);
    assert.deepEqual(restoredStory.incident_updates.map(row => row.id).sort(), story.incident_updates.map(row => row.id).sort());
    for (const alias of ['/incidents/' + story.id, new URL(story.shortlink).pathname]) {
      const redirect = await restored.publicResponse(alias);
      assert.equal(redirect.status, 301, alias);
      assert.match(redirect.headers.get('location'), /^\/(?:incidents|maintenance)\/(?:INC|SCH)-\d+$/);
    }
  }
  assert.equal((await restored.publicResponse('/history.atom')).status, 200);
});
