import { incidentSnapshot } from '../helpers/incident-snapshot.mjs';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openStatusJourney, eventually } from './helpers/status-journey.mjs';
import { sorryReceiptFlow } from './helpers/sorry-receipt-flow.mjs';
import { sorryCaptureFlow } from './helpers/sorry-capture-flow.mjs';
import { notificationActivity, assertNoNewNotifications, moveInDoor, importedRecordInventory, notificationInventory, publicAliasInventory } from '../helpers/import-notifications.mjs';

const fixture = (source, family) => readdirSync(`tests/fixtures/${source}/${family}`).map(name => ({ name, text: readFileSync(`tests/fixtures/${source}/${family}/${name}`, 'utf8') }));
const json64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
// Erasure is observable through the route and retained archive. Inspect custody
// only to prove that no alternate compressed/upload copy keeps the erased address.
async function custodyHolds(runtime, value) {
  const db = runtime.db;
  const forms = text => [text, ...(/^[A-Za-z0-9+/]+=*$/.test(text) ? [Buffer.from(text, 'base64').toString('utf8')] : []), ...(text.includes('"d1Plan":2') ? [inflateRawSync(Buffer.from(JSON.parse(text).data, 'base64')).toString('utf8')] : [])];
  for (const { name } of (await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'ik\\_%' ESCAPE '\\'").all()).results) {
    const rows = (await db.prepare(`SELECT * FROM "${name}"`).all()).results;
    if (rows.some(row => Object.values(row).some(cell => typeof cell === 'string' && forms(cell).some(text => text.toLowerCase().includes(value))))) return true;
  }
  return false;
}

test('MOVE-001 — queued Sorry Move in offers Continue even after losing its plan index', { timeout: 600_000 }, async () => {
  const runtime = await openStatusJourney();
  try {
    const moveIn = moveInDoor((path, body, headers) => runtime.api(path, body === undefined
      ? { headers }
      : { method: 'POST', body: JSON.stringify(body), headers }));
    const reviewed = await moveIn.preview({
      source: 'sorry', pageId: 'synthetic-lamp-1', publicAccessAcknowledged: true,
      files: fixture('sorry', 'generated/authenticated'),
    });
    assert.equal(reviewed.status, 200, reviewed.text ?? JSON.stringify(reviewed.body));
    const { planId, fingerprint } = reviewed.body;
    const first = await moveIn.door('sorry', 'apply', { planId, reviewedFingerprint: fingerprint });
    assert.equal(first.status, 200, first.text);
    const { id, state, checkpoint, total } = first.body.job;
    const { census } = JSON.parse(readFileSync('tests/fixtures/sorry/generated/expected-inventory.json', 'utf8'));
    assert.equal(state, 'queued');
    assert.equal(checkpoint, 0);
    assert.equal(total, 1 + census.sourceComponentRows + census.sourceNotices + census.sourceSubscribers);

    const listed = async () => {
      const { jobs } = await runtime.json('/api/app/statuspage-import/jobs');
      const row = jobs.find(job => job.id === id);
      assert.ok(row, 'Move in lists the queued job');
      const { namespace, state, checkpoint, total, planId, fingerprint, canResume } = row;
      return { namespace, state, checkpoint, total, planId, fingerprint, canResume };
    };
    const resumable = { namespace: 'sorry', state, checkpoint, total, planId, fingerprint, canResume: true };
    assert.deepEqual(await listed(), resumable, 'Move in offers Continue for the approved job');

    // Recreate the interruption between durable job creation and indexing it on the plan.
    const cleared = await runtime.db.prepare('UPDATE ik_door_plans SET job_id=NULL WHERE id=? AND job_id=?').bind(planId, id).run();
    assert.equal(cleared.meta.changes, 1);
    const recovered = await listed();
    assert.deepEqual(recovered, resumable, 'Move in still offers Continue with the original approval');
    const continued = await moveIn.door(recovered.namespace, 'apply', { planId: recovered.planId, reviewedFingerprint: recovered.fingerprint });
    assert.equal(continued.status, 200, continued.text);
    assert.equal(continued.body.job.id, id);
    assert.ok(continued.body.job.checkpoint > checkpoint, 'Continue advances the same job');
  } finally { await runtime.close(); }
});

test('MOVE-001 MOVE-002 MOVE-003 MOVE-004 MOVE-005 MOVE-006 — Sorry move-in, Business approval, bounded catch-up, original archive, cutover and erasure remain one recoverable owner flow', { timeout: 600_000 }, async t => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const kid = 'synthetic-business', installationId = randomUUID(), issuer = 'https://business.example.test';
  const trust = { RER_OWNER_CLAIM_PUBLIC_KEYS: JSON.stringify({ [kid]: publicKey.export({ format: 'jwk' }) }), RER_OWNER_CLAIM_ISSUER: issuer, RER_OWNER_CLAIM_INSTALLATION_ID: installationId };
  const work = { prepares: 0, builds: 0, finished: 0 };
  const carries = [], mailKey = randomUUID();
  let beforeBusinessCarry, rebuildHeld, releaseRebuild, failBuild = false;
  const runtime = await openStatusJourney({ extraBindings: { ...trust, LAMP_TEST_IMPORT_WORK: 'https://import-work.example.test' }, providerEdge: async request => {
    const url = new URL(request.url);
    if (url.href === 'https://carry.example.test/api/managed-mail/subscribers/carry') {
      const body = await request.json();
      assert.equal(request.method, 'POST');
      assert.ok(request.headers.get('Authorization') === `Bearer ${mailKey}`);
      carries.push(body);
      return Response.json({ carried: body.emails.length, already_confirmed: 0, skipped_invalid: 0, skipped_left: 0, skipped_duplicate: 0 });
    }
    if (url.hostname !== 'import-work.example.test') return;
    if (url.pathname === '/before-business-carry') await beforeBusinessCarry?.();
    if (url.pathname === '/prepare') work.prepares++;
    if (url.pathname === '/finished') work.finished++;
    if (url.pathname === '/rebuild') { work.builds++; await rebuildHeld; if (failBuild) { failBuild = false; return new Response(null, { status: 500 }); } }
    return new Response(null, { status: 204 });
  } });
  const origin = runtime.appOrigin, publicOrigin = runtime.publicOrigin, operator = 'synthetic-lamp-owner@example.test';
  const fetch = (input, init) => runtime.raw(input, init);
  const nativeRequest = (path, { json, ...init } = {}) => runtime.raw(path, { ...init, ...(json === undefined ? {} : { body: JSON.stringify(json), headers: { 'Content-Type': 'application/json', ...init.headers } }) });
  try {
    const owner = async (path, body, method = body === undefined ? 'GET' : 'POST', headers) => {
      const response = await runtime.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers });
      return { status: response.status, body: response.status === 204 ? null : await response.json() };
    };
    const grant = (action, namespace, extra = {}) => {
      const iat = Math.floor(Date.now() / 1000);
      const input = `${json64({ alg: 'ES256', typ: 'rer-import-grant+jwt', kid })}.${json64({ v: 1, iss: issuer, aud: origin, installationId, email: operator, jti: randomUUID(), iat, exp: iat + 300, action, ...(namespace ? { namespace, maxBytes: 8 * 1024 * 1024, maxChunks: 128, maxRecords: 5000 } : {}), ...extra })}`;
      return `${input}.${sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
    };
    const door = async (action, source, body, approval = {}) => {
      const response = await nativeRequest(`/api/rer/import/${action}`, { method: 'POST', json: body, headers: { Authorization: `Bearer ${grant(action, source, approval)}` } });
      return { status: response.status, body: await response.json() };
    };
    const importWork = async () => ({ ...work });
    const publication = '/api/app/statuspage-import/publication';
    const beforeRebuild = async (action, operation) => {
      await eventually(importWork, work => work.builds === work.finished, 'earlier import builds settle');
      const before = await importWork();
      rebuildHeld = new Promise(resolve => { releaseRebuild = resolve; });
      let pending, answered, revision;
      await t.test(`${action} answers before rebuilding the public page`, async () => {
        try {
          pending = operation();
          answered = await Promise.race([pending.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 10_000))]);
          assert.equal(answered, true, `${action} answers while its public snapshot rebuild is held`);
          const during = await eventually(importWork, work => work.builds > before.builds, `${action} schedules a rebuild`);
          assert.equal(during.finished, before.finished, `${action} answers before the rebuild finishes`);
          const status = await owner(publication);
          assert.equal(status.status, 200);
          assert.equal(status.body.published, false, `${action} is still unpublished while the public build is held`);
          revision = status.body.revision;
        } finally { failBuild = answered === true; releaseRebuild(); rebuildHeld = undefined; await pending; }
      });
      await eventually(importWork, work => work.builds === work.finished, 'failed background rebuild settles');
      await runtime.tick(Date.now());
      if (revision !== undefined) {
        assert.equal((await owner(`${publication}?revision=${revision}`)).body.published, true, `${action} is published after the scheduled recovery`);
      }
      if (answered) t.diagnostic(`PROBE move-in deadline: ${action} answered with the rebuild held; injected background failure recovered through native scheduled retry`);
    };
    const snapshot = async () => {
      const rows = await Promise.all([owner('/api/app/components'), incidentSnapshot(owner), owner('/api/app/maintenance'), owner('/api/app/subscribers')]);
      return { components: rows[0].body.components, incidents: rows[1], maintenance: rows[2].body.maintenance, subscribers: rows[3].body.subscribers };
    };
    const cutover = async () => {
      const response = await nativeRequest('/api/rer/cutover-status', { method: 'POST', json: { since: new Date(0).toISOString() }, headers: { Authorization: `Bearer ${grant('cutover-status')}` } });
      assert.equal(response.status, 200, await response.clone().text()); return response.json();
    };
    const moveIn = moveInDoor((path, body, headers) => owner(path, body, undefined, headers));
    const source = { source: 'sorry', pageId: 'synthpage01', publicAccessAcknowledged: true };
    const preview = async files => { const result = await moveIn.preview({ ...source, files }); assert.equal(result.status, 200, JSON.stringify(result.body)); return result.body; };
    const apply = async files => {
      const review = await preview(files), result = await moveIn.apply(review);
      assert.equal(result.status, 200, JSON.stringify(result.body)); assert.equal(result.body.job.state, 'completed'); return result.body;
    };
    const undo = async imported => { const result = await moveIn.undo(imported.door); assert.equal(result.status, 200, JSON.stringify(result.body)); assert.equal(result.body.job.state, 'undone'); return result.body; };
    const repeat = async (files, imported) => {
      const aliases = await publicAliasInventory(runtime), records = await importedRecordInventory(runtime), notifications = await notificationInventory(runtime);
      const reviewed = await preview(files);
      assert.equal(reviewed.report.state, 'already imported');
      const result = await moveIn.apply(reviewed);
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(result.body.job.id, imported.job.id);
      assert.deepEqual(await importedRecordInventory(runtime), records, 'Sorry repeat preserves complete records and children');
      assert.deepEqual(await publicAliasInventory(runtime), aliases, 'Sorry repeat preserves the complete public alias inventory and redirects');
      assert.deepEqual(await notificationInventory(runtime), notifications, 'Sorry repeat preserves all notification work and captured transports');
      await runtime.tick(Date.now());
      assert.deepEqual(await notificationInventory(runtime), notifications, 'Sorry repeat remains silent through native scheduled processing');
      assert.deepEqual(await importedRecordInventory(runtime), records);
      t.diagnostic('PROBE MOVE-003 1 sorry: repeat saved review and apply, then native scheduled tick -> already imported, same complete records, aliases and notification inventory');
    };
    await sorryReceiptFlow(async files => {
      const reviewed = await moveIn.preview({ ...source, files });
      assert.equal(reviewed.status, 200, `every .json file of a fresh capture folder is accepted: ${JSON.stringify(reviewed.body)}`);
    });
    const initial = await snapshot(), quiet = await notificationActivity(runtime);
    const publicFiles = fixture('sorry', 'public');
    await preview(publicFiles); assert.deepEqual(await snapshot(), initial, 'public saved-response review writes nothing');
    assert.equal((await moveIn.preview({ ...source, files: publicFiles.filter(file => file.name !== 'sorry-notice-100.json') })).status, 400, 'incomplete source history is refused');
    const publicImport = await apply(publicFiles);
    const verification = await owner(`/api/app/statuspage-import/jobs/${publicImport.job.id}/verification`);
    assert.equal(verification.status, 200);
    assert.equal(verification.body.unexplainedDifferences, 0);
    assert.deepEqual(verification.body.manifests.rows.source, verification.body.manifests.rows.target);
    assert.deepEqual(verification.body.manifests.provenance.source, verification.body.manifests.provenance.target);
    assert.equal((await nativeRequest(`/api/app/statuspage-import/jobs/${publicImport.job.id}/verification`)).status, 401, 'receipt evidence requires the current owner session');
    const publicIncident = (await snapshot()).incidents[0];
    const sourceNotice = JSON.parse(publicFiles.find(file => file.name === 'sorry-notice-100.json').text).notice;
    assert.deepEqual(publicIncident.updates.map(row => Date.parse(row.publishedAt)).sort(), sourceNotice.updates.map(row => Date.parse(row.created_at)).sort());
    for (const path of ['/notices/100', '/notices/synthetic-delayed-invoice-processing']) {
      const response = await fetch(publicOrigin + path, { redirect: 'manual' }); assert.equal(response.status, 301);
      assert.equal(response.headers.get('location'), `/incidents/${publicIncident.reference}`);
      assert.equal((await fetch(publicOrigin + response.headers.get('location'))).status, 200);
    }
    const history = await fetch(publicOrigin + '/history/2025/april', { redirect: 'manual' }); assert.equal(history.status, 301); assert.equal(history.headers.get('location'), '/history/');
    const monthNotice = await fetch(publicOrigin + '/history/2025/april/synthetic-delayed-invoice-processing', { redirect: 'manual' });
    assert.equal(monthNotice.status, 301); assert.equal(monthNotice.headers.get('location'), `/incidents/${publicIncident.reference}`);
    // Links in Sorry's mail and pages with no record here (a notice posted on Sorry after the move, its subscribe and
    // manage pages) answer with the moved page and its Subscribe form, not a 404.
    for (const path of ['/notices/zq0ab12cd34ef56g-we-have-moved', '/history/2026/december/zq0ab12cd34ef56g-we-have-moved', '/subscriber/email/new', '/audience/sign_in']) {
      const moved = await fetch(publicOrigin + path, { redirect: 'manual' }), page = await moved.text();
      assert.equal(moved.status, 200, path); assert.match(page, /action="\/subscribe"/, path);
      assert.doesNotMatch(page, /still get updates/, 'a page moved without its subscribers never tells anyone they are still subscribed');
    }
    assert.equal((await apply(publicFiles)).job.id, publicImport.job.id);
    await repeat(publicFiles, publicImport);
    await undo(publicImport); assert.deepEqual(await snapshot(), initial);
    assert.equal((await fetch(publicOrigin + '/notices/100', { redirect: 'manual' })).status, 404);
    assert.equal((await fetch(publicOrigin + '/subscriber/email/new', { redirect: 'manual' })).status, 404, 'the moved page goes with an undone Sorry import');
    const authenticatedFiles = fixture('sorry', 'authenticated');
    const held = await apply(authenticatedFiles), moved = await snapshot();
    assert.ok(moved.subscribers.length && moved.subscribers.every(row => row.state === 'active'), 'enabled Sorry email subscribers arrive subscribed');
    assert.equal(held.report.cutover.subscribers, moved.subscribers.length);
    const channels = Object.fromEntries(held.report.subscriberChannels.map(row => [row.channel, row]));
    assert.equal(channels.Email.carried, moved.subscribers.length, 'the report counts every carried email subscriber');
    for (const name of Object.keys(channels).filter(name => name !== 'Email')) assert.ok(channels[name].notCarried > 0 && channels[name].carried === 0, `${name} is counted as not carried`);
    assert.ok(channels['SMS / phone'] && channels.Slack, 'every channel the export had is counted');
    assert.ok(moved.maintenance.every(row => row.notices.length === 0), 'old maintenance sends no new notice');
    const landing = await (await fetch(publicOrigin + '/subscriber/email/new', { redirect: 'manual' })).text();
    assert.match(landing, /still get updates/, 'Sorry\'s old subscriber links say carried subscribers are still subscribed');
    assert.doesNotMatch(landing, /ended/, 'nobody is told their updates ended');
    const status = await cutover();
    assert.equal(status.subscribers.active, moved.subscribers.length);
    assert.deepEqual(status.old_addresses.sample, held.report.cutover.rows.map(({ path, target }) => ({ path, target })).sort((a, b) => a.path.localeCompare(b.path)));
    assert.ok(!JSON.stringify(status).includes(moved.subscribers[0].destination), 'Business cutover status reveals counts, never destinations');
    await assertNoNewNotifications(runtime, quiet);
    await repeat(authenticatedFiles, held);
    assert.equal((await owner(`/api/app/statuspage-import/jobs/${held.job.id}/send-invitations`, {})).status, 404, 'carried subscribers have no invitation to send');
    assert.equal((await door('uploads', 'sorry', {})).status, 404, 'the Business door requires owner opt-in');
    assert.equal((await owner('/api/app/import-door/settings', { enabled: true }, 'PUT')).status, 200);
    const upload = async (namespace, files, name) => {
      const bytes = Buffer.from(JSON.stringify({ source: namespace, files, ...(namespace === 'sorry' ? { pageId: source.pageId, publicAccessAcknowledged: true } : {}) }));
      let uploadId;
      for (let offset = 0, index = 0; offset < bytes.length; offset += 65536, index++) {
        const chunk = bytes.subarray(offset, offset + 65536);
        const result = await door('uploads', namespace, { ...(uploadId ? { uploadId } : {}), name, bundleSha256: hash(bytes), totalBytes: bytes.length, totalChunks: Math.ceil(bytes.length / 65536), index, chunkSha256: hash(chunk), base64: chunk.toString('base64') });
        assert.equal(result.status, 200, JSON.stringify(result.body)); uploadId = result.body.uploadId;
      }
      return uploadId;
    };
    const saved = await upload('sorry', authenticatedFiles, 'sorry-final.json');
    const archive = await door('archive', 'sorry', { uploadId: saved, tool: 'sorry', takenAt: new Date().toISOString() }); assert.equal(archive.status, 200, JSON.stringify(archive.body));
    const restored = await door('restore-check', 'sorry', { archiveId: archive.body.archiveId }); assert.equal(restored.status, 200, JSON.stringify(restored.body));
    assert.deepEqual(restored.body.counts, archive.body.counts); assert.deepEqual(restored.body.rejected, []);
    assert.deepEqual(await snapshot(), moved, 'archive restore-check never writes native records');
    const subscriber = moved.subscribers[0]; assert.ok(await custodyHolds(runtime, subscriber.destination));
    assert.equal((await owner(`/api/app/subscribers/${subscriber.id}`, undefined, 'DELETE')).status, 204);
    assert.equal(await custodyHolds(runtime, subscriber.destination), false);
    const erasedArchive = await door('restore-check', 'sorry', { archiveId: archive.body.archiveId }); assert.equal(erasedArchive.status, 410);
    await undo(held);

    await runtime.restart({ bindings: { MAIL_RELAY_URL: 'https://carry.example.test/api/managed-mail/send', MAIL_API_KEY: mailKey } });
    // A retained Business approval can catch up a large source within its scope.
    // The whole reviewed source is compared through native routes after each step.
    const files = fixture('statuspage', 'small');
    const incidentFile = files.find(file => file.name === 'incidents.json');
    const seed = JSON.parse(incidentFile.text)[0];
    const incidents = Array.from({ length: 60 }, (_, index) => {
      const id = `business${index}`;
      return { ...structuredClone(seed), id, shortlink: `https://stspg.io/${id}`, name: `Business history ${index}`, incident_updates: seed.incident_updates.map((row, ordinal) => ({ ...row, id: `${id}u${ordinal}`, incident_id: id })) };
    });
    incidentFile.text = JSON.stringify(incidents);
    const baseline = await snapshot();
    const plan = async (exportFiles, extra = {}) => door('plan', 'statuspage', { uploadId: await upload('statuspage', exportFiles, 'statuspage-history.json'), ...(extra.catchup ? { catchup: true } : {}) }, extra);
    const run = async (action, planned, approval = {}, namespace = 'statuspage') => {
      let result;
      for (let batch = 0; batch < 100; batch++) {
        result = await door(action, namespace, { planId: planned.planId, ...(action === 'apply' ? { reviewedFingerprint: planned.fingerprint } : {}) }, approval);
        assert.equal(result.status, 200, JSON.stringify(result.body));
        if (['completed', 'undone'].includes(result.body.job?.state)) return result.body;
      }
      assert.fail(`${action} did not finish`);
    };
    const preparing = (await importWork()).prepares;
    const reviewed = await plan(files); assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
    assert.ok(reviewed.body.subscriberChannels.some(row => row.channel === 'Email' && row.carried > 0), 'Business reads subscriber counts by channel from its dry run');
    const prepared = (await importWork()).prepares;
    assert.equal(prepared, preparing + 1, 'the first Business plan prepares its bundle once');
    const repeated = await plan(files);
    assert.equal(reviewed.body.created, true, 'the first plan request creates the plan');
    assert.equal(repeated.body.created, false, 'an unchanged upload creates no second plan');
    assert.deepEqual({ ...repeated, body: { ...repeated.body, created: true } }, reviewed, 'an unchanged upload returns its complete retained plan');
    await t.test('unchanged Business plan skips preparation', () => assert.equal(work.prepares, prepared, 'a second unchanged Business plan does not prepare again'));
    t.diagnostic(`PROBE move-in deadline: first/unchanged Business plans prepare ${prepared - preparing}/${work.prepares - prepared} times`);
    assert.deepEqual(await snapshot(), baseline, 'Business planning writes nothing native');
    const approval = { fingerprint: reviewed.body.fingerprint, approvalRecordId: randomUUID(), approvedAt: new Date().toISOString() };
    assert.equal((await door('apply', 'statuspage', { planId: reviewed.body.planId, reviewedFingerprint: 'unreviewed' }, approval)).status, 403);
    assert.equal(carries.length, 0, 'planning and declining an unreviewed apply send no subscriber carry');
    // Recheck the Business policy between committing the native import and
    // reading the first batch of addresses for the relay.
    beforeBusinessCarry = async () => {
      assert.equal((await owner('/api/app/import-door/settings', { enabled: false }, 'PUT')).status, 200);
    };
    let closed;
    for (let batch = 0; batch < 100; batch++) {
      closed = await door('apply', 'statuspage', { planId: reviewed.body.planId, reviewedFingerprint: reviewed.body.fingerprint }, approval);
      if (closed.status !== 200 || !['queued', 'applying'].includes(closed.body.job?.state)) break;
    }
    assert.equal(carries.length, 0, 'a disabled Business door cannot begin the relay carry');
    assert.equal(closed.status, 403);
    beforeBusinessCarry = undefined;
    assert.equal((await owner('/api/app/import-door/settings', { enabled: true }, 'PUT')).status, 200);
    // The import kit distinguishes an erasure that overtakes a request from a
    // disabled grant. Record the unrelated erasure checkpoint at the same seam.
    beforeBusinessCarry = () => runtime.db.prepare(`INSERT INTO ik_d1_erasure_journal
      (id,destination,recorded_at,records_erased,jobs_retired,streams_retired,stores_json)
      VALUES(?,'lamp',?,0,0,0,'[]')`).bind(randomUUID(), new Date().toISOString()).run();
    const erasedDuringCarry = await door('apply', 'statuspage', { planId: reviewed.body.planId, reviewedFingerprint: reviewed.body.fingerprint }, approval);
    assert.equal(erasedDuringCarry.status, 410);
    assert.equal(erasedDuringCarry.body.error, 'erased_during_request');
    assert.equal(carries.length, 0);
    beforeBusinessCarry = undefined;
    const firstBusiness = await run('apply', reviewed.body, approval);
    const receipt = (await moveIn.read(firstBusiness.job.id)).body.report.subscriberCarry;
    assert.equal(receipt.remaining, 0);
    assert.deepEqual(firstBusiness.subscriberCarry, receipt, 'Business receives the same subscriber carry outcome as the owner');
    const repeatedApply = await run('apply', reviewed.body, approval);
    assert.deepEqual(repeatedApply.subscriberCarry, receipt, 'a repeated Business apply preserves the receipt');
    const businessJob = (await owner('/api/app/statuspage-import/jobs')).body.jobs.find(row => row.id === firstBusiness.job.id);
    assert.equal(businessJob.approver, operator); assert.equal(businessJob.approvedAt, approval.approvedAt);
    assert.match(businessJob.approvalCaption, /approved via Business/);
    assert.ok(businessJob.planId && businessJob.fingerprint, 'Business import history carries the owner undo action');
    assert.ok((await owner('/api/app/audit-log?action=import-approved')).body.entries.some(row => row.entityId === reviewed.body.planId && Date.parse(row.createdAt) >= Date.parse(approval.approvedAt)));
    const imported = await snapshot(), original = imported.incidents.find(row => row.title === incidents[1].name);
    assert.equal(imported.incidents.length, baseline.incidents.length + incidents.length, 'the complete imported history includes all 60 source incidents across visible pages');
    const broughtIn = imported.subscribers.filter(row => !baseline.subscribers.some(before => before.id === row.id));
    assert.ok(broughtIn.length && broughtIn.every(row => row.state === 'active'), 'a Business import brings subscribers across subscribed');
    assert.deepEqual(carries.map(call => ({ ...call, emails: call.emails.toSorted() })),
      [{ list: 'updates', source: 'statuspage', emails: broughtIn.map(row => row.destination).toSorted() }]);
    assert.equal(receipt.counts.carried, broughtIn.length, 'the Business receipt counts every subscriber the relay accepted');
    assert.equal((await door('reconcile', 'statuspage', { planId: reviewed.body.planId })).body.ok, true);
    const changedFiles = structuredClone(files), changedRows = structuredClone(incidents);
    changedRows[1].name += ' corrected at source';
    const addition = structuredClone(incidents[0]); addition.id = 'business-added'; addition.name = 'New source incident'; addition.shortlink = 'https://stspg.io/business-added';
    addition.incident_updates = addition.incident_updates.map((row, ordinal) => ({ ...row, id: `${addition.id}u${ordinal}`, incident_id: addition.id })); changedRows.push(addition);
    changedFiles.find(file => file.name === 'incidents.json').text = JSON.stringify(changedRows);
    const standing = { catchup: 'bounded', approvalRecordId: randomUUID(), approvedAt: new Date().toISOString() };
    const beforeChanged = (await importWork()).prepares;
    const caught = await plan(changedFiles, standing); assert.equal(caught.status, 200, JSON.stringify(caught.body));
    assert.equal((await importWork()).prepares, beforeChanged + 1, 'changed upload bytes prepare a fresh plan');
    t.diagnostic(`PROBE move-in deadline: changed Business bundle prepares ${work.prepares - beforeChanged} time`);
    assert.deepEqual(await snapshot(), imported, 'catch-up review writes nothing');
    await beforeRebuild('apply', () => run('apply', caught.body, { ...standing, fingerprint: caught.body.fingerprint }));
    await eventually(() => runtime.publicText(`/incidents/${original.reference}`), html => html.includes(changedRows[1].name), 'the changed public incident converges after apply');
    const updated = await snapshot();
    assert.equal(carries.length, 1, 'an incident-only catch-up does not carry the subscriber list again');
    assert.ok(updated.incidents.some(row => row.id === original.id && row.reference === original.reference && row.title === changedRows[1].name));
    assert.equal(updated.incidents.filter(row => row.title === addition.name).length, 1);
    assert.equal((await door('reconcile', 'statuspage', { planId: caught.body.planId })).body.ok, true);
    assert.equal((await door('undo', 'statuspage', { planId: reviewed.body.planId })).status, 409, 'undo begins with the newest catch-up');
    await beforeRebuild('undo', () => run('undo', caught.body));
    await eventually(() => runtime.publicText(`/incidents/${original.reference}`), html => html.includes(incidents[1].name) && !html.includes(changedRows[1].name), 'the original public incident converges after undo');
    assert.deepEqual(await snapshot(), imported, 'catch-up undo restores the original native documents');
    const over = structuredClone(changedFiles), overRows = JSON.parse(over.find(file => file.name === 'incidents.json').text);
    for (const row of overRows.slice(2, 6)) row.name += ' additional source edit';
    over.find(file => file.name === 'incidents.json').text = JSON.stringify(overRows);
    assert.equal((await plan(over, standing)).status, 409, 'larger changes need a new proposal');
    assert.equal((await owner(`/api/app/incidents/${original.id}`, { reason: 'Owner edit after import' }, 'DELETE')).status, 200);
    const editedEvidence = await owner(`/api/app/statuspage-import/jobs/${firstBusiness.job.id}/verification`);
    assert.equal(editedEvidence.status, 200);
    assert.ok(editedEvidence.body.unexplainedDifferences > 0, 'receipt evidence detects a native record removed through its real owner door');
    assert.equal((await plan(changedFiles, standing)).status, 409, 'standing approval cannot replace an owner edit');
    await run('undo', reviewed.body);
    await runtime.restart();
    const localFiles = [{ name: 'subscribers.csv', text: 'email\nbusiness-reader@example.test\n' }];
    const localPlan = await door('plan', 'csv', { uploadId: await upload('csv', localFiles, 'subscribers.json') });
    assert.equal(localPlan.status, 200);
    const localApproval = { fingerprint: localPlan.body.fingerprint, approvalRecordId: randomUUID(), approvedAt: new Date().toISOString() };
    const localApply = await run('apply', localPlan.body, localApproval, 'csv');
    assert.match(localApply.subscriberCarry.message, /no mail relay was configured/i);
    assert.deepEqual(localApply.subscriberCarry, (await moveIn.read(localApply.job.id)).body.report.subscriberCarry);
    assert.deepEqual((await run('apply', localPlan.body, localApproval, 'csv')).subscriberCarry, localApply.subscriberCarry);
    assert.equal(carries.length, 1, 'a Business move with no configured relay stays local');

    const token = grant('uploads', 'statuspage');
    assert.equal((await owner('/api/app/import-door/settings', { enabled: true, revokedKids: [kid] }, 'PUT')).status, 200);
    const revoked = await nativeRequest('/api/rer/import/uploads', { method: 'POST', json: {}, headers: { Authorization: `Bearer ${token}` } }); assert.equal(revoked.status, 403);
    assert.equal((await owner('/api/app/import-door/settings', { enabled: false }, 'PUT')).status, 200);
    assert.equal((await door('uploads', 'statuspage', {})).status, 404, 'owner disable removes the Business import door');
    const revokedRead = await nativeRequest('/api/rer/cutover-status', { method: 'POST', json: { since: new Date(0).toISOString() }, headers: { Authorization: `Bearer ${grant('cutover-status')}` } });
    assert.equal(revokedRead.status, 403, 'revoked Business authority cannot read cutover state');
  } finally { await runtime.close(); }
});

