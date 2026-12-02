import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { loadPlans } from '../../modules/import-kit/src/d1/plans.ts';
import { businessDoor, upload } from './helpers/instatus-business.mjs';
import { incidentSnapshot } from '../helpers/incident-snapshot.mjs';
import { importedRecordInventory, moveInDoor, notificationInventory, publicAliasInventory } from '../helpers/import-notifications.mjs';
import { eventually, openStatusJourney, visibleText } from './helpers/status-journey.mjs';

const fixture = new URL('../fixtures/instatus/bracken-payments/', import.meta.url);
const responses = new URL('responses/', fixture);
const iso = value => new Date(value).toISOString();

async function loadExport() {
  const names = (await readdir(responses)).sort();
  const source = new Map();
  const files = await Promise.all(names.map(async name => {
    const text = await readFile(new URL(name, responses), 'utf8');
    source.set(name, JSON.parse(text));
    return { name, text };
  }));
  const list = kind => {
    const base = 'instatus-' + kind;
    const rows = [...source.get(base + '.json')];
    for (let page = 2; source.has(base + '-' + page + '.json'); page++) rows.push(...source.get(base + '-' + page + '.json'));
    return rows;
  };
  const teammateAccessName = 'instatus-teammate-access.json';
  const teammateAccess = await readFile(new URL(teammateAccessName, fixture), 'utf8');
  return {
    files: [...files, { name: teammateAccessName, text: teammateAccess }],
    access: JSON.parse(teammateAccess).teammates,
    page: list('pages')[0],
    components: list('components').filter(row => !row.isParent),
    groups: list('components').filter(row => row.isParent),
    incidents: list('incidents'),
    windows: list('maintenances').map(row => source.get('instatus-maintenance-' + row.id + '.json')),
    subscribers: list('subscribers'),
    teammates: list('teammates'),
    summary: source.get('instatus-summary.json'),
  };
}

async function finish(step, inProgress) {
  for (let attempts = 0; attempts < 100; attempts++) {
    const result = await step();
    if (!inProgress.includes(result.job?.state ?? result.state)) return result;
  }
  assert.fail('The import did not finish in 100 steps.');
}

async function ownerSubscribers(runtime) {
  const rows = [];
  let offset = 0;
  for (;;) {
    const page = await runtime.json('/api/app/subscribers?limit=100&offset=' + offset);
    rows.push(...page.subscribers);
    if (!page.hasMore) break;
    assert.equal(page.subscribers.length, 100);
    offset += 100;
  }
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length, 'subscriber pages never duplicate a row');
  return rows;
}

const updates = records => records.flatMap(record => record.updates ?? record.importedUpdates);
const translateStatus = { INVESTIGATING: 'Investigating', IDENTIFIED: 'Identified', MONITORING: 'Monitoring', RESOLVED: 'Resolved' };
const maintenanceStatus = { NOTSTARTEDYET: 'scheduled', INPROGRESS: 'in_progress', COMPLETED: 'completed' };
const incidentFields = record => ({
  title: record.title, lifecycle: record.lifecycle, openedAt: record.openedAt, resolvedAt: record.resolvedAt,
  components: record.components.map(component => component.componentName ?? component),
  updates: record.updates.map(update => [update.lifecycle, update.publishedAt, update.customerImpact]).sort((left, right) => left[1].localeCompare(right[1])),
});

