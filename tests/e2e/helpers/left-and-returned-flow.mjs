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
  // Whoever stopped stays stopped for every service, so each service has its own people.
  const home = `${source}.example.com`;
  const [gone, marked, stays] = ['gone', 'marked', 'stays'].map(name => `${name}@${home}`);
  const capture = rows => ({ ...input, files: input.files.map(row => row === file ? { ...row, text: JSON.stringify(list.withRows(body, rows)) } : row) });
  const people = async () => (await runtime.db.prepare("SELECT destination,state FROM subscribers WHERE destination LIKE '%@'||? ORDER BY destination").bind(home).all()).results.map(row => [row.destination, row.state]);
  const kept = list.rows(body);
  const everybody = [[gone, '9001'], [marked, '9002'], [stays, '9003']].reduce((rows, [email, id]) => list.add(rows, id, email), kept);
  // Somebody who had left before the first import, and whom only a list saved earlier still names as subscribed.
  const [subscribed] = list.add([kept[0]], '9004', `early@${home}`).slice(-1);
  const before = await undoNotificationInventory(runtime), done = [];
  const bring = async rows => { const { review, result } = await apply(capture(rows)); done.unshift(result.door); differ = review.report.subscriberChanges; return review.report.items.filter(item => item.kind === 'subscriber'); };
  const ours = changes => Object.fromEntries(Object.entries(changes).map(([kind, rows]) => [kind, rows.filter(row => row.address.endsWith(`@${home}`))]));
  const nobody = { joined: [], left: [], leftHere: [], onlyHere: [] };
  let differ;

  await bring([...everybody, list.left(subscribed)]);
  assert.deepEqual(await people(), [[gone, 'active'], [marked, 'active'], [stays, 'active']]);
  const withoutTwo = everybody.filter(row => list.address(row) !== gone).map(row => list.address(row) === marked ? list.left(row) : row);
  const said = await bring(withoutTwo);
  assert.deepEqual(said.filter(item => item.subscriberState === 'deactivated').map(item => item.sourceId).toSorted(), ['9001', '9002'], 'the dry run names both who left');
  assert.deepEqual(ours(differ), { ...nobody, left: [{ address: gone }, { address: marked }] }, `${source}: the owner reads who left, by address`);
  assert.deepEqual(await people(), [[gone, 'deactivated'], [marked, 'deactivated'], [stays, 'active']], `${source}: whoever left there hears nothing more from Lamp`);
  const older = await bring([...everybody.toReversed(), subscribed]);
  assert.deepEqual(older.filter(item => ['9001', '9002', '9003', '9004'].includes(item.sourceId) && item.outcome === 'skipped' && /stays stopped/u.test(item.reason)).map(item => item.sourceId).toSorted(), ['9001', '9002', '9004'], 'the dry run of an older list names who stays stopped');
  assert.deepEqual(await people(), [[gone, 'deactivated'], [marked, 'deactivated'], [stays, 'active']], `${source}: a list saved before they left subscribes nobody again`);
  const returned = [[gone, '9011'], [marked, '9012']].reduce((rows, [email, id]) => list.add(rows, id, email), withoutTwo);
  await bring(returned);
  assert.deepEqual(await people(), [[gone, 'active'], [marked, 'active'], [stays, 'active']], `${source}: whoever subscribed there again is subscribed here again, once`);
  assert.deepEqual(ours(differ), { ...nobody, joined: [{ address: gone, note: 'came back' }, { address: marked, note: 'came back' }] });

  // Lamp's own changes since: one leaves here, one subscribes here. Only looked at, not imported.
  const { db } = runtime, itself = `itself@${home}`, late = `new@${home}`;
  const row = await db.prepare('SELECT * FROM subscribers WHERE destination=?').bind(stays).first(), added = { ...row, id: '01J0000000000000000000KUND', destination: itself, token_hash: 'own', selection_mode: 'selected' };
  const chosen = await db.prepare('SELECT id,name FROM components ORDER BY id LIMIT 1').first();
  await db.prepare("UPDATE subscribers SET state='deactivated',deactivation_reason='unsubscribed',deactivated_at=updated_at WHERE id=?").bind(row.id).run();
  await db.prepare(`INSERT INTO subscribers(${Object.keys(added)}) VALUES(${Object.keys(added).map(() => '?')})`).bind(...Object.values(added)).run();
  await db.prepare("INSERT INTO subscriber_components(id,subscriber_id,component_id,created_at,updated_at) VALUES('01J0000000000000000000CHSN',?,?,?,?)").bind(added.id, chosen.id, added.created_at, added.created_at).run();
  const looked = await moveIn.preview(capture(list.add(returned, '9020', late)));
  assert.equal(looked.status, 200, JSON.stringify(looked.body));
  assert.deepEqual(ours(looked.body.report.subscriberChanges), { joined: [{ address: late }], left: [],
    leftHere: [{ address: stays, note: 'unsubscribed' }], onlyHere: [{ address: itself, note: `subscribed in Lamp · only ${chosen.name}` }] }, `${source}: the owner reads who differs on both sides, and what they chose here`);
  const unchanged = await moveIn.preview(capture(returned));
  assert.deepEqual([unchanged.body.report.state, ours(unchanged.body.report.subscriberChanges)], ['already imported', { ...nobody,
    leftHere: [{ address: stays, note: 'unsubscribed' }], onlyHere: [{ address: itself, note: `subscribed in Lamp · only ${chosen.name}` }] }], `${source}: also when nothing changed there`);
  await db.prepare('DELETE FROM subscriber_components WHERE subscriber_id=?').bind(added.id).run();
  await db.prepare('DELETE FROM subscribers WHERE id=?').bind(added.id).run();
  await db.prepare("UPDATE subscribers SET state='active',deactivation_reason=NULL,deactivated_at=NULL WHERE id=?").bind(row.id).run();
  await assertNoNewNotificationWork(runtime, before, `${source} leaving and returning`);
  // Every undo, down to the first, leaves both who had left there stopped, and says so.
  const stopped = [];
  for (const door of done) {
    const undone = await moveIn.undo(door);
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    stopped.push(undone.body.staysStopped);
    assert.deepEqual((await people()).slice(0, 2), [[gone, 'deactivated'], [marked, 'deactivated']], `${source}: no undo subscribes somebody who stopped`);
  }
  assert.deepEqual(stopped, [2, 0, 2, 2], 'the older list changed nobody who stopped, so its undo has nobody to keep');
  assert.deepEqual((await people()).map(([address]) => address), [gone, marked], `${source}: whoever never stopped goes with the import that brought them`);
}
