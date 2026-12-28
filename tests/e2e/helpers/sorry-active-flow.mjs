import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { importedRecordInventory, publicAliasInventory, undoNotificationInventory } from '../../helpers/import-notifications.mjs';
import { openMoveInAgent } from './move-in-agent.mjs';
import { capture, email, existing, selected } from './sorry-inactive-flow.mjs';
import { sources } from './sorry-preferences.mjs';
import { successiveCopies } from './sorry-list-changes.mjs';

// Compare the same bytes before and after a local unsubscribe. Only the two
// ordinary previews may put this export or a review in the disposable store.
async function checkCountWithUnsubscribe({ j, dir, input, cli, state }) {
  const { files, pageId } = capture([
    email(101, 'local', [10, 11]), email(102, 'all', []),
    email(103, 'group', [10], { notify_by_phone_number: true, notify_by_slack_webhook_url: true }),
    email(104, 'off', [], { notify_by_email: false }), email(105, 'broken', [11], { email: 'not-a-mailbox' }),
    email(106, 'conflict', [11]), email(107, 'withdrew', [12]),
    { id: 108, notify_by_email: false, notify_by_phone_number: true, component_ids: [] },
    email(109, 'LOCAL', [11]), email(110, 'conflict', [12]), email(111, 'WITHDREW', [12], { status: 'unsubscribed' }),
    email(112, 'absent', [], { component_ids: undefined }),
  ]);
  files.push(...input.files.filter(file => file.name.endsWith('-templates.json')));
  const directory = join(dir, 'count');
  await mkdir(directory, { mode: 0o700 });
  const last = files.find(file => file.name === 'sorry-subscribers-2.json');
  for (const file of files) if (file !== last) await writeFile(join(directory, file.name), file.text, { mode: 0o600 });
  const custody = () => j.db.prepare('SELECT (SELECT count(*) FROM ik_door_uploads) uploads,' +
    ' (SELECT count(*) FROM ik_door_chunks) chunks, (SELECT count(*) FROM sorry_preference_batches) reviews,' +
    ' (SELECT count(*) FROM sorry_preference_members) members').first();
  const before = await state(), prior = await custody();
  const guard = "import { subscribe } from 'node:diagnostics_channel'; subscribe('net.client.socket', () => process.exit(91));";
  const count = (status, ...extra) => {
    const result = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + process.cwd(), '--allow-fs-read=' + directory,
      '--import', 'data:text/javascript,' + encodeURIComponent(guard), '--experimental-strip-types', 'scripts/sorry-capture.mjs',
      '--count-only', '--page-id', pageId, '--saved', directory, '--per-page', '8', ...extra], { encoding: 'utf8', timeout: 30_000 });
    assert.equal(result.status, status, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /@|sample|example\.invalid|lamp-sorry|sorry-subscribers|not-a-mailbox|Service 11|sourceId|fingerprint|planId/i);
    if (status === 1) {
      assert.equal(result.stdout, '');
      assert.match(result.stderr, extra.length ? /^Use --count-only with/ : /^Cannot count this export/);
      return;
    }
    return JSON.parse(result.stdout);
  };
  assert.deepEqual(count(3), { complete: false, missingReads: 1, missingSubscriberPages: 1 });
  const save = text => writeFile(join(directory, last.name), text, { mode: 0o600 });
  await save(last.text.replace('"id":109', '"id":101'));
  count(1); // Complete answers but the reader refuses a repeated source ID.
  await save(last.text.replace('"count":12', '"count":13'));
  count(1);
  await save('{"response":"private@example.invalid"');
  count(1);
  await save(last.text);
  count(1, '--out', join(dir, 'forbidden'));
  count(1, '--key-file', 'forbidden');
  count(1, '--public-url', 'https://status.example.invalid');
  count(1, '--email-only');
  const local = count(0);
  assert.deepEqual(local, { complete: true, basis: 'source', lampPreferences: 'unknown', contents: {
    subscribers: 12, emailSubscribers: 3, all: 1, selected: 2, suppressed: 3, unresolved: 4, duplicate: 1, unsupported: 1,
    notCarried: { disabled: 1, invalid: 1, conflicting: 2, blocked: 1, unsupported: 1, duplicate: 1, withdrawn: 1, preferences: 1 },
    channels: { Email: 10, 'SMS / phone': 2, Slack: 1 }, components: 2, groups: 1, notices: 0, templates: 0,
  } });
  assert.deepEqual(await custody(), prior);
  assert.deepEqual(await selected(j), []);
  assert.deepEqual(await state(), before);
  const preview = async () => {
    const { original } = await cli('--responses', directory, '--page-id', pageId, '--subscribers', 'active', '--history-is-public', '--preview');
    const { source, active, inactive, selections, reasons, ...outcomes } = original;
    return { subscribers: source, emailSubscribers: active, ...outcomes, notCarried: Object.fromEntries(reasons.map(r => [r.code, r.count])) };
  };
  const { channels, components, groups, notices, templates, ...expected } = local.contents;
  assert.deepEqual(await preview(), expected);
  const stored = await custody();
  assert.deepEqual(stored, { ...prior, uploads: prior.uploads + 1, chunks: prior.chunks + 1, reviews: prior.reviews + 1 });
  await existing(j, 'local', 'deactivated');
  const stopped = await selected(j);
  assert.equal(stopped[0].deactivation_reason, 'unsubscribed');
  assert.deepEqual(count(0), local);
  assert.deepEqual(await custody(), stored);
  assert.deepEqual(await preview(), { ...expected, emailSubscribers: 2, selected: 1, suppressed: 4, notCarried: { ...expected.notCarried, optedOut: 1 } });
  assert.deepEqual(await selected(j), stopped);
  assert.deepEqual(await state(), before);
  assert.deepEqual((await readdir(directory)).sort(), files.map(file => file.name).sort());
  for (const { name, text } of files) assert.equal(await readFile(join(directory, name), 'utf8'), text);
}

