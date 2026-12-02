import assert from 'node:assert/strict';

const csv = text => [{ name: 'subscribers.csv', text }];

export async function csvMoveInFlow(flow, t) {
  const start = flow.calls.length;
  const unsupported = await flow.door.preview({ source: 'csv', files: csv('email,components\nreader@example.test,API\n') });
  assert.equal(unsupported.status, 400);
  assert.match(unsupported.body.error, /component choices/);
  const plain = await flow.door.preview({ source: 'csv', files: csv('email\ncsv-reader@example.test\n') });
  assert.equal(plain.status, 200);
  assert.equal(plain.body.report.counts.subscriber.imported, 1);
  assert.equal(flow.calls.length, start, 'CSV previews never contact the relay');

  const { result, moved } = await flow.apply('csv', csv([
    '\ufeffemail,state',
    '"CSV-Reader@Example.test",active',
    'csv-reader@example.test,confirmed',
    'csv-conflict@example.test,subscribed',
    'csv-conflict@example.test,left',
    'csv-pending@example.test,pending',
    'invalid,active',
  ].join('\r\n')));
  assert.deepEqual(moved.map(row => row.destination), ['csv-reader@example.test']);
  assert.deepEqual(result.report.subscriberChannels, [{ channel: 'Email', read: 6, carried: 1, notCarried: 5 }]);
  const reasons = result.report.items.filter(row => row.outcome === 'skipped').map(row => row.reason);
  for (const reason of ['earlier in the file', 'Another row for this address', 'does not show a subscribed address', 'email address is invalid']) {
    assert.ok(reasons.some(row => row.includes(reason)), reason);
  }
  assert.deepEqual((await flow.report(result, t)).counts,
    { carried: 1, already_confirmed: 0, skipped_invalid: 0, skipped_left: 0, skipped_duplicate: 0 });
}