test('MOVE-001 — Business reads a public Sorry page through Lamp, keylessly, and the door plans what it answers', { timeout: 300_000 }, async () => {
  const fixtureFiles = ['sorry-status.json', 'sorry-components.json', 'sorry-notices.json', 'sorry-notice-100.json', 'sorry-notice-101.json'];
  const flow = await sorryCaptureFlow();
  const { runtime, seen } = flow;
  try {
    await flow.refused('no bearer', 401, 'grant_required', () => flow.capture({}, null));
    await flow.refused('another action', 403, 'invalid_grant', () => flow.capture({}, flow.grant('cutover-status')));
    await flow.refused('imports off', 404, 'import_door_off', () => flow.capture());
    await flow.refused('a GET', 405, 'method_not_allowed', () => runtime.raw('/api/rer/source-capture'));
    assert.deepEqual(seen, [], 'the refusals never reach Sorry');
    await flow.setImports(true);
    await flow.refused('a body that is not a bare Sorry origin', 400, 'invalid_capture', () => flow.capture({ publicUrl: `${flow.origin}/status` }));
    await flow.refused('maxBytes of zero', 400, 'invalid_capture', () => flow.capture({ maxBytes: 0 }));
    await flow.refused('over maxBytes', 413, 'capture_too_large', () => flow.capture({ maxBytes: 1000 }));
    flow.mode = 'private'; await flow.refused('a private page', 409, 'source_restricted', () => flow.capture());
    flow.mode = 'redirect'; await flow.refused('a redirect', 422, 'source_invalid', () => flow.capture());
    flow.mode = 'down'; await flow.refused('an unreachable page', 502, 'source_unreachable', () => flow.capture());
    assert.ok(!seen.some(request => request.origin !== flow.origin), 'no redirect was followed');
    seen.length = 0; flow.mode = 'ok';

    const before = await flow.rows();
    const response = await flow.capture();
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(response.headers.get('content-type'), 'application/json');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const text = await response.text(), bundle = JSON.parse(text);
    assert.deepEqual(Object.keys(bundle), ['source', 'publicUrl', 'publicAccessAcknowledged', 'files']);
    assert.deepEqual([bundle.source, bundle.publicUrl, bundle.publicAccessAcknowledged], ['sorry', flow.origin, true]);
    assert.deepEqual(bundle.files.map(file => file.name).sort(), [...fixtureFiles].sort());
    assert.ok(bundle.files.every(file => file.text === flow.page(file.name)), 'the bytes are Sorry\'s own');
    assert.ok(seen.length === fixtureFiles.length && seen.every(request => request.method === 'GET' && request.origin === flow.origin && !request.authorization && !request.search), 'fixed-path GETs on the selected origin, without credentials');
    assert.deepEqual(await flow.rows(), before, 'a capture writes nothing');

    // The door plans exactly what Move in would plan from the same page.
    const reference = await flow.door('plan', { uploadId: await flow.upload(Buffer.from(JSON.stringify({ source: 'sorry', publicUrl: flow.origin, publicAccessAcknowledged: true, files: fixtureFiles.map(name => ({ name, text: flow.page(name) })) }))) });
    assert.equal(reference.status, 200, JSON.stringify(reference.body));
    assert.equal((await flow.door('undo', { planId: reference.body.planId })).status, 200);
    const planned = await flow.door('plan', { uploadId: await flow.upload(Buffer.from(text)) });
    assert.equal(planned.status, 200, JSON.stringify(planned.body));
    assert.deepEqual(planned.body.rejected, []);
    assert.deepEqual(planned.body.counts, reference.body.counts, 'the same source records as the fixture page');
  } finally { await runtime.close(); }

  // Managed hosting reads it too: this keyless public read is not the outbound connection Managed lacks.
  const managed = await sorryCaptureFlow({ extraBindings: { MAIL_PROVIDER: 'rer', MAIL_FROM: 'synthetic-lamp-sender@example.test', MAIL_API_KEY: 'synthetic-lamp-managed-1', MAIL_RELAY_URL: 'https://relay.example.test/api/managed-mail/send' } });
  try {
    await managed.setImports(true);
    const response = await managed.capture();
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal((await response.json()).files.length, fixtureFiles.length);
  } finally { await managed.runtime.close(); }
});

