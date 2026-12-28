import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { generateSorryFixture } from '../../scripts/generate-sorry-fixture.mjs';
import { sorryTemplateFixture } from './helpers/sorry-template-fixture.mjs';
import { sorryTemplateImportFlow } from './helpers/sorry-template-import-flow.mjs';
import { openStatusJourney } from './helpers/status-journey.mjs';
import { importedRecordInventory, notificationInventory, publicAliasInventory, moveInDoor } from '../helpers/import-notifications.mjs';

const root = resolve('tests/fixtures/sorry/generated');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const load = async mode => Promise.all((await readdir(join(root, mode))).sort().map(async name => ({ name, text: await readFile(join(root, mode, name), 'utf8') })));

async function compareSavedComponents(directory) {
  const published = join(directory, 'public'), management = join(directory, 'authenticated');
  const compare = status => {
    const result = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/sorry-compare.mjs', published, management], { encoding: 'utf8', timeout: 15_000 });
    assert.equal(result.status, status, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-lamp|example\.invalid|900719925474099|[a-f0-9]{64}|lamp-sorry-generated/i);
    return JSON.parse(result.stdout);
  };
  const statusFile = join(published, 'sorry-status.json');
  const status = JSON.parse(await readFile(statusFile, 'utf8'));
  assert.equal(compare(2).code, 'explicit_page_id_required');
  status.page.id = 'synthetic-lamp-other';
  await writeFile(statusFile, JSON.stringify(status));
  assert.equal(compare(1).code, 'page_mismatch');
  status.page.id = JSON.parse(await readFile(join(management, 'sorry-page.json'), 'utf8')).response.id;
  await writeFile(statusFile, JSON.stringify(status));

  // A subscriber path cannot even be read as a file. Only the component
  // chain matters. The public navigation and uptime display have no management counterpart.
  const subscriber = join(management, 'sorry-subscribers.json');
  await rm(subscriber);
  await mkdir(subscriber);
  const pages = await Promise.all(['', '-2', '-3'].map(async suffix =>
    JSON.parse(await readFile(join(published, 'sorry-components' + suffix + '.json'), 'utf8'))));
  const rows = pages.flatMap(page => page.components);
  assert.equal(compare(0).unchanged, rows.length);
  const first = join(published, 'sorry-components.json');
  const original = structuredClone(pages[0]);
  rows[0].links.children.count++;
  rows[1].links.settings = { enabled: true };
  rows[4].metrics_summary.percentage_uptime.private_setting = false;
  rows[5].future = { links: null };
  rows[6].state = rows[6].state === 'operational' ? 'degraded' : 'operational';
  await writeFile(first, JSON.stringify(pages[0]));
  assert.equal(compare(1).changed, 5);
  await writeFile(first, JSON.stringify(original));
  rows.splice(0, original.components.length, ...original.components);
  const last = join(published, 'sorry-components-3.json');
  rows.at(-1).id = JSON.rawJSON('9007199254740992');
  await writeFile(last, JSON.stringify(pages.at(-1)));
  const save = () => writeFile(join(management, 'sorry-components.json'), JSON.stringify({
    count: rows.length, response: rows.map(row => Object.fromEntries(Object.entries(row).reverse())).reverse(),
  }));
  await save();
  assert.equal(compare(0).unchanged, rows.length);
  rows[0].description = 'synthetic-lamp changed parent';
  rows.at(-1).id = JSON.rawJSON('9007199254740993');
  await save();
  const { changed, publicOnly, managementOnly } = compare(1);
  assert.deepEqual([changed, publicOnly, managementOnly], [1, 1, 1]);
  await rm(last);
  assert.equal(compare(2).code, 'invalid_public_capture');
}