test('MOVE-001 MOVE-002 MOVE-003 — documented Instatus files reconcile through the Business import door and remain silent on replay', { timeout: 180_000 }, async t => {
  const source = await loadExport();
  const bootstrap = source.teammates[0].user;
  const operator = { email: bootstrap.email, name: bootstrap.name };
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const issuer = 'https://business.example.com', kid = 'synthetic-business', installationId = randomUUID();
  const runtime = await openStatusJourney({ owner: operator, extraBindings: {
    RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: publicKey.export({ format: 'jwk' }) }),
  } });
  try {
    await runtime.json('/api/app/import-door/settings', 'PUT', { enabled: true });
    const door = businessDoor(runtime, { issuer, kid, installationId, operator, privateKey });
    const quiet = await notificationInventory(runtime);
    const initial = await importedRecordInventory(runtime);
    const initialOperators = (await runtime.json('/api/app/operators')).operators;
    assert.equal(initialOperators.length, 1);
    const file = { source: 'instatus', pageId: source.page.id, publicAccessAcknowledged: true, files: source.files };
    const started = performance.now();
    const uploadId = await upload(door, file);
    const review = await finish(() => door('plan', { uploadId, stepped: true }), ['preparing']);
    const planned = performance.now();
    assert.ok(review.planId && review.fingerprint);
    assert.deepEqual(await importedRecordInventory(runtime), initial, 'dry run writes no native data');
    assert.deepEqual((await runtime.json('/api/app/operators')).operators, initialOperators, 'dry run creates no operator');
    assert.deepEqual(await notificationInventory(runtime), quiet, 'dry run sends and queues nothing');

    const report = review.entityCounts;
    const exceptions = review.exceptions;
    const total = (kind, inputCount, carried, notCarried) => {
      const count = report[kind];
      assert.equal(count.read, inputCount, kind + ' read');
      assert.equal(count.imported + count.changed, carried, kind + ' carried');
      assert.equal(count.skipped + count.rejected + count['kept-private'], notCarried, kind + ' reported out');
      assert.equal(inputCount, carried + notCarried, kind + ' reconciles');
      assert.equal(exceptions.filter(item => item.kind === kind && ['skipped', 'rejected', 'kept-private'].includes(item.outcome)).length, notCarried);
      return [inputCount, carried, notCarried];
    };
    const why = (kind, sourceId, pattern) => {
      const item = exceptions.find(row => row.kind === kind && row.sourceId === sourceId);
      assert.ok(item, kind + ' ' + sourceId + ' is accounted for');
      assert.match(item.reason, pattern);
    };
    const archived = source.components.find(row => row.archivedAt);
    const [archivedIncident, privateIncident] = source.incidents.slice(15, 17);
    why('page', source.page.id, /page|branding/i);
    why('component', archived.id, /archived/i);
    why('incident', archivedIncident.id, /component/i);
    why('incident', privateIncident.id, /unpublished/i);
    for (const incident of [archivedIncident, privateIncident]) for (const update of incident.updates) why('incident-update', incident.id + ':' + update.id, /incident/i);
    for (const [index, pattern] of [/unconfirmed/iu, /unapproved/iu, /deleted/iu, /unsubscribed/iu, /phone|SMS/iu, /webhook/iu, /already has a subscription/iu].entries()) {
      why('subscriber', source.subscribers[205 + index].id, pattern);
    }
    for (const [index, pattern] of [/custom/iu, /pending/iu, /review/iu].entries()) {
      why('teammate', source.teammates[9 + index].id, pattern);
    }
    const richIncident = source.incidents[8];
    why('incident-update', richIncident.id + ':' + richIncident.updates[0].id, /rich|HTML|attachment|link/i);
    assert.deepEqual(review.subscriberChannels, [
      { channel: 'Email', read: 210, carried: 205, notCarried: 5 },
      { channel: 'SMS / phone', read: 1, carried: 0, notCarried: 1 },
      { channel: 'Webhook', read: 1, carried: 0, notCarried: 1 },
    ]);
    assert.ok(exceptions.every(item => item.reason && !item.reason.includes('@')), 'the agent receipt names ids and reasons without addresses');

    const applyBody = { planId: review.planId, reviewedFingerprint: review.fingerprint };
    const approval = { fingerprint: review.fingerprint, approvalRecordId: randomUUID(), approvedAt: new Date().toISOString() };
    const apply = () => door('apply', applyBody, approval);
    const applied = await finish(apply, ['queued', 'applying']);
    assert.equal(applied.job.state, 'completed');
    const appliedAt = performance.now();
    const reconciled = await door('reconcile', { planId: review.planId });
    assert.equal(reconciled.ok, true);
    const ownerReceipt = await runtime.json('/api/app/statuspage-import/jobs/' + applied.job.id + '/verification');
    assert.equal(ownerReceipt.unexplainedDifferences, 0);
    assert.deepEqual(ownerReceipt.manifests.rows.target, ownerReceipt.manifests.rows.source);

    const owner = {
      ...await runtime.json('/api/app/components'),
      incidents: await incidentSnapshot(async path => ({ status: 200, body: await runtime.json(path) })),
      windows: (await runtime.json('/api/app/maintenance')).maintenance,
      subscribers: await ownerSubscribers(runtime),
      teammates: (await runtime.json('/api/app/operators')).operators,
    };
    const census = {
      page: total('page', 1, 0, 1),
      group: total('group', source.groups.length, owner.groups.length, 0),
      component: total('component', source.components.length, owner.components.length, 1),
      incident: total('incident', source.incidents.length, owner.incidents.length, 2),
      incidentUpdates: total('incident-update', updates(source.incidents).length, updates(owner.incidents).length, 6),
      maintenance: total('maintenance', source.windows.length, owner.windows.length, 0),
      maintenanceUpdates: total('maintenance-update', updates(source.windows).length, updates(owner.windows).length, 0),
      subscriber: total('subscriber', source.subscribers.length, owner.subscribers.length, 7),
      teammate: total('teammate', source.teammates.length, owner.teammates.length, 3),
    };
    assert.deepEqual((await runtime.json('/api/app/operators/invited')).operators, [], 'no imported operator is waiting on an invitation');
    assert.ok(owner.subscribers.every(row => row.channel === 'email' && row.state === 'active'));
    assert.ok(owner.teammates.some(row => row.id === initialOperators[0].id && row.role === 'owner'), 'the reviewed owner matches the original Lamp identity');

    const publicCollection = kind => async () => JSON.parse(await runtime.publicText('/api/public/v1/' + kind)).data;
    const [publicComponents, publicIncidents, publicWindows] = await Promise.all([
      eventually(publicCollection('components'), rows => rows.length === owner.components.length, 'imported public components'),
      eventually(publicCollection('incidents'), rows => rows.length === owner.incidents.length, 'imported public incidents'),
      eventually(publicCollection('maintenance'), rows => rows.length === owner.windows.length, 'imported public maintenance'),
    ]);
    const group = source.groups[1], component = source.components[7], incident = source.incidents[0];
    const maintenance = source.windows[0], subscriber = source.subscribers[0], teammate = source.teammates[1];
    const nativeGroup = owner.groups.find(row => row.name === group.name);
    assert.ok(nativeGroup);
    const nativeComponent = owner.components.find(row => row.name === component.name);
    const publicComponent = publicComponents.find(row => row.id === nativeComponent.id);
    const componentFields = { name: component.name, description: component.description, state: 'Degraded performance' };
    assert.deepEqual({ name: nativeComponent.name, description: nativeComponent.description, state: nativeComponent.publicState }, componentFields);
    assert.equal(nativeComponent.groupId, nativeGroup.id);
    assert.deepEqual({ name: publicComponent.name, description: publicComponent.description, state: publicComponent.state }, componentFields);
    assert.ok(visibleText(await runtime.publicText('/')).includes(group.name), 'the component group is public');

    const nativeIncident = owner.incidents.find(row => row.title === incident.name && row.openedAt === iso(incident.started));
    const publicIncident = publicIncidents.find(row => row.id === nativeIncident.id);
    const expectedIncident = {
      title: incident.name, lifecycle: 'Resolved', openedAt: iso(incident.started), resolvedAt: iso(incident.resolved),
      components: incident.components.map(row => row.name),
      updates: incident.updates.map(update => [translateStatus[update.status], iso(update.started), update.message]),
    };
    assert.equal(owner.incidents.filter(row => row.title === incident.name).length, 2, 'two different incidents with the same title remain separate');
    for (const record of [nativeIncident, publicIncident]) assert.deepEqual(incidentFields(record), expectedIncident);
    const incidentHtml = visibleText(await runtime.publicText('/incidents/' + nativeIncident.reference));
    assert.ok(incidentHtml.includes(incident.name) && incidentHtml.includes('Long message end: the manual reconciliation remains available.'));
    const oldLink = new URL(source.summary.recentlyResolvedIncidents[0].url).pathname;
    const alias = await runtime.publicResponse(oldLink);
    assert.equal(alias.status, 301);
    assert.equal(alias.headers.get('location'), '/incidents/' + nativeIncident.reference);
    const richPublic = publicIncidents.find(row => row.title === richIncident.name);
    const richHtml = await runtime.publicText('/incidents/' + richPublic.reference);
    assert.ok(visibleText(richHtml).includes(richIncident.updates[0].message));
    assert.doesNotMatch(richHtml, /dispute-evidence\.png|bracken\.example\.com\/recovery/u, 'the omitted source media and link never reach customer markup');

    const nativeWindow = owner.windows.find(row => row.title === maintenance.name);
    const publicWindow = publicWindows.find(row => row.id === nativeWindow.id);
    const end = iso(Date.parse(maintenance.start) + maintenance.duration * 60_000);
    assert.deepEqual([nativeWindow.autoStart, nativeWindow.autoComplete], [maintenance.autoStart, maintenance.autoEnd]);
    for (const record of [nativeWindow, publicWindow]) {
      assert.deepEqual([record.title, record.state, record.startsAt, record.endsAt, record.completedAt, record.notices.length],
        [maintenance.name, 'Completed', iso(maintenance.start), end, end, 0]);
      assert.deepEqual(record.components.map(row => row.componentName ?? row).sort(), maintenance.components.map(row => row.name).sort());
      const history = record.importedUpdates.map(row => [row.body, row.publishedAt, JSON.parse(row.sourceStates).status]);
      assert.deepEqual(history.sort((left, right) => left[1].localeCompare(right[1])),
        maintenance.updates.map(update => [update.message, iso(update.started), maintenanceStatus[update.status]]));
    }
    const maintenanceHtml = visibleText(await runtime.publicText('/maintenance/' + nativeWindow.reference));
    assert.ok(maintenanceHtml.includes(maintenance.name) && maintenanceHtml.includes(maintenance.updates[0].message));

    const subscriptions = new Map(owner.subscribers.map(row => [row.destination, row]));
    const componentNames = new Map(source.components.map(row => [row.id, row.name]));
    for (const expected of source.subscribers.slice(0, 205)) {
      const carried = subscriptions.get(expected.email);
      assert.ok(carried, expected.id);
      assert.equal(carried.selectionMode, expected.all ? 'all' : 'selected', expected.id);
      assert.deepEqual(carried.componentSelections.map(row => row.name).sort(), expected.components.map(id => componentNames.get(id)).sort(), expected.id);
    }
    const operators = new Map(owner.teammates.map(row => [row.email, row]));
    const access = new Map(source.access.map(row => [row.id, row]));
    for (const expected of source.teammates.slice(1, 9)) {
      const carried = operators.get(expected.user.email);
      assert.ok(carried, expected.id);
      assert.deepEqual([carried.displayName, carried.role, Boolean(carried.isSetupOperator)], [expected.user.name, access.get(expected.id).lampRole, false], expected.id);
    }
    assert.ok(!incidentHtml.includes(subscriber.email) && !incidentHtml.includes(teammate.user.email), 'imported private identities stay private');
    assert.deepEqual(await notificationInventory(runtime), quiet, 'the reviewed import sends and queues nothing');

    const beforeRepeat = await importedRecordInventory(runtime), aliases = await publicAliasInventory(runtime);
    const repeatedUpload = await upload(door, file);
    const repeated = await finish(() => door('plan', { uploadId: repeatedUpload, stepped: true }), ['preparing']);
    assert.equal(repeated.created, false);
    assert.deepEqual([repeated.planId, repeated.fingerprint], [review.planId, review.fingerprint]);
    assert.deepEqual(repeated.entityCounts, review.entityCounts);
    assert.deepEqual(repeated.exceptions, review.exceptions);
    const replayed = await finish(apply, ['queued', 'applying']);
    assert.equal(replayed.job.id, applied.job.id);
    await runtime.tick(Date.now());
    assert.deepEqual(await importedRecordInventory(runtime), beforeRepeat, 'replay preserves every imported native record and child');
    assert.deepEqual(await publicAliasInventory(runtime), aliases, 'replay preserves every public alias and redirect');
    assert.deepEqual((await runtime.json('/api/app/operators')).operators, owner.teammates, 'replay preserves every active member and role');
    assert.deepEqual(await notificationInventory(runtime), quiet, 'replay sends and queues nothing, including after the scheduled tick');

    const revisedFiles = source.files.map(file => file.name === 'instatus-teammate-access.json' ? {
      ...file, text: JSON.stringify({ pageId: source.page.id, teammates: [...source.access,
        { id: source.teammates.at(-1).id, status: 'active', permission: 'EDITOR', lampRole: 'communicator' }] }),
    } : file);
    const changedUpload = await upload(door, { ...file, files: revisedFiles });
    const bounded = await door('plan', { uploadId: changedUpload, catchup: true }, {
      catchup: 'bounded', approvalRecordId: randomUUID(), approvedAt: new Date().toISOString(),
    }, 409);
    assert.equal(bounded.error, 'teammate_access_requires_review');
    assert.deepEqual((await runtime.json('/api/app/operators')).operators, owner.teammates, 'standing catch-up cannot grant access to another person');

    t.diagnostic(JSON.stringify({
      durationMs: { uploadAndPlan: Math.round(planned - started), apply: Math.round(appliedAt - planned), total: Math.round(performance.now() - started) },
      census, checkedSourceIds: [group.id, component.id, incident.id, maintenance.id, subscriber.id, teammate.id],
    }));
  } finally { await runtime.close(); }
});