// Exercise the operator command against a local Worker. Only the saved files
// and the installation's synthetic operator links enter the process.
export async function activeSorryFlow() {
  const outbound = [];
  const { runtime: j, agent, provision, client, post, link } = await openMoveInAgent({
    builtWorker: true,
    company: { name: 'Synthetic status', components: [] },
    providerEdge(request) {
      if (request.method === 'GET' && request.url === j.publicOrigin + '/') return j.publicResponse('/');
      outbound.push(request.method);
      return new Response(null, { status: 503 });
    },
  });
  const dir = await mkdtemp(join(tmpdir(), 'lamp-sorry-active-'));
  try {
    await provision();
    const cli = async (...args) => {
      const pending = promisify(execFile)(process.execPath, ['--experimental-strip-types', 'scripts/move-in-sorry.mjs', '--subscribers-only', ...args], { timeout: 30_000 });
      pending.child.stdin.end(JSON.stringify({ member: 'operator@rer.invalid', link: j.appOrigin + '/auth/confirm?token=' + await link() }));
      const { stdout } = await pending;
      assert.doesNotMatch(stdout, /@|example\.invalid|Service 11|sorry-page|sourceId/);
      return JSON.parse(stdout);
    };
    const { input, first } = sources();
    for (const file of input.files.filter(file => file.name.startsWith('sorry-notice'))) {
      file.text = file.text.replaceAll('Delayed invoice processing', 'Different provider incident')
        .replaceAll('Database maintenance', 'Different provider maintenance').replaceAll('Invoice processing', 'Provider history');
    }
    for (const kind of ['notice', 'update']) input.files.push({ name: `sorry-${kind}-templates.json`,
      text: JSON.stringify({ response: [], count: 0, pagination: { current: 1, previous: null, next: null, per_page: 25, pages: 0, count: 0 } }) });
    const savedDir = join(dir, 'management'), checked = join(dir, 'email');
    await mkdir(savedDir, { mode: 0o700 });
    for (const file of input.files) await writeFile(join(savedDir, file.name), file.text, { mode: 0o600 });
    const { stdout } = await promisify(execFile)(process.execPath, ['--experimental-strip-types', 'scripts/sorry-capture.mjs',
      '--page-id', input.pageId, '--saved', savedDir, '--out', checked, '--email-only', '--per-page', '8'], { timeout: 30_000 });
    const { complete, contents } = JSON.parse(stdout);
    assert.deepEqual([complete, contents.subscribers, contents.notices, contents.templates], [true, 40, 2, 0]);
    const move = client('sorry'), carry = move.subscribersOnly;
    const preview = ['--responses', checked, '--page-id', input.pageId, '--subscribers', 'active', '--history-is-public', '--preview'];
    const stopped = await move.plan(capture([email(900, 'extra-2', [], { notify_by_email: false })]));
    await move.apply(stopped.planId, stopped.fingerprint);
    await move.undo(stopped.planId);
    const plan = await move.plan(first);
    await move.apply(plan.planId, plan.fingerprint);
    const rows = async table => (await j.db.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all()).results;
    const state = async () => {
      const aliases = await publicAliasInventory(j);
      const { subscribers, subscriber_components, ...history } = await importedRecordInventory(j);
      return { history, aliases, page: await j.publicText('/'), feed: await j.publicText('/feed.atom'),
        work: await rows('public_snapshot_work'), builds: await rows('snapshot_builds'), head: await rows('ik_door_namespaces'),
        source: await rows('statuspage_import_sources'), markers: await rows('statuspage_import_source_targets'),
        intake: await rows('subscriber_intake'),
        jobs: await rows('ik_jobs'), provenance: await rows('ik_provenance'), silent: await j.json('/api/app/subscriber-silence'),
        notifications: await undoNotificationInventory(j) };
    };
    await checkCountWithUnsubscribe({ j, dir, input, cli, state });
    const publicState = await state();
    await successiveCopies({ j, dir, input, cli, carry, post });
    assert.deepEqual(await state(), publicState);
    await existing(j, 'existing', 'active');
    const start = await state();
    assert.deepEqual(start.history.incidents.map(row => row.title), ['Delayed invoice processing']);
    assert.deepEqual(start.history.maintenance.map(row => row.title), ['Database maintenance']);
    assert.equal(start.silent.silent, false);
    const original = await selected(j);
    const live = value => ({ ...value, subscriberMode: 'live' });
    const earlier = await carry.plan(live(capture([
      email(901, 'EXTRA-0', [], { unsubscribed: true }), email(903, 'earlier'),
      email(904, 'left', [], { status: 'unsubscribed' }), email(905, 'withdrew', [], { withdrawn: true }),
      email(906, 'stopped', [], { state: 'suppressed' }), email(907, 'unsure', [], { status: 'unknown' }),
    ])));
    assert.deepEqual([earlier.original.suppressed, earlier.original.unresolved], [4, 1]);
    assert.equal((await carry.apply(earlier.planId, earlier.fingerprint)).active, 1);
    assert.deepEqual(await state(), start);
    await carry.undo(earlier.planId, earlier.fingerprint);
    await j.json('/api/app/subscriber-silence', 'PATCH', { silent: true });
    const before = await state();
    assert.equal(before.silent.silent, true);
    await assert.rejects(carry.plan(live(capture([email(902, 'other')], 'another-page'))), /subscriber-only/);
    await assert.rejects(carry.plan(input), /explicitly/);
    await assert.rejects(move.plan({ ...live(input), subscribersOnly: true }));
    await assert.rejects(carry.plan({ ...live(input), publicAccessAcknowledged: false }), /subscriber-only/);
    const changedComponent = structuredClone(input);
    changedComponent.files[1].text = changedComponent.files[1].text.replace('Service 12', 'Another service');
    await assert.rejects(carry.plan(live(changedComponent)), /subscriber-only/);
    await assert.rejects(cli(...preview.slice(0, -1)), /--preview/);
    const stale = await cli(...preview);
    assert.equal(stale.state, 'review');
    assert.deepEqual(await selected(j), original);
    await assert.rejects(carry.apply(stale.planId, '0'.repeat(64)), /subscriber-only/);
    await assert.rejects(carry.reconcile(stale.planId), /subscriber-only/);
    // The approval also binds bytes that will never be published. Keep the
    // replacement a well-formed, same-size upload with the same choices.
    const chunk = await j.db.prepare(`SELECT c.* FROM ik_door_chunks c JOIN sorry_preference_batches b USING(upload_id)
      WHERE b.id=?`).bind(stale.planId).first();
    const copy = Buffer.from(chunk.base64, 'base64').toString();
    const changedCopy = Buffer.from(copy.replaceAll('Different provider incident', 'Different provider incidenT'));
    assert.notEqual(copy, changedCopy.toString());
    const replace = async (hash, base64) => {
      await j.db.prepare('UPDATE ik_door_chunks SET sha256=?,base64=? WHERE upload_id=?').bind(hash, base64, chunk.upload_id).run();
      await j.db.prepare('UPDATE ik_door_uploads SET bundle_sha256=? WHERE id=?').bind(hash, chunk.upload_id).run();
    };
    await replace(createHash('sha256').update(changedCopy).digest('hex'), changedCopy.toString('base64'));
    await assert.rejects(carry.apply(stale.planId, stale.fingerprint), /subscriber-only/);
    await replace(chunk.sha256, chunk.base64);
    await existing(j, 'extra-1', 'deactivated');
    await assert.rejects(carry.apply(stale.planId, stale.fingerprint), /subscriber-only/);
    const { planId, fingerprint, original: review } = await cli(...preview);
    const approve = ['--subscribers', 'active', '--apply', planId, '--reviewed-fingerprint', fingerprint];
    assert.deepEqual([review.source, review.active, review.all, review.selected, review.suppressed, review.unresolved,
      review.duplicate, review.unsupported], [40, 24, 1, 23, 8, 5, 2, 1]);
    assert.equal(review.selections.reduce((sum, choice) => sum + choice.count, 0), review.selected);
    assert.equal(review.reasons.reduce((sum, reason) => sum + reason.count, 0), review.source - review.active);
    assert.equal((await post('sorry', 'apply', { subscribersOnly: true, planId, reviewedFingerprint: fingerprint })).status, 409);
    await j.json('/api/app/import-door/settings', 'PUT', { enabled: false });
    const closed = await post('sorry', 'apply', { subscribersOnly: true, subscriberMode: 'live', planId, reviewedFingerprint: fingerprint });
    assert.equal(closed.status, 403);
    assert.equal((await closed.json()).error, 'import_authority_required');
    await j.json('/api/app/import-door/settings', 'PUT', { enabled: true });
    await j.db.prepare(`CREATE TRIGGER interrupt_active BEFORE INSERT ON audit_entries WHEN NEW.action='import-approved'
      BEGIN SELECT RAISE(ABORT,'interrupted'); END`).run();
    await assert.rejects(carry.apply(planId, fingerprint), /subscriber-only/);
    await j.db.prepare('DROP TRIGGER interrupt_active').run();
    assert.equal((await selected(j)).length, 3);
    assert.deepEqual(await state(), before);
    const receipt = await cli(...approve);
    assert.deepEqual(receipt, { planId, fingerprint, active: 24 });
    const inactiveUndo = await j.request('/api/operator/import/preferences-undo', {
      method: 'POST', headers: { 'X-Import-Source': 'sorry' },
      body: JSON.stringify({ batch_id: planId, reviewed_fingerprint: fingerprint }),
    });
    assert.equal(inactiveUndo.status, 409);
    const saved = await selected(j);
    const person = name => saved.find(row => row.destination === name + '@example.invalid');
    assert.equal(saved.length, 27);
    assert.equal(saved.filter(row => row.state === 'active').length, 25);
    assert.equal(person('single').choices, 'Service 11');
    assert.equal(person('group').choices, 'Service 11,Service 12');
    assert.equal(person('all').selection_mode, 'all');
    assert.equal(person('extra-0'), undefined);
    assert.equal(person('extra-2'), undefined);
    assert.equal(person('extra-1').state, 'deactivated');
    assert.equal(person('local').state, 'deactivated');
    assert.equal(person('withdrawn'), undefined);
    assert.deepEqual(await state(), before);
    for (const { name, text } of input.files) assert.equal(await readFile(join(savedDir, name), 'utf8'), text);
    await j.restart();
    await j.tick(Date.now());
    assert.deepEqual(await cli(...approve), receipt);
    assert.deepEqual(await cli(...preview), { planId, fingerprint, original: review, state: 'already imported', effect: 'no changes',
      earlierImports: { active: 24, editedHere: 0, noLongerActive: 0,
        issues: { absent: 0, withdrawn: 0, disabled: 0, scope: 0, identity: 0, unresolved: 1 } } });
    assert.deepEqual(await selected(j), saved);
    const approvals = (await rows('audit_entries')).filter(row => row.entity_id === planId && row.action === 'import-approved');
    assert.deepEqual(approvals.map(row => row.operator_id), [agent]);
    const report = await cli('--reconcile', planId);
    assert.deepEqual(report, { planId, fingerprint, original: review, basis: 'original batch', active: 24, reversible: 24, changed_or_missing: 0,
      evidence: 'retained', mapping: 'verified', reversed: 0, undo_complete: false });
    // A dependent record blocks reversal without changing a subscription.
    await j.db.prepare("INSERT INTO statuspage_import_targets(kind,id,revision) VALUES('subscriber',?,'used')").bind(person('group').id).run();
    assert.deepEqual(await carry.reconcile(planId), { ...report, reversible: 23 });
    await j.db.prepare('DELETE FROM statuspage_import_targets WHERE id=?').bind(person('group').id).run();
    await j.db.prepare("UPDATE subscribers SET state='deactivated',deactivation_reason='unsubscribed' WHERE id=?").bind(person('all').id).run();
    await j.db.prepare('DELETE FROM subscriber_components WHERE subscriber_id=?').bind(person('single').id).run();
    await cli(...approve);
    const changed = await cli('--reconcile', planId);
    assert.deepEqual([changed.active, changed.changed_or_missing, changed.reversible], [22, 2, 22]);
    assert.deepEqual(await cli('--undo', planId, '--reviewed-fingerprint', fingerprint), { reversed: 22, retained: 2 });
    assert.deepEqual(await carry.undo(planId, fingerprint), { reversed: 22, retained: 2 });
    assert.deepEqual(await carry.reconcile(planId), { ...changed, active: 0, reversible: 0, reversed: 22, undo_complete: true });
    await assert.rejects(carry.apply(planId, fingerprint), /subscriber-only/);
    assert.equal((await selected(j)).find(row => row.id === person('all').id).state, 'deactivated');
    const conflict = await carry.plan(live(capture([email(2, 'all', []), email(3, 'single', [11], { withdrawn: true })])));
    assert.equal(conflict.original.active, 0);
    assert.deepEqual(conflict.earlierImports, { active: 1, editedHere: 1, noLongerActive: 1,
      issues: { absent: 0, withdrawn: 1, disabled: 0, scope: 0, identity: 0, unresolved: 0 } });
    assert.deepEqual(await state(), before);
    assert.deepEqual(outbound, []);
  } finally {
    await j.close();
    await rm(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) await activeSorryFlow();