/** A copy read by somebody else is listed, checked and freed of phone and chat values without a token. */
async function checkSavedBySomebodyElse() {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-sorry-saved-'));
  try {
    const { pageId, files } = sorryTemplateFixture();
    const people = [{ id: 1, email: 'both@example.invalid', notify_by_email: true, notify_by_slack_webhook_url: true, slack_webhook_url: 'https:\\/\\/chat.example.invalid\\/"1', components: [] },
      { id: 2, email: null, notify_by_email: false, notify_by_phone_number: true, phone_number: '+12025550101', components: [] }];
    const answers = new Map(files.map(({ name, text }) => [name, text]));
    answers.set('sorry-subscribers.json', JSON.stringify({ response: people.slice(0, 1), count: 1, pagination: { current: 1, previous: null, next: 2, per_page: 1, pages: 2, count: 2 } }));
    answers.set('sorry-subscribers-2.json', JSON.stringify({ response: people.slice(1), count: 1, pagination: { current: 2, previous: 1, next: null, per_page: 1, pages: 2, count: 2 } }));
    const check = (...extra) => {
      const { status, stdout, stderr } = spawnSync(process.execPath, ['--experimental-strip-types', 'scripts/sorry-capture.mjs', '--page-id', pageId, '--saved', directory, '--per-page', '1', ...extra], { encoding: 'utf8', timeout: 30_000 });
      return { status, stderr, ...(stdout ? JSON.parse(stdout) : {}) };
    };
    const asked = [];
    for (let result = check(); !result.complete; result = check()) {
      assert.equal(result.status, 3, result.stderr);
      for (const { file, path, query } of result.reads) {
        asked.push(file);
        assert.ok(path.startsWith('/v1/pages/' + pageId));
        if (file === 'sorry-subscribers-2.json') assert.deepEqual(query, { include: 'components', page: '2', per_page: '1' });
        await writeFile(join(directory, file), answers.get(file));
      }
    }
    assert.deepEqual(asked.sort(), [...answers.keys()].sort(), 'every answer is asked for once');
    const copy = directory + '-email';
    const { status, contents } = check('--out', copy, '--email-only');
    assert.equal(status, 0);
    assert.deepEqual([contents.subscribers, contents.emailSubscribers, contents.channels], [2, 1, { Email: 1, Slack: 1, 'SMS / phone': 1 }]);
    const left = (await Promise.all((await readdir(copy)).map(name => readFile(join(copy, name), 'utf8')))).join('');
    assert.doesNotMatch(left, /chat\.example|12025550101/);
    assert.match(left, /both@example\.invalid/);
    await rm(copy, { recursive: true });
    // A list that shrank between two reads is no complete copy.
    await writeFile(join(directory, 'sorry-subscribers-2.json'), answers.get('sorry-subscribers-2.json').replace('"response":[{', '"response":[],"was":[{').replace('"count":1', '"count":0'));
    assert.equal(check().status, 1);
    await writeFile(join(directory, 'sorry-subscribers-2.json'), answers.get('sorry-subscribers-2.json'));
    const pagination = { current: 1, previous: null, next: null, per_page: 25, pages: 0, count: 0 };
    const empty = { response: [], count: 0, pagination };
    for (const kind of ['notice', 'update']) {
      const name = join(directory, `sorry-${kind}-templates.json`);
      await writeFile(name, JSON.stringify(empty));
      assert.equal(check().status, 1, 'a second file after zero pages is extraneous');
      await rm(join(directory, `sorry-${kind}-templates-2.json`));
    }
    const checked = check('--out', copy, '--email-only');
    assert.equal(checked.status, 0, checked.stderr);
    assert.equal(checked.contents.templates, 0);
    assert.equal(await readFile(join(copy, 'sorry-update-templates.json'), 'utf8'), JSON.stringify(empty));
    await rm(copy, { recursive: true });
    for (const kind of ['notice', 'update']) {
      await writeFile(join(directory, `sorry-${kind}-templates.json`), JSON.stringify({ ...empty, pagination: { ...pagination, pages: 1 } }));
    }
    const single = check('--out', copy, '--email-only');
    assert.equal(single.status, 0, single.stderr);
    assert.deepEqual(single.contents, checked.contents);
    await rm(copy, { recursive: true });
    for (const invalid of [{ count: 1 }, { response: [{}], count: 1 },
      ...[{ next: 2 }, { previous: 1 }, { current: 0 }, { count: 1 }, { pages: '0' }, { per_page: 0 }]
        .map(patch => ({ pagination: { ...pagination, ...patch } }))]) {
      await writeFile(join(directory, 'sorry-notice-templates.json'), JSON.stringify({ ...empty, ...invalid }));
      assert.equal(check().status, 1, JSON.stringify(invalid));
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
}

test('documented Sorry exports account for every field through preview, saved jobs and explicit refusals', { timeout: process.env.LAMP_SORRY_FULL_SCALE === '1' ? 1_800_000 : 600_000 }, async t => {
  const saved = await mkdtemp(join(tmpdir(), 'lamp-sorry-generated-'));
  try {
    await generateSorryFixture(join(saved, 'copy'));
    await compareSavedComponents(join(saved, 'copy'));
  } finally { await rm(saved, { recursive: true, force: true }); }
  await checkSavedBySomebodyElse();
  const expected = JSON.parse(await readFile(join(root, 'expected-inventory.json'), 'utf8'));
  const runtime = await openStatusJourney();
  const results = [];
  try {
    const send = async (path, body, headers) => {
      const response = await runtime.request(path, { method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers });
      return { status: response.status, body: await response.json() };
    };
    const move = moveInDoor(send);
    const { pageName, tagline, accentColor, hostname, footerCreditEnabled, widgetAllowedOrigins, mailFromAddress, timezone } = (await runtime.json('/api/app/page-settings')).settings;
    await runtime.json('/api/app/page-settings', 'PUT', { pageName, tagline, accentColor, hostname, footerCreditEnabled, widgetAllowedOrigins, mailFromAddress, timezone });
    const census = expected.census;
    const initial = {
      native: await importedRecordInventory(runtime),
      public: await publicAliasInventory(runtime),
      notifications: await notificationInventory(runtime),
    };
    for (const mode of ['authenticated', 'public']) {
      const files = await load(mode);
      const input = { source: 'sorry', pageId: mode === 'authenticated' ? 'synthetic-lamp-1' : '', publicAccessAcknowledged: true, files };
      const before = {
        native: await importedRecordInventory(runtime), public: await publicAliasInventory(runtime),
        notifications: await notificationInventory(runtime),
      };
      console.log('Synthetic Sorry ' + mode + ': preview');
      let resumedDraft = false;
      const preview = await move.preview({ ...input, onPreparing: async draft => {
        assert.equal(draft.fingerprint, undefined, 'private preparation cannot be approved');
        assert.deepEqual(await importedRecordInventory(runtime), before.native, 'private preparation writes no native record');
        assert.deepEqual(await notificationInventory(runtime), before.notifications, 'preparation sends and queues nothing');
        await runtime.restart();
        resumedDraft = true;
      } });
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
      if (mode === 'authenticated') assert.ok(resumedDraft, 'a large plan resumes after a Worker restart');
      const report = preview.body.report, fields = report.fieldLedger;
      assert.ok(fields?.length);
      const expectedPaths = Object.entries(expected.paths).filter(([name]) => name.startsWith(mode + '/'))
        .flatMap(([name, paths]) => paths.map(path => name.slice(mode.length + 1) + path)).sort();
      assert.deepEqual(fields.map(field => field.file + field.path).sort(), expectedPaths, 'every supplied leaf has exactly one independent ledger row');
      assert.ok(fields.every(field => field.reason && field.action && ['mapped', 'changed', 'raw-only', 'deleted', 'refused'].includes(field.outcome)));
      const find = (file, path) => fields.find(field => field.file === file && field.path === path);
      for (const probe of expected.cases.filter(row => row.file.startsWith(mode + '/'))) {
        const field = find(probe.file.slice(mode.length + 1), probe.path);
        assert.ok(field, probe.file + probe.path + ' is accounted for');
        assert.equal(field.outcome, probe.expected, probe.reason);
      }
      const componentFile = 'sorry-components.json', componentRoot = mode === 'public' ? '/components' : '/response';
      assert.equal(find(componentFile, componentRoot + '/4/future_metadata/nested/owner~1note~0text').outcome, 'raw-only');
      for (const path of ['/4/name', '/4/description', '/0/name']) assert.equal(find(componentFile, componentRoot + path).outcome, 'changed', 'every bounded long field is named');
      assert.match(find(componentFile, componentRoot + '/4/description').reason, /shortened/);
      assert.equal(find(componentFile, componentRoot + '/0/description').outcome, 'raw-only', 'a parent group has no native description');
      const longMessage = mode === 'public' ? find('sorry-notice-2000.json', '/notice/updates/0/content') : find('sorry-notice-2000-updates.json', '/response/0/content');
      assert.equal(longMessage.outcome, 'changed');
      assert.match(longMessage.reason, /full source message|Full source message/i);
      assert.deepEqual([report.reconciliation.sourceRows, report.reconciliation.components, report.reconciliation.groups],
        [census.sourceComponentRows, census.nativeComponents, census.nativeGroups]);
      assert.deepEqual([report.counts.incident.imported, report.counts.maintenance.imported], [census.nativeIncidents, census.nativeMaintenance]);
      assert.equal(report.counts.subscriber.imported, mode === 'authenticated' ? census.eligibleHeldEmailSubscribers : 0);
      if (mode === 'authenticated') {
        const { source, mapped, suppressed, unsupported, duplicate, unresolved, scope, reasons, basis } = report.subscriberReconciliation;
        assert.deepEqual({ source, mapped, suppressed, unsupported, duplicate, unresolved, basis },
          { source: 1003, mapped: 994, suppressed: 3, unsupported: 3, duplicate: 0, unresolved: 3, basis: 'review' });
        assert.equal(scope.all, 0);
        assert.equal(scope.selected, mapped);
        assert.equal(scope.selections.length, 52);
        assert.equal(scope.selections.reduce((n, group) => n + group.count, 0), mapped);
        assert.deepEqual(Object.fromEntries(reasons.map(row => [row.code, row.count])),
          { invalid: 1, preferences: 2, disabled: 1, inactive: 2, unsupported: 3 });
        assert.doesNotMatch(JSON.stringify(report.subscriberReconciliation), /@|synthetic-lamp|https?:/);
        const refusedIds = [...new Set(fields.filter(field => field.kind === 'subscriber' && field.outcome === 'refused').map(field => field.sourceId))].sort();
        assert.deepEqual(refusedIds, census.skippedSubscriberIds);
        assert.equal(find('sorry-subscribers.json', '/response/0/phone_number').outcome, 'deleted');
        assert.equal(find('sorry-subscribers.json', '/response/0/first_name').outcome, 'raw-only');
        assert.ok(!JSON.stringify(fields).includes('synthetic-lamp-1@example.invalid'), 'ledger never copies subscriber values');
      } else assert.equal(find('sorry-components.json', '/components/4/metrics_summary/percentage_uptime/percent').outcome, 'raw-only');

      assert.deepEqual(await importedRecordInventory(runtime), before.native, 'preview writes no native record');
      assert.deepEqual(await publicAliasInventory(runtime), before.public, 'preview changes no public inventory');
      assert.deepEqual(await notificationInventory(runtime), before.notifications, 'preview sends and queues nothing');

      // A complete but unsupported resource must stop the entire input, name
      // the file, and leave native/public/notification inventories unchanged.
      for (const name of (await readdir(join(root, 'unsupported'))).filter(name => !/^sorry-(?:notice|update)-templates\.json$/.test(name))) {
        const refused = await move.preview({ ...input, files: [...files, { name, text: await readFile(join(root, 'unsupported', name), 'utf8') }] });
        assert.notEqual(refused.status, 200, 'unsupported resource cannot be ignored');
        assert.ok(JSON.stringify(refused.body).includes(name), 'refusal names the unsupported resource');
      }
      const hostile = structuredClone(files);
      const component = hostile.find(file => file.name === componentFile);
      const data = JSON.parse(component.text);
      (data.response ?? data.components)[4].future_metadata.operational_secret = 'synthetic-lamp-access-1';
      component.text = JSON.stringify(data);
      const refused = await move.preview({ ...input, files: hostile });
      assert.notEqual(refused.status, 200, 'unknown nested capabilities refuse the entire input');
      assert.ok(JSON.stringify(refused.body).includes('/4/future_metadata/operational_secret'), 'hostile refusal names the field path without its value');
      assert.deepEqual(await importedRecordInventory(runtime), before.native);
      assert.deepEqual(await publicAliasInventory(runtime), before.public);
      assert.deepEqual(await notificationInventory(runtime), before.notifications);

      if (mode === 'authenticated' && process.env.LAMP_SORRY_FULL_SCALE !== '1') {
        t.diagnostic('All 1003 authenticated subscriber rows and 23974 fields reviewed; full subscriber apply/repeat/undo runs in scripts/sorry-synthetic-proof.mjs outside push CI.');
        continue;
      }
      console.log('Synthetic Sorry ' + mode + ': apply');
      if (mode === 'public') {
        const review = { planId: preview.body.planId, reviewedFingerprint: preview.body.fingerprint };
        const queued = await move.door('sorry', 'apply', review);
        assert.equal(queued.status, 200, JSON.stringify(queued.body));
        assert.equal(queued.body.job.state, 'queued');
        assert.deepEqual(await importedRecordInventory(runtime), before.native, 'creating the approved job writes no native records');
        const batch = await move.door('sorry', 'apply', review);
        assert.equal(batch.status, 200, JSON.stringify(batch.body));
        assert.equal(batch.body.job.id, queued.body.job.id);
        assert.ok(batch.body.job.checkpoint > queued.body.job.checkpoint);
        assert.ok(batch.body.job.checkpoint < batch.body.job.total);
        await runtime.restart();
      }
      const applied = await move.apply(preview.body);
      assert.equal(applied.status, 200, JSON.stringify(applied.body));
      assert.equal(applied.body.job.state, 'completed');
      assert.deepEqual(applied.body.report.fieldLedger, fields, 'saved job carries the exact reviewed field ledger');
      const verification = await send('/api/app/statuspage-import/jobs/' + applied.body.job.id + '/verification');
      assert.equal(verification.status, 200, JSON.stringify(verification.body));
      assert.deepEqual(verification.body.fieldLedger, fields);
      if (mode === 'authenticated') {
        assert.deepEqual(applied.body.report.subscriberReconciliation, { ...report.subscriberReconciliation, basis: 'native' });
        assert.deepEqual(verification.body.subscriberReconciliation, applied.body.report.subscriberReconciliation);
      } else assert.equal(applied.body.report.subscriberReconciliation, undefined);
      assert.equal(verification.body.unexplainedDifferences, 0);
      assert.deepEqual(verification.body.nativeCounts, {
        group: census.nativeGroups, component: census.nativeComponents, incident: census.nativeIncidents,
        maintenance: census.nativeMaintenance, updates: census.sourceUpdates,
      });
      assert.deepEqual(await notificationInventory(runtime), before.notifications, 'apply and saved reads remain silent');
      const inventory = await importedRecordInventory(runtime);
      assert.equal(inventory.subscribers.length, mode === 'authenticated' ? census.eligibleHeldEmailSubscribers : 0);
      assert.ok(inventory.subscribers.every(row => row.state === 'active'), 'enabled email subscribers arrive subscribed');
      const rawSummary = {
        mode, sourceRows: { components: census.sourceComponentRows, notices: census.sourceNotices, updates: census.sourceUpdates, subscribers: mode === 'authenticated' ? census.sourceSubscribers : 0 },
        nativeCounts: verification.body.nativeCounts, subscriberCount: inventory.subscribers.length,
        ledgerCount: fields.length, outcomes: Object.fromEntries(['mapped', 'changed', 'raw-only', 'deleted', 'refused'].map(outcome => [outcome, fields.filter(field => field.outcome === outcome).length])),
        unexplainedDifferences: verification.body.unexplainedDifferences,
        expectedResourceGaps: (await readdir(join(root, 'unsupported'))).filter(name => !/^sorry-(?:notice|update)-templates\.json$/.test(name)).sort(),
      };
      if (process.env.LAMP_SORRY_SYNTHETIC_PROOF) await writeFile(join(process.env.LAMP_SORRY_SYNTHETIC_PROOF, mode + '-field-ledger.json'), JSON.stringify({ schema: 1, fingerprint: report.fingerprint, fields }, null, 2) + '\n');
      console.log('Synthetic Sorry ' + mode + ': repeat');
      const repeated = await move.preview(input);
      assert.equal(repeated.status, 200, JSON.stringify(repeated.body));
      assert.equal(repeated.body.report.state, 'already imported');
      assert.deepEqual(repeated.body.report.fieldLedger, fields);
      assert.deepEqual(repeated.body.report.subscriberReconciliation, applied.body.report.subscriberReconciliation);
      const repeatedApply = await move.apply(repeated.body);
      assert.equal(repeatedApply.status, 200);
      assert.deepEqual(await importedRecordInventory(runtime), inventory, 'repeating source never duplicates native records');
      assert.deepEqual(await notificationInventory(runtime), before.notifications);
      console.log('Synthetic Sorry ' + mode + ': undo');
      const undone = await move.undo(applied.body.door);
      assert.equal(undone.status, 200, JSON.stringify(undone.body));
      assert.equal(undone.body.job.state, 'undone');
      assert.deepEqual(await importedRecordInventory(runtime), { ...before.native, reference_allocations: inventory.reference_allocations },
        'undo removes every imported native record; consumed public references remain reserved against reuse');
      assert.deepEqual(await publicAliasInventory(runtime), before.public, 'undo restores public aliases');
      assert.deepEqual(await notificationInventory(runtime), before.notifications);
      results.push({ ...rawSummary, previewUnchanged: true, hostileRefusalUnchanged: true, repeatUnchanged: true, undoRestoredExceptReservedReferences: true, silent: true });
      t.diagnostic(JSON.stringify(results.at(-1)));
    }
    await sorryTemplateImportFlow({ runtime, move, send, t });
    if (process.env.LAMP_SORRY_SYNTHETIC_PROOF) {
      const receipt = { schemaVersion: 1, type: 'lamp.sorry.synthetic-proof', synthetic: true, signed: false,
        sourceClassification: 'documentation-derived generated fixtures; not a real export',
        author: 'Run Edit Run fleet', completedAt: new Date().toISOString(),
        revision: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
        generatorReproducible: true, results, initialInventoryCounts: Object.fromEntries(Object.entries(initial.native).map(([name, rows]) => [name, rows.length])) };
      await writeFile(join(process.env.LAMP_SORRY_SYNTHETIC_PROOF, 'synthetic-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    }
  } finally { await runtime.close(); }
});