test('Instatus teammate access requires review, keeps used accounts on undo and erases source custody', { timeout: 75_000 }, async () => {
  const source = await loadExport();
  const owner = source.teammates[0].user;
  const people = source.teammates.slice(1, 4);
  const [usedPerson, anotherUnusedPerson, unusedPerson] = people;
  const runtime = await openStatusJourney({ owner: { email: owner.email, name: owner.name } });
  try {
    const send = (path, body, headers) => runtime.api(path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : {});
    const moveIn = moveInDoor(send);
    const listOperators = async () => (await runtime.json('/api/app/operators')).operators;
    const invite = await runtime.post('/api/app/operators/invite', {
      email: 'import-admin@bracken.example.com', displayName: 'Import rehearsal admin', role: 'admin',
    });
    assert.equal(invite.status, 202);
    await runtime.signIn('import-admin@bracken.example.com');
    await runtime.signIn(owner.email);
    const existing = await listOperators();
    const quiet = await notificationInventory(runtime);
    const file = (name, value) => ({ name, text: JSON.stringify(value) });
    const responses = ['maintenances', 'subscribers', 'audience-groups'].map(kind => file('instatus-' + kind + '.json', []));
    const component = { ...source.components[0], groupId: null, group: null };
    const histories = source.incidents.slice(0, 2).map((row, index) => ({
      ...row, components: [{ id: component.id, status: 'PARTIALOUTAGE' }],
      user: { ...people[index].user, name: usedPerson.user.name,
        email: index === 0 ? usedPerson.user.email.toUpperCase() : 'IMPORT-ADMIN@BRACKEN.EXAMPLE.COM' },
    }));
    responses.push(file('instatus-pages.json', [source.page]), file('instatus-teammates.json', people),
      file('instatus-components.json', [component]), file('instatus-incidents.json', histories));

    const input = { source: 'instatus', pageId: source.page.id, publicAccessAcknowledged: true, files: responses };
    const unreviewed = await moveIn.preview(input);
    assert.equal(unreviewed.status, 200);
    assert.equal(unreviewed.body.report.counts.teammate.skipped, people.length);
    assert.match(unreviewed.body.report.items.find(item => item.kind === 'teammate').reason, /omits role and active state/u);
    assert.deepEqual(await listOperators(), existing);

    const review = file('instatus-teammate-access.json', {
      pageId: source.page.id, teammates: people.map(person => ({ id: person.id, status: 'active', permission: 'EDITOR', lampRole: 'communicator' })),
    });
    const reviewedInput = { ...input, files: [...responses, review] };
    await runtime.signIn('import-admin@bracken.example.com');
    const deniedPlan = await moveIn.preview(reviewedInput);
    assert.equal(deniedPlan.status, 400);
    assert.match(deniedPlan.body.error, /only an active Lamp Owner/i);
    await runtime.signIn(owner.email);
    const reviewed = await moveIn.preview(reviewedInput);
    assert.equal(reviewed.status, 200);
    await runtime.signIn('import-admin@bracken.example.com');
    assert.equal((await moveIn.apply(reviewed.body)).status, 403);
    await runtime.signIn(owner.email);

    const applied = await moveIn.apply(reviewed.body);
    assert.equal(applied.status, 200);
    assert.deepEqual(await notificationInventory(runtime), quiet, 'importing active teammates sends and queues nothing');
    const operatorByEmail = async email => (await listOperators()).find(operator => operator.email === email);
    const unusedOperator = await operatorByEmail(anotherUnusedPerson.user.email);
    assert.equal(unusedOperator.role, 'communicator');
    // Existing login requests use the local test sink, independently from import.
    await runtime.signIn(usedPerson.user.email);
    const signedIn = (await runtime.json('/api/app/session')).operator;
    assert.equal(signedIn.email, usedPerson.user.email);
    assert.equal(signedIn.role, 'communicator');
    await runtime.signIn(owner.email);

    const undone = await moveIn.undo(applied.body.door);
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.equal(undone.body.job.state, 'undone');
    assert.equal((await operatorByEmail(usedPerson.user.email)).id, signedIn.id);
    assert.equal(await operatorByEmail(unusedPerson.user.email), undefined);
    assert.equal(await operatorByEmail(anotherUnusedPerson.user.email), undefined);

    const erased = await runtime.request('/api/app/operators/' + signedIn.id, { method: 'DELETE' });
    assert.equal(erased.status, 204, await erased.clone().text());
    assert.equal(await operatorByEmail(usedPerson.user.email), undefined);
    const stored = await runtime.db.prepare('SELECT email, display_name, status FROM oa_operators WHERE id=?').bind(signedIn.id).first();
    assert.deepEqual(stored, { email: 'deleted-' + signedIn.id.toLowerCase() + '@operator.invalid', display_name: 'Erased operator', status: 'inactive' });
    assert.equal((await runtime.db.prepare('SELECT count(*) AS copies FROM ik_door_plan_chunks WHERE plan_id=?').bind(reviewed.body.planId).first()).copies, 0);
    async function retainedHistories() {
      const job = await runtime.db.prepare('SELECT id,plan_json FROM ik_jobs WHERE id=?').bind(applied.body.job.id).first();
      const { entries } = (await loadPlans([job], runtime.db)).get(job.id);
      return histories.map(row => entries.find(entry => entry.source.kind === 'incident' && entry.source.sourceId === row.id).source.payload.raw);
    }
    const retained = await retainedHistories();
    assert.equal(retained[0].user, undefined, 'erasure removes the creator identity from retained incident history');
    assert.deepEqual(retained[0].updates, histories[0].updates, 'the original incident wording and timeline stay intact');
    assert.deepEqual(retained[1].user, histories[1].user, 'another creator with the same display name keeps their identity');
    const admin = existing.find(row => row.email === 'import-admin@bracken.example.com');
    const secondErasure = await runtime.request('/api/app/operators/' + admin.id, { method: 'DELETE' });
    assert.equal(secondErasure.status, 204, await secondErasure.clone().text());
    assert.equal((await retainedHistories())[1].user, undefined, 'a native operator can erase their creator identity after the original upload was withdrawn');
    const repeat = await moveIn.preview({ ...reviewedInput, files: reviewedInput.files.map(response => response.name === 'instatus-teammates.json'
      ? file(response.name, people.map(person => person === usedPerson ? { ...person, user: { ...person.user, name: 'Still erased' } } : person))
      : response) });
    assert.equal(repeat.status, 409, 'an updated export cannot re-create the erased membership');
    assert.equal(repeat.body.error, 'source_erased');
    assert.equal(await operatorByEmail(usedPerson.user.email), undefined);
    const skippedRepeat = await moveIn.preview({ ...input, files: [
      ...responses, file('instatus-teammate-access.json', {
        pageId: source.page.id, teammates: [{ id: usedPerson.id, status: 'inactive', permission: 'EDITOR' }],
      }),
    ] });
    assert.equal(skippedRepeat.status, 409, 'withholding access still refuses to retain an erased teammate');
    assert.equal(skippedRepeat.body.error, 'source_erased');
    const historyOnly = await moveIn.preview({ ...input, files: responses.filter(response => response.name !== 'instatus-teammates.json') });
    assert.equal(historyOnly.status, 409, 'a saved history cannot restore a creator identity that Lamp erased');
    assert.equal(historyOnly.body.error, 'source_erased');
    assert.equal((await runtime.db.prepare('SELECT count(*) AS copies FROM ik_door_chunks').first()).copies, 0,
      'refused uploads retain no original bytes');
    const cleaned = responses.filter(response => response.name !== 'instatus-teammates.json').map(response =>
      response.name === 'instatus-incidents.json' ? file(response.name, histories.map(({ user, ...incident }) => incident)) : response);
    const safeHistory = await moveIn.preview({ ...input, files: cleaned });
    assert.equal(safeHistory.status, 200);
    const safeCounts = safeHistory.body.report.counts.incident;
    assert.equal(safeCounts.imported + safeCounts.changed, histories.length);
  } finally {
    await runtime.close();
  }
});

