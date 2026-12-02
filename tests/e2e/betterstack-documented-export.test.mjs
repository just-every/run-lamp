import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { excludedTable } from '@runeditrun/rer/modules/portability';
import archivePolicy from '../../scripts/installer/archive-policy.mjs';
import { incidentSnapshot } from '../helpers/incident-snapshot.mjs';
import { importedRecordInventory, moveInDoor, notificationInventory, publicAliasInventory } from '../helpers/import-notifications.mjs';
import { completeRoute } from './helpers/complete-route.mjs';
import { openStatusJourney } from './helpers/status-journey.mjs';

const source = 'betterstack';
const fixture = new URL('../fixtures/betterstack/cw2/', import.meta.url);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const inventoryDigest = rows => sha256(JSON.stringify(rows));
const json64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const iso = instant => new Date(instant).toISOString();
const byTime = (left, right) => left.publishedAt.localeCompare(right.publishedAt);
const roleMap = { admin: 'admin', team_lead: 'responder', responder: 'responder' };

function readFixture() {
  const files = readdirSync(fixture).filter(name => name.endsWith('.json')).sort().map(name => ({
    name, text: readFileSync(new URL(name, fixture), 'utf8'),
  }));
  const envelopes = new Map(files.map(({ name, text }) => [name, JSON.parse(text)]));
  const list = pattern => [...envelopes].filter(([name]) => pattern.test(name)).flatMap(([, envelope]) => envelope.data);
  const page = envelopes.get('status-page.json').data;
  const sections = list(/^sections(?:-\d+)?\.json$/u);
  const resources = list(/^resources(?:-\d+)?\.json$/u);
  const reports = list(/^status-reports(?:-\d+)?\.json$/u);
  const subscribers = list(/^subscribers(?:-\d+)?\.json$/u);
  const operators = list(/^team-members(?:-\d+)?\.json$/u);
  const uniqueUpdates = new Map();
  const updateRows = [...list(/^status-updates-\d+(?:-\d+)?\.json$/u),
    ...[...envelopes.values()].flatMap(envelope => envelope.included ?? [])];
  for (const row of updateRows) {
    const previous = uniqueUpdates.get(row.id);
    if (previous) assert.deepEqual(previous, row, 'overlapping API responses describe the same update');
    uniqueUpdates.set(row.id, row);
  }
  assert.equal(updateRows.length - uniqueUpdates.size, 2, 'fixture exercises two overlapping list and detail rows');
  const updates = [...uniqueUpdates.values()];
  const updateList = report => updates.filter(row => String(row.attributes.status_report_id) === report.id);
  const incident = reports.filter(row => row.attributes.report_type !== 'maintenance');
  const maintenance = reports.filter(row => row.attributes.report_type === 'maintenance');
  const records = {
    page: [page], group: sections, component: resources, incident, maintenance, subscriber: subscribers, operator: operators,
    'incident-update': incident.flatMap(updateList), 'maintenance-update': maintenance.flatMap(updateList),
  };
  assert.deepEqual(Object.fromEntries(Object.entries(records).map(([kind, rows]) => [kind, rows.length])), {
    page: 1, group: 4, component: 16, incident: 24, maintenance: 3, subscriber: 104, operator: 14, 'incident-update': 48, 'maintenance-update': 7,
  }, 'all pages of the committed source export are present');
  return { files, records, page, updateList };
}

/** Exercise the real Business grant and chunk endpoints using a disposable
 * local signing key. A fresh grant is needed for every request and batch. */
