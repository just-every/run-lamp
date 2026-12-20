import assert from 'node:assert/strict';

export const preflight = '/api/operator/import/preferences-preflight';

export async function checkPreflightRoles(j) {
  for (const role of ['admin', 'communicator']) {
    const email = 'synthetic-lamp-preflight-' + role + '@example.test';
    await j.json('/api/app/operators/invite', 'POST', { role, email, displayName: 'Synthetic ' + role }, 202);
    await j.signIn(email);
    const response = await j.request(preflight);
    assert.equal(response.status, role === 'admin' ? 200 : 403);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    await j.signIn();
  }
}

export async function checkBaseline(j, move, first, compare) {
  const state = async () => {
    const response = await j.request(preflight);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    assert.equal(result.parity, 'unknown');
    if (compare) await compare(result);
    return result;
  };
  const denied = async reason => assert.deepEqual(await state(), { status: 'blocked', reason, parity: 'unknown' });
  const ready = async () => assert.deepEqual(await state(), { status: 'ready_for_input', parity: 'unknown', groups: 1, components: 2 });
  const change = (query, ...args) => j.db.prepare(query).bind(...args).run();

  assert.equal((await j.raw(preflight)).status, 401);
  assert.equal((await j.raw(preflight, { headers: { Origin: 'https://other.example.test', Cookie: j.cookie } })).status, 403);
  assert.equal((await j.request(preflight + '?pageId=other')).status, 400);
  assert.equal((await j.request(preflight, { method: 'POST', headers: { 'X-Import-Source': 'sorry' } })).status, 405);
  await denied('settings');
  assert.equal(await j.db.prepare('SELECT 1 FROM ik_door_settings').first(), null);

  // A supplied outer pageId is insufficient. The next import supplies it
  // in the status response and inherits the unchanged groups and leaves.
  const missing = structuredClone(first);
  const status = missing.files.find(f => f.name === 'sorry-status.json');
  const data = JSON.parse(status.text);
  delete data.page.id;
  status.text = JSON.stringify(data);
  const prior = await move.plan(missing);
  await move.apply(prior.planId, prior.fingerprint);
  await denied('page');
  const plan = await move.plan(first);
  await denied('pending');
  await move.apply(plan.planId, plan.fingerprint);
  const job = '(SELECT job_id FROM ik_door_plans WHERE id=?)';
  await ready();
  await change(`UPDATE ik_jobs SET checkpoint=0 WHERE id=${job}`, prior.planId);
  await denied('job');
  await change(`UPDATE ik_jobs SET checkpoint=total WHERE id=${job}`, prior.planId);
  await change(`UPDATE ik_provenance SET reversed=1 WHERE target_kind='group' AND job_id=${job}`, prior.planId);
  await denied('provenance');
  await change(`UPDATE ik_provenance SET reversed=0 WHERE target_kind='group' AND job_id=${job}`, prior.planId);
  await change("UPDATE ik_door_scopes SET destination='elsewhere' WHERE namespace='sorry'");
  await denied('binding');
  await change("UPDATE ik_door_scopes SET destination='lamp' WHERE namespace='sorry'");
  await ready();
  assert.equal(await j.db.prepare('SELECT 1 FROM sorry_preference_batches').first(), null);
}
