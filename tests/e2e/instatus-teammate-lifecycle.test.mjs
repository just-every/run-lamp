import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { moveInDoor } from '../helpers/import-notifications.mjs';
import { openStatusJourney } from './helpers/status-journey.mjs';

const fixture = new URL('../fixtures/instatus/bracken-payments/responses/', import.meta.url);
const readFixture = async name => JSON.parse(await readFile(new URL(name, fixture), 'utf8'));
const [page] = await readFixture('instatus-pages.json');
const [, member] = await readFixture('instatus-teammates.json');
const file = (name, rows) => ({ name, text: JSON.stringify(rows) });

function source(email = member.user.email, name = member.user.name) {
  const files = ['components', 'incidents', 'maintenances', 'subscribers', 'audience-groups'].map(resource => file('instatus-' + resource + '.json', []));
  files.push(file('instatus-pages.json', [page]),
    file('instatus-teammates.json', [{ ...member, user: { ...member.user, email, name } }]),
    file('instatus-teammate-access.json', { pageId: page.id, teammates: [{ id: member.id, status: 'active', permission: 'EDITOR', lampRole: 'responder' }] }));
  return { source: 'instatus', pageId: page.id, publicAccessAcknowledged: true, files };
}

async function importMember(runtime, input = source()) {
  const door = moveInDoor((path, body, headers) => runtime.api(path, body ? { method: 'POST', headers, body: JSON.stringify(body) } : {}));
  const preview = await door.preview(input);
  assert.equal(preview.status, 200);
  const applied = await door.apply(preview.body);
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  const account = await runtime.db.prepare('SELECT id, email FROM oa_operators WHERE email=?').bind(member.user.email).first();
  assert.ok(account);
  return { door, applied, account, report: preview.body.report };
}

test('Instatus catch-up leaves a changed sign-in identity for the owner to review in Operators', async () => {
  const runtime = await openStatusJourney();
  try {
    const { door, account } = await importMember(runtime);
    const review = await door.preview(source('changed@bracken.example.com'));
    assert.equal(review.status, 200);
    const item = review.body.report.items.find(item => item.kind === 'teammate' && item.sourceId === member.id);
    const applied = await door.apply(review.body);
    assert.equal(applied.status, 200, JSON.stringify(applied.body));
    assert.deepEqual(await runtime.db.prepare('SELECT id, email FROM oa_operators WHERE id=?').bind(account.id).first(), account);
    assert.ok(['rejected', 'skipped'].includes(item?.outcome), 'the source address change must be reported as not carried');
  } finally { await runtime.close(); }
});

test('Instatus undo preserves a member linked to native chat without a current sign-in session', async () => {
  const runtime = await openStatusJourney();
  try {
    const { door, applied, account } = await importMember(runtime);
    await runtime.db.prepare('INSERT INTO chat_links(id,operator_id,transport,tenant,subject,created_at) VALUES(?,?,?,?,?,?)')
      .bind('link', account.id, 'teams', 'bracken', 'responder', new Date().toISOString()).run();
    const undone = await door.undo(applied.body.door);
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.equal(undone.body.job.state, 'undone');
    const linked = await runtime.db.prepare('SELECT o.id, o.email FROM chat_links l JOIN oa_operators o ON o.id=l.operator_id WHERE l.id=?').bind('link').first();
    assert.deepEqual(linked, account, 'the existing account and its linked chat identity survive undo');
  } finally { await runtime.close(); }
});

test('Instatus undo keeps the owner of a native incident assigned after move-in', async () => {
  const runtime = await openStatusJourney();
  try {
    const { door, applied, account } = await importMember(runtime);
    const component = await runtime.component('Status API');
    const incident = await runtime.incident('Slow requests', [component]);
    const assigned = await runtime.json('/api/app/incidents/' + incident.id + '/owner', 'PUT', { operatorId: account.id });
    assert.equal(assigned.owner.id, account.id);
    const undone = await door.undo(applied.body.door);
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.equal(undone.body.job.state, 'undone');
    const after = await runtime.read(incident.id);
    assert.equal(after.owner?.id, account.id, 'the assigned member still owns the open incident');
  } finally { await runtime.close(); }
});

test('An imported operator with an empty source name remains a portable author in Lamp page data', async () => {
  const runtime = await openStatusJourney();
  try {
    const { report } = await importMember(runtime, source(member.user.email, ''));
    const component = await runtime.component('Payment API');
    await runtime.signIn(member.user.email);
    await runtime.incident('Slow requests', [component]);
    await runtime.signIn();
    const archive = await runtime.json('/api/app/page-data');
    const { check } = await runtime.json('/api/app/page-data/check', 'POST', archive);
    assert.equal(check.exportedAt, archive.exportedAt, 'the page-data reader accepts the exported author');
    const author = archive.people.find(person => person.email === member.user.email);
    assert.equal(author.displayName, 'Instatus teammate');
    assert.ok(report.items.some(item => item.kind === 'teammate' && item.sourceId === member.id && item.reason.includes('no name')));
  } finally { await runtime.close(); }
});