function localBusiness() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const installationId = randomUUID();
  const issuer = 'https://business.example.test';
  const kid = 'synthetic-better-stack';
  const bindings = {
    RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: publicKey.export({ format: 'jwk' }) }),
    RER_OWNER_CLAIM_ISSUER: issuer,
    RER_OWNER_CLAIM_INSTALLATION_ID: installationId,
  };
  function client(runtime, ownerEmail) {
    async function request(action, body, approval = {}, expectedStatus = 200) {
      const iat = Math.floor(Date.now() / 1000);
      const claims = { v: 1, iss: issuer, aud: runtime.appOrigin, installationId, email: ownerEmail, jti: randomUUID(),
        iat, exp: iat + 300, action, namespace: source, maxBytes: 8 * 1024 * 1024, maxChunks: 128, maxRecords: 5000, ...approval };
      const payload = `${json64({ alg: 'ES256', typ: 'rer-import-grant+jwt', kid })}.${json64(claims)}`;
      const signature = sign('sha256', Buffer.from(payload), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
      const response = await runtime.raw(`/api/rer/import/${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${payload}.${signature}` },
        body: JSON.stringify(body),
      });
      const answer = await response.json();
      assert.equal(response.status, expectedStatus, `Business ${action}: ${answer.error ?? response.status}`);
      return answer;
    }
    return {
      request,
      async review(files, pageId, { approval, catchup, expectedStatus } = {}) {
        const bytes = Buffer.from(JSON.stringify({ source, files, pageId, publicAccessAcknowledged: true }));
        const bundleSha256 = sha256(bytes), totalChunks = Math.ceil(bytes.length / 65536);
        let uploadId;
        for (let index = 0; index < totalChunks; index++) {
          const part = bytes.subarray(index * 65536, (index + 1) * 65536);
          ({ uploadId } = await request('uploads', {
            ...(uploadId ? { uploadId } : {}), name: 'better-stack-saved-responses.json', bundleSha256,
            totalBytes: bytes.length, totalChunks, index, chunkSha256: sha256(part), base64: part.toString('base64'),
          }));
        }
        const input = { uploadId, stepped: true, ...(catchup ? { catchup } : {}) };
        for (let index = 0; index < 100; index++) {
          const response = await request('plan', input, approval, expectedStatus);
          if (response.state !== 'preparing') return response;
        }
        assert.fail('Business plan did not finish within 100 steps');
      },
      async apply(plan, approval) {
        for (let index = 0; index < 100; index++) {
          const result = await request('apply', { planId: plan.planId, reviewedFingerprint: plan.fingerprint }, approval);
          if (result.job.state === 'completed') return result;
          assert.ok(['queued', 'applying'].includes(result.job.state), `unexpected job state: ${result.job.state}`);
        }
        assert.fail('Business apply did not finish within 100 steps');
      },
    };
  }
  return { bindings, client };
}

async function ownerView(runtime) {
  const [components, incident, { maintenance }, { operators }] = await Promise.all([
    runtime.json('/api/app/components'), incidentSnapshot(path => runtime.api(path)),
    runtime.json('/api/app/maintenance'), runtime.json('/api/app/operators'),
  ]);
  const subscribers = [];
  for (let offset = 0; ; offset += 100) {
    const page = await runtime.json(`/api/app/subscribers?limit=100&offset=${offset}`);
    subscribers.push(...page.subscribers);
    if (!page.hasMore) break;
    assert.equal(page.subscribers.length, 100, 'subscriber pagination advances only on a full page');
  }
  assert.equal(new Set(subscribers.map(row => row.id)).size, subscribers.length, 'complete subscriber listing contains unique native records');
  return { ...components, incident, maintenance, operators, subscribers };
}

async function nativeInventory(runtime) {
  const result = await importedRecordInventory(runtime);
  for (const table of ['oa_operators', 'operator_roles']) {
    result[table] = (await runtime.db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()).results;
  }
  return result;
}

async function assertInventory(runtime, expected, message) {
  assert.equal(inventoryDigest(await nativeInventory(runtime)), inventoryDigest(expected), message);
}

async function assertQuiet(runtime, expected, message) {
  assert.equal(inventoryDigest(await notificationInventory(runtime)), expected, message);
}