test('MAINT-015 — Sorry maintenance labels use authored source states and keep missing states neutral', { timeout: 120_000 }, async t => {
  const runtime = await openStatusJourney();
  try {
    const api = async (path, body, headers, method = body === undefined ? 'GET' : 'POST') => {
      const response = await runtime.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers });
      return { status: response.status, body: response.status === 204 ? null : await response.json() };
    };
    const moveIn = moveInDoor(api);
    const files = fixture('sorry', 'authenticated');
    const detail = files.find(file => file.name === 'sorry-notice-101.json');
    const window = JSON.parse(detail.text).response;
    window.updates.unshift({
      id: 1009, state: 'scheduled', content: 'Database work is scheduled for tomorrow.',
      created_at: '2025-04-01T10:00:00.000Z', updated_at: '2025-04-01T10:00:00.000Z',
    });
    // Management exports can omit authored lifecycle; the window's inferred
    // timing must not turn that message into an invented authored status.
    window.updates.splice(1, 0, {
      id: 1008, content: 'We will post another update when work starts.',
      created_at: '2025-04-01T11:00:00.000Z', updated_at: '2025-04-01T11:00:00.000Z',
    });
    detail.text = JSON.stringify({ response: window });
    const notices = files.find(file => file.name === 'sorry-notices.json');
    const list = JSON.parse(notices.text);
    list.response = list.response.map(row => row.id === window.id ? window : row);
    notices.text = JSON.stringify(list);
    const quiet = await notificationActivity(runtime);
    const review = await moveIn.preview({ source: 'sorry', files, pageId: 'synthpage01', publicAccessAcknowledged: true });
    assert.equal(review.status, 200, JSON.stringify(review.body));
    const result = await moveIn.apply(review.body);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const windows = (await api('/api/app/maintenance')).body.maintenance;
    const imported = windows.find(row => row.title === window.subject);
    assert.ok(imported);
    assert.equal(imported.importedUpdates.length, window.updates.length);
    assert.equal(imported.notices.length, 0);
    const labels = ['Scheduled', 'Imported update', 'In progress', 'Completed'];
    for (const path of ['/maintenance/' + imported.reference, '/history/2025-04']) {
      const html = await runtime.visible(path, window.updates[0].content);
      for (const [index, label] of labels.entries()) {
        const article = html.match(/<article class="update maintenance-notice">[\s\S]*?<\/article>/gu).find(part => part.includes(window.updates[index].content));
        assert.ok(article, path + ' keeps every complete message');
        assert.ok(article.includes('<strong>' + label + '</strong>'), path + ' gives the source message its own label ' + label);
      }
    }
    await assertNoNewNotifications(runtime, quiet);
    t.diagnostic('PROBE MAINT-015: Sorry scheduled/underway/complete labels and a neutral state-less management message survive silent import and both public history doors');
  } finally { await runtime.close(); }
});