test('Instatus public Atom history keeps the original update continuation', async () => {
  const { load } = await import('../operator-readiness/runtime.mjs');
  const { readPublicFeeds } = await load('src/core/features/statuspage-import/public-feeds.ts');
  const { mapSource } = await load('src/core/features/statuspage-import/rows.ts');
  const folder = new URL('../fixtures/status-feeds/instatus-zed/', import.meta.url);
  const files = await Promise.all((await readdir(folder)).map(async name => ({ name, text: await readFile(new URL(name, folder), 'utf8') })));
  const { data } = readPublicFeeds('instatus', files, { publicUrl: 'https://status.zed.dev' });
  const snapshot = { maxGroupOrder: 0, maxComponentOrder: 0, lastReference: { INC: 0, SCH: 0 },
    allocated: new Set(), references: new Map(), orders: new Map(), pageOrders: new Map(), destinations: new Map(), subscriberCounts: {} };
  const mapped = mapSource(data, snapshot, 'owner', new Date().toISOString(), 'instatus');
  const source = data.incidents.find(incident => incident.id === 'cmns5lqw005uv1u1zn8sg1ujm');
  const update = source.incident_updates.find(row => row.status === 'identified');
  const native = mapped.find(row => row.sourceId === source.id).value.tables.incident_updates.find(row => row.lifecycle === 'Identified');
  assert.ok(update.body.length > 250);
  assert.equal(native.customer_impact.slice(0, 249) + native.details, update.body);
});

