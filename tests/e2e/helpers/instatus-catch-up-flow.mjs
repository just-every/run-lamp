import assert from 'node:assert/strict';
import { assertNoNewNotificationWork, publicAliasInventory, undoNotificationInventory } from '../../helpers/import-notifications.mjs';

/** A later read of the same Instatus page, in the shapes its documented API and
 * public feeds answer with: an archived component, a summary with nothing open,
 * a subscriber list without `approved`, and one person who left since. */
export async function instatusCatchUpFlow({ runtime, apply, moveIn, input }) {
  const stateOf = async address => (await runtime.db.prepare('SELECT state FROM subscribers WHERE destination=?').bind(address).first())?.state;
  const leaver = 'small-1@example.invalid', joiner = 'joined-since@example.invalid';
  assert.equal(await stateOf(leaver), 'active');
  const edit = (name, change) => { const file = input.files.find(row => row.name === name); return { name, text: JSON.stringify(change(JSON.parse(file.text))) }; };
  const [incident] = JSON.parse(input.files.find(row => row.name === 'instatus-incidents.json').text);
  const pageUrl = JSON.parse(input.files.find(row => row.name === 'instatus-summary.json').text).page.url;
  const changed = [
    edit('instatus-components.json', rows => [...rows, { id: 'c-archived', name: 'Old FTP server', status: 'OPERATIONAL', order: 9, group: null, groupId: null, createdAt: '2020-01-01T00:00:00Z', archivedAt: '2025-01-01T00:00:00Z' }]),
    edit('instatus-subscribers.json', rows => [...rows.filter(row => row.email !== leaver), { id: 'subscriber-new', email: joiner, phone: null, webhook: null, webhookEmail: null, confirmed: true, all: false, components: ['c-archived', 'c0000000002'] }]),
    { name: 'instatus-summary.json', text: JSON.stringify({ page: { name: 'Synthetic', url: pageUrl, status: 'UP' } }) },
    { name: 'public-history.atom', text: `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>tag:synthetic,2005:Incident/${incident.id}</id><link rel="alternate" type="text/html" href="${pageUrl}/incident/${incident.id}"/></entry></feed>` },
  ];
  const files = [...input.files.filter(file => !changed.some(row => row.name === file.name)), ...changed];
  const before = await undoNotificationInventory(runtime);
  const { review, result } = await apply({ ...input, files });
  const said = (kind, id) => review.report.items.find(item => item.kind === kind && item.sourceId === id);
  assert.match(said('component', 'c-archived').reason, /Archived at Instatus/u);
  assert.match(said('subscriber', 'subscriber-1').reason, /No longer among this page's subscribers at Instatus/u);
  assert.equal(await stateOf(leaver), 'deactivated', 'someone who left at Instatus hears nothing more from Lamp');
  assert.equal(await stateOf(joiner), 'active');
  await assertNoNewNotificationWork(runtime, before, 'Instatus catch-up');
  assert.ok((await publicAliasInventory(runtime)).some(row => row.path === `/incident/${incident.id}`), 'the public history keeps the old incident link');
  const undone = await moveIn.undo(result.door);
  assert.equal(undone.status, 200, JSON.stringify(undone.body));
  assert.equal(await stateOf(leaver), 'active');
  assert.equal(await stateOf(joiner), undefined);
}
