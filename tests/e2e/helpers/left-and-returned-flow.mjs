import assert from 'node:assert/strict';
import { assertNoNewNotificationWork, undoNotificationInventory } from '../../helpers/import-notifications.mjs';

/** What each service's complete list looks like: how to name everybody in it, and how it marks somebody who left. */
const lists = {
  instatus: {
    file: 'instatus-subscribers.json', address: row => row.email, rows: body => body, withRows: (_body, rows) => rows,
    add: (rows, id, email) => [...rows, { id, email, phone: null, webhook: null, webhookEmail: null, confirmed: true, all: true, components: [] }],
    left: row => ({ ...row, unsubscribed: true }),
  },
  betterstack: {
    file: 'subscribers.json', address: row => row.attributes.email, rows: body => body.data, withRows: (body, data) => ({ ...body, data }),
    add: (rows, id, email) => [...rows, { ...structuredClone(rows[0]), id, attributes: { ...rows[0].attributes, email, status_page_resource_ids: [], created_at: '2026-02-01T00:00:00Z' } }],
    left: row => ({ ...row, attributes: { ...row.attributes, unsubscribed_at: '2026-02-01T00:00:00Z' } }),
  },
};

/** Between two imports somebody goes missing from the service's list, somebody is marked there as unsubscribed, and
 * somebody changes nothing. Later the first two subscribe there again, each under a new record. */
export async function leftAndReturnedFlow({ runtime, source, apply, moveIn, input }) {
  const list = lists[source], file = input.files.find(row => row.name === list.file), body = JSON.parse(file.text);
  const [gone, marked, stays] = ['gone', 'marked', 'stays'].map(name => `${name}@kund.example.com`);
  const capture = rows => ({ ...input, files: input.files.map(row => row === file ? { ...row, text: JSON.stringify(list.withRows(body, rows)) } : row) });
  const people = async () => (await runtime.db.prepare("SELECT destination,state FROM subscribers WHERE destination LIKE '%@kund.example.com' ORDER BY destination").all()).results.map(row => [row.destination, row.state]);
  const kept = list.rows(body);
  const everybody = [[gone, '9001'], [marked, '9002'], [stays, '9003']].reduce((rows, [email, id]) => list.add(rows, id, email), kept);
  const before = await undoNotificationInventory(runtime), done = [];
  const bring = async rows => { const { review, result } = await apply(capture(rows)); done.unshift(result.door); return review.report.items.filter(item => item.kind === 'subscriber'); };

  await bring(everybody);
  assert.deepEqual(await people(), [[gone, 'active'], [marked, 'active'], [stays, 'active']]);
  const withoutTwo = everybody.filter(row => list.address(row) !== gone).map(row => list.address(row) === marked ? list.left(row) : row);
  const said = await bring(withoutTwo);
  assert.deepEqual(said.filter(item => item.subscriberState === 'deactivated').map(item => item.sourceId).toSorted(), ['9001', '9002'], 'the dry run names both who left');
  assert.deepEqual(await people(), [[gone, 'deactivated'], [marked, 'deactivated'], [stays, 'active']], `${source}: whoever left there hears nothing more from Lamp`);
  await bring([[gone, '9011'], [marked, '9012']].reduce((rows, [email, id]) => list.add(rows, id, email), withoutTwo));
  assert.deepEqual(await people(), [[gone, 'active'], [marked, 'active'], [stays, 'active']], `${source}: whoever subscribed there again is subscribed here again, once`);
  await assertNoNewNotificationWork(runtime, before, `${source} leaving and returning`);
  for (const door of done) assert.equal((await moveIn.undo(door)).status, 200);
  assert.deepEqual(await people(), []);
}