test('A native backup of an older Instatus import keeps the original wording and respects later edits', async t => {
  const archive = await import('../../scripts/installer/archive-policy.mjs');
  const { load } = await import('../operator-readiness/runtime.mjs');
  const { createIncidentRepository } = await load('src/core/features/incidents/repository.ts');
  const source = await loadExport();
  const incident = source.incidents[0];
  const files = source.files.filter(file => /instatus-(pages|components)\.json$/.test(file.name));
  for (const [kind, rows] of Object.entries({ incidents: [incident], maintenances: [], subscribers: [], 'audience-groups': [] })) {
    files.push({ name: 'instatus-' + kind + '.json', text: JSON.stringify(rows) });
  }
  const runtime = await openStatusJourney();
  t.after(() => runtime.close());
  const move = moveInDoor((path, body, headers) => runtime.api(path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : {}));
  const review = await move.preview({ source: 'instatus', files, pageId: source.page.id, publicAccessAcknowledged: true });
  assert.equal(review.status, 200);
  const applied = await move.apply(review.body);
  assert.equal(applied.status, 200);
  // The previous release stored the full text in its private import journal.
  await runtime.db.prepare('UPDATE incident_updates SET imported_message=NULL').run();
  const row = await runtime.db.prepare('SELECT * FROM incident_updates ORDER BY published_at LIMIT 1').first();
  const buildPolicy = async () => archive.createPolicy ? archive.createPolicy({ db: runtime.db }) : archive.default;
  const policy = await buildPolicy();
  assert.equal(policy.exportRow('incident_updates', row).imported_message, incident.updates[0].message,
    'the portable row receives the text that its old journal currently publishes');
  const repository = createIncidentRepository(runtime.db);
  const edit = await repository.rewordUpdate(row.incident_id, row.id, row.updated_at, { customerImpact: 'Revised customer impact' }, row.author_operator_id);
  assert.equal(edit.status, 'saved');
  const revised = await runtime.db.prepare('SELECT * FROM incident_updates WHERE id=?').bind(row.id).first();
  assert.equal((await buildPolicy()).exportRow('incident_updates', revised).imported_message, null);
  // Pre-extension fixtures have the same native representation as an older
  // installation. A new reader must still read their journal-backed updates.
  await runtime.db.prepare('ALTER TABLE incident_updates DROP COLUMN imported_message').run();
  const updates = await repository.listUpdates(row.incident_id);
  assert.equal(updates.find(update => update.id === row.id).customerImpact, 'Revised customer impact');
  assert.ok(updates.some(update => update.customerImpact === incident.updates[1].message));
});