test('UPTIME-012 MOVE-001 — a Sorry history moved in counts toward the page\'s all-time record, shown once, an open incident up to now', { timeout: 120_000 }, async () => {
  const runtime = await openStatusJourney({ workerEntry: 'tests/e2e/helpers/clocked-status-journey.worker.ts' });
  try {
    const api = async (path, body, headers, method = body === undefined ? 'GET' : 'POST') => {
      const response = await runtime.request(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }), headers });
      return { status: response.status, body: response.status === 204 ? null : await response.json() };
    };
    const files = fixture('sorry', 'authenticated');
    // Billing API's only incident is still open: it began when the component was created and is degraded since.
    const detail = files.find(file => file.name === 'sorry-notice-100.json');
    const notice = JSON.parse(detail.text).response;
    Object.assign(notice, { state: 'investigating', timeline_state: 'present', ended_at: null, updates: notice.updates.filter(update => update.state !== 'resolved') });
    detail.text = JSON.stringify({ response: notice });
    const list = files.find(file => file.name === 'sorry-notices.json');
    list.text = JSON.stringify({ ...JSON.parse(list.text), response: JSON.parse(list.text).response.map(row => row.id === notice.id ? notice : row) });
    const moveIn = moveInDoor(api);
    const review = await moveIn.preview({ source: 'sorry', files, pageId: 'synthpage01', publicAccessAcknowledged: true });
    assert.equal(review.status, 200, JSON.stringify(review.body));
    assert.equal((await moveIn.apply(review.body)).status, 200);
    const html = await runtime.visible('/', 'All time');
    const bar = (page, subject) => page.match(new RegExp(`<div class="reliability-marks" role="list" aria-label="All-time record for ${subject}" data-mark-bar>([\\s\\S]*?)</div><p class="bar-ends">([\\s\\S]*?)</p>`, 'u'));
    // "Apr 2025: 50.00% up", before any notices ("; 1 notice: ...").
    const up = label => Number(label.split('; ')[0].match(/: ([\d.]+)% up$/u)?.[1] ?? 100);
    const [, marks, figure] = bar(html, 'every service') ?? assert.fail('the page shows its all-time record');
    // Degraded performance counts half a downtime minute per minute, from the start of the record to now.
    assert.match(figure, /50\.00%/u, 'the open incident has counted since it began');
    assert.match(figure, /since Apr 2025/u);
    const labels = [...marks.matchAll(/aria-label="([^"]+)"/gu)].map(match => match[1]);
    assert.match(labels[0], /^Apr 2025: 50\.00% up; 1 notice: /u);
    assert.ok(labels.length > 1 && labels.every(label => up(label) < 100), 'every month since the incident began carries its lost time');
    assert.ok(labels.every(label => /; 1 notice: /u.test(label)), 'every mark names the open notice that cost it time');
    for (const subject of ['Billing API', 'the Customer services group']) {
      assert.equal(bar(html, subject), null, `${subject}: an identical all-time record is not repeated`);
    }
    const initial = await runtime.publicResponse('/');
    const version = initial.headers.get('x-lamp-snapshot-version');
    await eventually(() => runtime.db.prepare('SELECT requested_revision, completed_revision FROM public_snapshot_work').first(),
      row => row.requested_revision === row.completed_revision, 'the initial publication settled');
    const nextTick = Date.parse(initial.headers.get('x-lamp-snapshot-generated-at')) + 20 * 60_000;
    await runtime.json('/test/clock', 'PUT', { now: nextTick }, 204);
    await runtime.tick(nextTick);
    const response = await runtime.publicResponse('/');
    assert.equal(response.status, 200);
    assert.notEqual(response.headers.get('x-lamp-snapshot-version'), version);
    const refreshed = await response.text();
    assert.match(bar(refreshed, 'every service')[2], /50\.00%/u, 'the open incident keeps counting after Cron refreshes the stored page');
    assert.ok(Date.parse(response.headers.get('x-lamp-snapshot-generated-at')) > Date.parse(initial.headers.get('x-lamp-snapshot-generated-at')), 'Cron republished the page at the later instant');
  } finally { await runtime.close(); }
});