function checkReceipt(receipt, records, ownerEmail) {
  const { counts, items } = receipt;
  assert.equal(receipt.unavailableAddressCount, records.incident.length + records.maintenance.length, 'REST-only reports have no documented former public path');
  for (const [kind, rows] of Object.entries(records)) {
    assert.equal(counts[kind].read, rows.length, kind);
    const recordsByKind = items.filter(item => item.kind === kind);
    assert.equal(recordsByKind.length, rows.length, kind);
    assert.equal(new Set(recordsByKind.map(item => item.sourceId)).size, rows.length, kind);
    for (const row of rows.filter(row => row.type !== 'invitation')) {
      const sourceId = row.type === 'status_update' ? `${row.attributes.status_report_id}:${row.id}` : row.id;
      assert.ok(recordsByKind.some(item => item.sourceId === sourceId && item.reason), `${kind} ${row.id} has a named disposition`);
    }
  }
  const find = (kind, sourceId) => items.find(item => item.kind === kind && item.sourceId === sourceId);
  assert.match(find('page', records.page[0].id).reason, /logo|branding/iu);
  assert.match(find('group', '74214').reason, /heading/iu);
  const deletedRule = records.component.find(row => row.attributes.mark_as_down_metadata_rule?.values.some(value => value.item_id === null));
  assert.match(find('component', deletedRule.id).reason, /deleted|unavailable/iu);
  assert.match(find('incident', '74210500').reason, /attachment|image/iu);
  for (const row of records['incident-update'].filter(row => String(row.attributes.status_report_id) === '74210500')) {
    assert.match(find('incident-update', `74210500:${row.id}`).reason, /carried as one/iu);
  }
  for (const row of records.subscriber.filter(row => row.attributes.confirmed_at === null)) {
    const item = find('subscriber', row.id);
    assert.equal(item.outcome, 'skipped');
    assert.match(item.reason, /confirm/iu);
  }
  for (const row of records.operator.filter(row => row.type === 'team_member')) {
    const item = find('operator', row.id), role = roleMap[row.attributes.role];
    if (row.attributes.email === ownerEmail) assert.match(item.reason, /already|existing/iu);
    else if (role === 'admin') assert.ok(['imported', 'changed'].includes(item.outcome), `operator ${row.id} carries with its reviewed role`);
    else {
      assert.equal(item.outcome, 'skipped');
      assert.match(item.reason, role === 'responder' ? /page’s team/u : /role|access/iu);
    }
  }
  assert.equal(items.filter(item => item.kind === 'operator' && item.outcome === 'skipped' && /invit/iu.test(item.reason)).length, 2);
  assert.doesNotMatch(JSON.stringify(receipt), /@example\.com|Inés Varela|Échecs intermittents/u, 'signed response containing counts and reasons omits names and email addresses');
}

async function customerSpotChecks(runtime, component, group, incident, maintenance, personalRows) {
  const browser = await chromium.launch({ executablePath: process.env.LAMP_CHROMIUM_PATH, headless: true,
    args: ['--no-sandbox', '--use-mock-keychain', '--password-store=basic'] });
  try {
    const context = await browser.newContext();
    await context.route('**/*', async route => {
      const request = route.request();
      if (new URL(request.url()).origin !== runtime.publicOrigin) return route.abort();
      const response = await runtime.raw(request.url());
      const body = Buffer.from(await response.arrayBuffer());
      return completeRoute(() => route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body }));
    });
    const page = await context.newPage();
    async function view(path, heading) {
      assert.equal((await page.goto(runtime.publicOrigin + path)).status(), 200);
      await page.getByRole('heading', { name: heading, exact: true }).first().waitFor();
      const text = await page.locator('main').innerText();
      for (const value of personalRows) assert.ok(!text.includes(value), 'personal records are absent from public documents');
    }
    await view('/', group.name);
    const groupSection = page.locator('.component-group').filter({ has: page.getByRole('heading', { name: group.name, exact: true }) });
    const componentRow = groupSection.locator('.component').filter({ has: page.getByRole('heading', { name: component.name, exact: true }) });
    assert.equal(await componentRow.locator('.component-state').innerText(), 'Slow');
    await componentRow.locator('summary').click();
    assert.equal(await componentRow.locator('.component-description p').innerText(), component.description);

    await view(`/incidents/${incident.reference}`, incident.title);
    assert.equal(await page.locator('.summary-state').innerText(), incident.lifecycle);
    assert.match(await page.locator('.incident-meta').innerText(), /API publique/u);
    for (const update of incident.updates) {
      const row = page.locator(`article[data-update-id="${update.id}"]`);
      assert.equal(await row.locator('time').getAttribute('datetime'), update.publishedAt);
      assert.ok((await row.locator('dl').textContent()).includes(update.customerImpact), 'the public timeline shows the complete original update');
    }
    assert.match(await page.locator('.updates').innerText(), /https:\/\/archive\.example\.com\/retired\/export-74210500\.pdf/u);
    assert.equal(await page.locator('a[href^="https://archive.example.com/"]').count(), 0, 'the source Markdown link stays literal and its retired attachment is never fetched');

    await view(`/maintenance/${maintenance.reference}`, maintenance.title);
    assert.equal(await page.locator('.maintenance-window').getAttribute('data-maintenance-state'), maintenance.state);
    assert.deepEqual(await page.locator('.maintenance-window time').evaluateAll(elements => elements.map(node => node.dateTime)), [maintenance.startsAt, maintenance.endsAt]);
    for (const update of maintenance.importedUpdates) {
      const row = page.locator('.maintenance-notice').filter({ hasText: update.body });
      assert.equal(await row.locator('time').getAttribute('datetime'), update.publishedAt);
    }
    assert.deepEqual(await context.cookies(), [], 'the customer read needs no account or cookies');
  } finally { await browser.close(); }
}

