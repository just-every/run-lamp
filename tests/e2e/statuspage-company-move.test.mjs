import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { checkCaptureFormats, packFirstUptimePeriods } from './helpers/statuspage-company-invalid.mjs';
import { openStatusJourney } from './helpers/status-journey.mjs';
import { importedRecordInventory, moveInDoor, notificationInventory } from '../helpers/import-notifications.mjs';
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
