import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { capture, email, selected } from './sorry-inactive-flow.mjs';

export async function successiveCopies({ j, dir, input, cli, carry, post }) {
  const save = async (name, people) => {
    const directory = join(dir, name);
    await mkdir(directory, { mode: 0o700 });
    for (const file of [...capture(people).files, ...input.files.filter(file => file.name.endsWith('-templates.json'))]) {
      await writeFile(join(directory, file.name), file.text, { mode: 0o600 });
    }
    return directory;
  };
  const rows = Array.from({ length: 10 }, (_, i) => email(200 + i, 'desk-' + i, [i % 2 ? 11 : 12]));
  const first = await save('first', rows);
  const compare = (directory, code) => {
    const result = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + process.cwd(), '--allow-fs-read=' + dir,
      '--experimental-strip-types', 'scripts/sorry-capture.mjs', '--page-id', input.pageId, '--compare-from', first,
      '--saved', directory, '--earlier-per-page', '8', '--per-page', '8'], { encoding: 'utf8', timeout: 30_000 });
    assert.equal(result.status, code, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /@|desk-|example\.invalid|lamp-sorry|sorry-subscribers|Service 11|sourceId/);
    if (code === 1) return assert.equal(result.stdout, '');
    return JSON.parse(result.stdout);
  };
  const shuffled = await save('shuffled', rows.toReversed());
  assert.deepEqual(compare(shuffled, 0).changes, []);
  await unlink(join(shuffled, 'sorry-subscribers-2.json'));
  compare(shuffled, 1);
  compare(await save('ambiguous', [...rows, email(211, 'DESK-1', [])]), 1);
  rows[0] = email(212, 'arrival', [12]);
  [rows[1].component_ids, rows[2].component_ids] = [rows[2].component_ids, rows[1].component_ids];
  const second = await save('second', rows.toReversed());
  const changes = compare(second, 3);
  assert.deepEqual(changes.earlier, changes.latest);
  assert.deepEqual(changes.changes, [
    { kind: 'absent', earlier: [1, 1] }, { kind: 'scope', earlier: [1, 2], latest: [2, 1] },
    { kind: 'scope', earlier: [1, 3], latest: [1, 8] }, { kind: 'new', latest: [2, 2] },
  ]);

  const preview = directory => cli('--responses', directory, '--page-id', input.pageId, '--subscribers', 'active', '--history-is-public', '--preview');
  const before = await selected(j);
  const old = await preview(first), chosen = await preview(second);
  const sorted = ({ selections, ...counts }) => ({ ...counts, selections: selections.toSorted((a, b) =>
    a.components.join().localeCompare(b.components.join())) });
  assert.deepEqual(sorted(old.original), sorted(chosen.original));
  await j.restart();
  const stale = await post('sorry', 'apply', { subscribersOnly: true, subscriberMode: 'live',
    planId: old.planId, reviewedFingerprint: old.fingerprint });
  assert.equal(stale.status, 409);
  assert.equal(stale.headers.get('cache-control'), 'no-store');
  assert.doesNotMatch(await stale.text(), /@|example\.invalid|desk-/);
  assert.deepEqual(await selected(j), before);
  // The owner's own preview is independent of the agent's approval.
  const uploadId = (await j.db.prepare('SELECT upload_id FROM sorry_preference_batches WHERE id=?').bind(old.planId).first()).upload_id;
  const owner = await j.request('/api/operator/import/plan', { method: 'POST', headers: { 'X-Import-Source': 'sorry' },
    body: JSON.stringify({ subscribersOnly: true, uploadId }) });
  assert.equal(owner.status, 200);
  assert.equal((await carry.apply(chosen.planId, chosen.fingerprint)).active, 10);
  const original = await selected(j);
  assert.ok(original.some(row => row.destination === 'arrival@example.invalid'));

  rows[0] = email(213, 'next-arrival', []);
  rows[3].notify_by_email = false;
  rows[4].unsubscribed = true;
  rows[5].component_ids = [];
  rows[6].component_ids = [11];
  const third = await save('third', rows);
  const next = await preview(third);
  assert.equal(next.original.active, 1);
  assert.deepEqual(next.earlierImports, { active: 10, editedHere: 0, noLongerActive: 0,
    issues: { absent: 1, withdrawn: 1, disabled: 1, scope: 2, identity: 0, unresolved: 0 } });
  assert.equal((await carry.apply(next.planId, next.fingerprint)).active, 1);
  assert.deepEqual((await selected(j)).filter(row => row.destination !== 'next-arrival@example.invalid'), original);
  await j.restart();
  const repeat = await preview(third);
  assert.equal(repeat.state, 'already imported');
  assert.deepEqual(repeat.earlierImports, { ...next.earlierImports, active: 11 });
  assert.equal((await carry.reconcile(chosen.planId)).active, 10);
  await carry.undo(next.planId, next.fingerprint);
  await carry.undo(chosen.planId, chosen.fingerprint);
  assert.deepEqual(await selected(j), before);
}