test('documented Better Stack export reconciles a silent Business move in and identical repeat', { timeout: 300_000 }, async t => {
  const { files, records, page, updateList } = readFixture();
  const setupOwner = records.operator.find(row => row.id === 'u84201').attributes;
  const ownerName = [setupOwner.first_name, setupOwner.last_name].join(' ');
  const business = localBusiness();
  const started = performance.now();
  const runtime = await openStatusJourney({ ownerEmail: setupOwner.email, ownerName, extraBindings: business.bindings });
  const ready = performance.now();
  try {
    await runtime.json('/api/app/import-door/settings', 'PUT', { enabled: true });
    const businessAgent = business.client(runtime, setupOwner.email);
    const ownerMove = moveInDoor((path, json, headers) => runtime.api(path, json === undefined
      ? { headers } : { method: 'POST', headers, body: JSON.stringify(json) }));
    const before = await nativeInventory(runtime), quiet = inventoryDigest(await notificationInventory(runtime));
    const incomplete = await ownerMove.preview({
      source, files: files.filter(file => file.name !== 'subscribers-3.json'), pageId: page.id, publicAccessAcknowledged: true,
    });
    assert.equal(incomplete.status, 400, 'an export missing a subscriber page is refused');
    assert.match(incomplete.body.error, /subscribers-3\.json/u);
    await assertInventory(runtime, before, 'an incomplete source cannot change Lamp');
    const changeResponse = (filename, change) => files.map(file => {
      if (file.name !== filename) return file;
      const envelope = JSON.parse(file.text);
      change(envelope);
      return { ...file, text: JSON.stringify(envelope) };
    });
    const truncated = await ownerMove.preview({
      source, pageId: page.id, publicAccessAcknowledged: true,
      files: changeResponse('subscribers-3.json', envelope => envelope.data.pop()),
    });
    assert.equal(truncated.status, 400, 'a nominally complete export with a missing subscriber row is refused');
    assert.match(truncated.body.error, /expected 104 Better Stack records/u);
    const sso = await ownerMove.preview({
      source, pageId: page.id, publicAccessAcknowledged: true,
      files: changeResponse('status-page.json', envelope => { envelope.data.attributes.require_sso = true; }),
    });
    assert.equal(sso.status, 400, 'an SSO-protected export cannot move into a public page');
    assert.match(sso.body.error, /SSO-enabled/u);
    await assertInventory(runtime, before, 'truncated and SSO-protected exports cannot change Lamp');
    const planStart = performance.now();
    const plan = await businessAgent.review(files, page.id);
    const reviewed = performance.now();
    checkReceipt(plan.report, records, setupOwner.email);
    assert.deepEqual(plan.subscriberChannels, [{ channel: 'Email', read: 104, carried: 102, notCarried: 2 }]);
    await assertInventory(runtime, before, 'preview leaves every native record unchanged');
    await assertQuiet(runtime, quiet, 'preview sends and queues nothing');

    const approval = { fingerprint: plan.fingerprint, approvalRecordId: randomUUID(), approvedAt: new Date().toISOString() };
    const applyStart = performance.now();
    const result = await businessAgent.apply(plan, approval);
    await ownerMove.waitForPublication();
    const published = performance.now();
    assert.deepEqual(result.report, plan.report, 'completed import returns the reviewed receipt');
    const reconciled = await businessAgent.request('reconcile', { planId: plan.planId });
    assert.equal(reconciled.ok, true, 'the Business door independently reconciles its native targets');
    assert.deepEqual(reconciled.report, plan.report);
    const verification = await runtime.json(`/api/app/statuspage-import/jobs/${result.job.id}/verification`);
    assert.equal(verification.unexplainedDifferences, 0);
    assert.deepEqual(verification.manifests.rows.source, verification.manifests.rows.target);

    const native = await ownerView(runtime);
    const maintained = await nativeInventory(runtime);
    assert.deepEqual(await runtime.json('/api/app/operators/invited').then(body => body.operators), [], 'pending source users never receive an invite or become operators');
    const additions = {
      group: native.groups.length, component: native.components.length, incident: native.incident.length,
      maintenance: native.maintenance.length, subscriber: native.subscribers.length, operator: native.operators.length,
      'incident-update': maintained.incident_updates.length, 'maintenance-update': maintained.import_maintenance_updates.length,
    };
    for (const [kind, count] of Object.entries(additions)) {
      const { read, skipped, rejected } = plan.report.counts[kind];
      const existingOwner = kind === 'operator' && plan.report.items.some(item => item.kind === kind && item.sourceId === 'u84201' && item.outcome === 'skipped') ? 1 : 0;
      assert.equal(count, read - skipped - rejected + existingOwner, `native ${kind} count accounts for every source row`);
    }
    assert.ok(native.subscribers.every(row => row.state === 'active'));
    for (const row of records.operator) {
      const nativeOperator = native.operators.find(operator => operator.email === row.attributes.email);
      const role = row.type === 'team_member' && row.attributes.role === 'admin' ? 'admin' : undefined;
      if (!role) assert.equal(nativeOperator, undefined, 'a pending, unmappable or unverified membership gains no access');
      else {
        assert.equal(nativeOperator.role, row.attributes.email === setupOwner.email ? 'owner' : role);
        assert.equal(nativeOperator.displayName, [row.attributes.first_name, row.attributes.last_name].filter(Boolean).join(' '));
        const account = maintained.oa_operators.find(operator => operator.id === nativeOperator.id);
        assert.equal(account.status, 'active');
        if (row.attributes.email !== setupOwner.email) assert.equal(account.created_at, Date.parse(row.attributes.created_at));
      }
    }
    await assertQuiet(runtime, quiet, 'import sends and queues nothing');

    const resourceRow = records.component.find(row => row.id === '74210100').attributes;
    const groupRow = records.group.find(row => row.id === String(resourceRow.status_page_section_id)).attributes;
    const group = native.groups.find(row => row.name === groupRow.name);
    const component = native.components.find(row => row.name === resourceRow.public_name && row.groupId === group.id);
    assert.equal(native.components.filter(row => row.name === resourceRow.public_name).length, 2, 'equal labels in different groups identify two components');
    assert.deepEqual({ name: component.name, description: component.description, state: component.publicState }, {
      name: resourceRow.public_name, description: resourceRow.explanation, state: 'Degraded performance',
    });

    const incidentSource = records.incident.find(row => row.id === '74210500');
    const incident = native.incident.find(row => row.title === incidentSource.attributes.title && row.openedAt === iso(incidentSource.attributes.starts_at));
    const incidentUpdates = updateList(incidentSource);
    assert.equal(incident.lifecycle, 'Resolved', 'Better Stack manual reports can resolve without an ends_at value');
    assert.equal(incident.resolvedAt, iso(incidentUpdates.find(row => row.attributes.affected_resources.every(affected => affected.status === 'resolved')).attributes.published_at));
    assert.deepEqual(incident.components.map(row => row.componentId), [component.id]);
    assert.deepEqual(incident.updates.map(row => ({
      customerImpact: row.customerImpact, publishedAt: row.publishedAt, lifecycle: row.lifecycle, retroactive: row.isRetroactive,
    })).sort(byTime), incidentUpdates.map(({ attributes }) => ({
      customerImpact: attributes.message, publishedAt: iso(attributes.published_at),
      lifecycle: attributes.affected_resources.every(row => row.status === 'resolved') ? 'Resolved' : 'Investigating', retroactive: true,
    })).sort(byTime));

    const maintenanceSource = records.maintenance.find(row => row.id === '74210524');
    const maintenance = native.maintenance.find(row => row.title === maintenanceSource.attributes.title);
    assert.deepEqual({ state: maintenance.state, startsAt: maintenance.startsAt, endsAt: maintenance.endsAt }, {
      state: 'Completed', startsAt: iso(maintenanceSource.attributes.starts_at), endsAt: iso(maintenanceSource.attributes.ends_at),
    });
    assert.deepEqual(maintenance.notices, []);
    assert.deepEqual(maintenance.importedUpdates.map(({ body, publishedAt }) => ({ body, publishedAt })).sort(byTime),
      updateList(maintenanceSource).map(({ attributes }) => ({ body: attributes.message, publishedAt: iso(attributes.published_at) })).sort(byTime));

    const sourceSubscriber = records.subscriber.find(row => row.id === '74210801').attributes;
    const subscriber = native.subscribers.find(row => row.destination === sourceSubscriber.email);
    assert.deepEqual([subscriber.state, subscriber.selectionMode, subscriber.channel], ['active', 'selected', 'email']);
    assert.equal(subscriber.createdAt, iso(sourceSubscriber.created_at));
    assert.deepEqual(subscriber.componentSelections.map(row => row.name).sort(),
      sourceSubscriber.status_page_resource_ids.map(id => records.component.find(row => row.id === String(id)).attributes.public_name).sort());
    const operatorSource = records.operator.find(row => row.id === 'u84202').attributes;
    await customerSpotChecks(runtime, component, group, incident, maintenance, [sourceSubscriber.email, operatorSource.email, [operatorSource.first_name, operatorSource.last_name].join(' ')]);

    const aliases = await publicAliasInventory(runtime);
    const repeatStart = performance.now();
    const againPlan = await businessAgent.review(files, page.id);
    assert.equal(againPlan.planId, plan.planId);
    assert.equal(againPlan.created, false);
    const again = await businessAgent.apply(againPlan, approval);
    assert.equal(again.job.id, result.job.id);
    assert.deepEqual(again.report, result.report);
    const repeatDone = performance.now();
    await assertInventory(runtime, maintained, 'identical repeat does not modify any imported row, operator, preference or identity');
    assert.deepEqual(await publicAliasInventory(runtime), aliases);
    await assertQuiet(runtime, quiet, 'identical repeat creates no delivery, attempt or invitation');

    const backup = await runtime.json('/api/app/page-data');
    const restored = await openStatusJourney({ ownerEmail: setupOwner.email, ownerName });
    try {
      await restored.json('/api/app/page-data/restore', 'POST', backup);
      const afterRestore = await restored.read(incident.id);
      for (const original of incident.updates) {
        const recovered = afterRestore.updates.find(update => update.id === original.id);
        assert.equal(recovered?.customerImpact, original.customerImpact, 'page-data restore preserves the full imported message');
      }
      const longUpdate = afterRestore.updates.find(update => update.customerImpact.length > 250);
      const correction = 'Export queues have recovered.';
      const edit = await restored.api(`/api/app/incidents/${incident.id}/updates/${longUpdate.id}`, {
        method: 'PATCH',
        headers: { 'If-Match': `"${longUpdate.updatedAt}"` },
        body: JSON.stringify({ customerImpact: correction }),
      });
      assert.equal(edit.status, 200);
      assert.equal((await restored.read(incident.id)).updates.find(update => update.id === longUpdate.id).customerImpact, correction);
      await restored.visible(`/incidents/${incident.reference}`, correction);
    } finally { await restored.close(); }

    const elapsed = (from, to) => Math.round(to - from);
    t.diagnostic(JSON.stringify({
      timingMs: { start: elapsed(started, ready), dryRun: elapsed(planStart, reviewed), applyAndPublish: elapsed(applyStart, published), repeat: elapsed(repeatStart, repeatDone) },
      counts: Object.fromEntries(Object.entries(records).map(([kind, rows]) => {
        const alreadyPresent = kind === 'operator' ? before.oa_operators.length : 0;
        return [kind, { in: rows.length, carried: (additions[kind] ?? 0) - alreadyPresent,
          reportedNotCarried: plan.report.counts[kind].skipped + plan.report.counts[kind].rejected,
          ...(alreadyPresent ? { alreadyPresent } : {}) }];
      })),
      checkedSourceIds: ['74210100', '74210500', '74210524', '74210801', 'u84202'],
      unexplainedDifferences: verification.unexplainedDifferences,
    }));
  } finally { await runtime.close(); }
});

test('Better Stack operator revocation, guarded undo and erasure preserve local access decisions', { timeout: 120_000 }, async () => {
  const { files, page, records } = readFixture();
  const teamFile = 'team-members.json';
  const baseFiles = ['status-page.json', 'sections.json', 'resources.json', 'status-reports.json', 'subscribers.json', teamFile];
  const bundle = ids => files.filter(file => baseFiles.includes(file.name)).map(file => {
    if (file.name === 'status-page.json') {
      // Supply explicit page-team evidence for this operator lifecycle test.
      const envelope = JSON.parse(file.text);
      envelope.data.attributes.team_id = records.operator[0].attributes.team_id;
      return { ...file, text: JSON.stringify(envelope) };
    }
    const { pagination } = JSON.parse(file.text);
    const data = file.name === teamFile ? records.operator.filter(record => ids.includes(record.id)) : [];
    return {
      name: file.name,
      text: JSON.stringify({ data, pagination: {
        first: pagination.first, last: pagination.first, prev: null, next: null,
        ...(Object.hasOwn(pagination, 'total_count') ? { total_count: data.length } : {}),
      } }),
    };
  });
  const [setupOwner, revokedSource, unusedSource] = ['u84201', 'u84202', 'u84205']
    .map(id => records.operator.find(row => row.id === id).attributes);
  const business = localBusiness();
  const runtime = await openStatusJourney({ ownerEmail: setupOwner.email, extraBindings: business.bindings });
  const ownerMove = moveInDoor((path, json, headers) => runtime.api(path, json === undefined
    ? { headers } : { method: 'POST', headers, body: JSON.stringify(json) }));
  const original = { source, pageId: page.id, publicAccessAcknowledged: true, files: bundle(['u84202', 'u84205']) };
  const operators = async () => (await runtime.json('/api/app/operators')).operators;
  try {
    await runtime.json('/api/app/import-door/settings', 'PUT', { enabled: true });
    const initial = await ownerMove.preview(original);
    assert.equal(initial.status, 200, initial.body.error);
    const applied = await ownerMove.apply(initial.body);
    assert.equal(applied.status, 200, applied.body.error);
    const active = await operators();
    const revoked = active.find(operator => operator.email === revokedSource.email);
    const untouched = active.find(operator => operator.email === unusedSource.email);
    assert.ok(revoked && untouched, 'both memberships begin active');
    const credentialWork = await runtime.db.prepare(`SELECT
      (SELECT count(*) FROM oa_tokens WHERE operator_id IN (?,?)) AS tokens,
      (SELECT count(*) FROM oa_sessions WHERE operator_id IN (?,?)) AS sessions,
      (SELECT count(*) FROM oa_credentials WHERE operator_id IN (?,?)) AS credentials`)
      .bind(revoked.id, untouched.id, revoked.id, untouched.id, revoked.id, untouched.id).first();
    assert.deepEqual(credentialWork, { tokens: 0, sessions: 0, credentials: 0 });
    const admissionAudit = await runtime.db.prepare("SELECT entity_id FROM audit_entries WHERE entity_type='operator' AND action='imported' ORDER BY entity_id").all();
    assert.deepEqual(admissionAudit.results.map(row => row.entity_id), [revoked.id, untouched.id].sort());

    const addition = await business.client(runtime, setupOwner.email).review(bundle(['u84202', 'u84205', 'u84206']), page.id, {
      approval: { catchup: 'bounded', approvalRecordId: randomUUID(), approvedAt: new Date().toISOString() },
      catchup: true, expectedStatus: 409,
    });
    assert.equal(addition.error, 'catchup_requires_proposal:review_required_target');
    assert.equal((await operators()).length, active.length, 'standing approval cannot issue new access');

    await runtime.json(`/api/app/operators/${revoked.id}/revoke-access`, 'POST', undefined, 204);
    const repeated = await ownerMove.preview(original);
    assert.equal(repeated.status, 200, repeated.body.error);
    assert.equal(repeated.body.planId, initial.body.planId);
    assert.equal((await ownerMove.apply(repeated.body)).status, 200);
    assert.ok(!(await operators()).some(operator => operator.id === revoked.id), 'the same source cannot restore revoked access');

    const undone = await ownerMove.undo(applied.body.door);
    assert.equal(undone.status, 200, undone.body.error);
    assert.equal(undone.body.job.state, 'undone');
    assert.equal(await runtime.db.prepare('SELECT id FROM operators WHERE id=?').bind(untouched.id).first(), null, 'undo removes the untouched native profile');
    assert.equal((await runtime.json('/api/app/operators/former')).operators.some(operator => operator.id === revoked.id), true, 'undo keeps the reviewed local revocation');

    await runtime.json(`/api/app/operators/${revoked.id}`, 'DELETE', undefined, 204);
    const erased = await runtime.db.prepare('SELECT status, email, display_name FROM oa_operators WHERE id=?').bind(revoked.id).first();
    assert.equal(erased.status, 'inactive');
    assert.match(erased.email, /^deleted-[0-9a-z]+@operator\.invalid$/u);
    assert.equal(erased.display_name, 'Erased operator');
    const retained = await runtime.db.prepare('SELECT count(*) AS n FROM ik_door_chunks').first();
    assert.equal(retained.n, 0, 'erasure withdraws the old bundles containing the personal data');
    const retired = await ownerMove.preview(original);
    assert.equal(retired.status, 409);
    assert.equal(retired.body.error, 'source_erased');

    // The standalone archive carries the native account tombstone only. Restore
    // that row into a fresh installation without its old import job or erasure index.
    assert.equal(excludedTable('oa_operators', archivePolicy), false);
    assert.equal(excludedTable('ik_d1_erased_targets', archivePolicy), true);
    assert.equal(excludedTable('ik_d1_erased_sources', archivePolicy), true);
    const archived = await runtime.db.prepare('SELECT email, display_name, role, status, version, created_at FROM oa_operators WHERE id=?').bind(revoked.id).first();
    const restored = await openStatusJourney({ ownerEmail: setupOwner.email });
    try {
      await restored.db.prepare('INSERT INTO oa_operators(id,email,display_name,role,status,version,created_at) VALUES(?,?,?,?,?,?,?)')
        .bind(revoked.id, archived.email, archived.display_name, archived.role, archived.status, archived.version, archived.created_at).run();
      const restoredMove = moveInDoor((path, json, headers) => restored.api(path, json === undefined
        ? { headers } : { method: 'POST', headers, body: JSON.stringify(json) }));
      const replay = await restoredMove.preview(original);
      assert.equal(replay.status, 200, replay.body.error);
      assert.equal(replay.body.report.items.find(item => item.kind === 'operator' && item.sourceId === 'u84202').outcome, 'skipped',
        'an old export cannot re-admit an erased account after restore');
      const reapplied = await restoredMove.apply(replay.body);
      assert.equal(reapplied.status, 200, reapplied.body.error);
      assert.deepEqual(await restored.db.prepare('SELECT status, email, display_name FROM oa_operators WHERE id=?').bind(revoked.id).first(), erased);
      assert.ok(!(await restored.json('/api/app/operators')).operators.some(operator => operator.email === revokedSource.email));
    } finally { await restored.close(); }
  } finally { await runtime.close(); }
});

test('Better Stack operator admission requires proof of organization and team scope', { timeout: 120_000 }, async () => {
  const { page, records } = readFixture();
  const operatorRows = records.operator.filter(row => ['u84202', 'u84205'].includes(row.id));
  const bundle = (organization, team) => {
    const teamPage = new URL('https://betterstack.com/api/v3/team-members?page=1');
    if (organization) teamPage.searchParams.set('organization_id', organization);
    if (team) teamPage.searchParams.set('team_id', team);
    return {
      source, pageId: page.id, publicAccessAcknowledged: true,
      files: [
        { name: 'status-page.json', text: JSON.stringify({ data: page }) },
        ...['sections', 'resources', 'status-reports', 'subscribers'].map(stem => ({
          name: stem + '.json', text: JSON.stringify({ data: [], pagination: { next: null, total_count: 0 } }),
        })),
        { name: 'team-members.json', text: JSON.stringify({
          data: operatorRows, pagination: { first: teamPage.href, last: teamPage.href, next: null, total_count: operatorRows.length },
        }) },
      ],
    };
  };
  const runtime = await openStatusJourney();
  const move = moveInDoor((path, json, headers) => runtime.api(path, json === undefined
    ? { headers } : { method: 'POST', headers, body: JSON.stringify(json) }));
  try {
    const before = (await runtime.json('/api/app/operators')).operators;
    const unscoped = await move.preview(bundle());
    assert.equal(unscoped.status, 200, unscoped.body.error);
    assert.deepEqual(unscoped.body.report.items.filter(item => item.kind === 'operator').map(item => [item.sourceId, item.outcome]), [
      ['u84202', 'skipped'], ['u84205', 'skipped'],
    ], 'unscoped team pages cannot authorize active accounts');
    const applied = await move.apply(unscoped.body);
    assert.equal(applied.status, 200, applied.body.error);
    assert.deepEqual((await runtime.json('/api/app/operators')).operators, before);

    const team = operatorRows[0].attributes.team_id;
    assert.equal((await move.preview(bundle('38085', team))).status, 400, 'a different organization is refused');
    assert.equal((await move.preview(bundle(page.attributes.organization_id, 't999'))).status, 400, 'a different team than the listed members is refused');
    assert.deepEqual((await runtime.json('/api/app/operators')).operators, before);

    const sameOrganization = await move.preview(bundle(page.attributes.organization_id, team));
    assert.equal(sameOrganization.status, 200, sameOrganization.body.error);
    assert.deepEqual(sameOrganization.body.report.items.filter(item => item.kind === 'operator').map(item => [item.sourceId, item.outcome]), [
      ['u84202', 'changed'], ['u84205', 'skipped'],
    ], 'organization scope proves the organization-wide role only');
    const authorized = await move.apply(sameOrganization.body);
    assert.equal(authorized.status, 200, authorized.body.error);
    const added = (await runtime.json('/api/app/operators')).operators.filter(operator => !before.some(row => row.id === operator.id));
    assert.deepEqual(added.map(operator => [operator.email, operator.role]), [[operatorRows[0].attributes.email, 'admin']]);
  } finally { await runtime.close(); }
});
