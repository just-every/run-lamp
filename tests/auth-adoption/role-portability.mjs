import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { load } from '../operator-readiness/runtime.mjs';
import { authFixture, secret, setupToken } from './runtime.mjs';

export async function portableRole(db) {
  const id=crypto.randomUUID(),email=['synthetic-lamp-'+id,'example.test'].join('@');
  await db.batch([
    db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,'Synthetic Lamp portable responder','member','active',?)").bind(id,email,Date.now()),
    db.prepare("INSERT INTO operator_roles(operator_id,role) VALUES(?,'responder')").bind(id),
  ]);
  const fixture=authFixture(db),cookie=await fixture.signIn(email);
  const person=await db.prepare('SELECT * FROM oa_operators WHERE id=?').bind(id).first();
  return {id,email,cookie,person};
}

export function assertRestoredStaffArchive(before, after, staffIds) {
  const held = new Map(before.items.filter(item => item.kind === 'row' && item.table === 'oa_operators' && staffIds.includes(item.row.id))
    .map(({ row }) => [row.id, row]));
  assert.equal(held.size, staffIds.length, 'the source archive contains the staff and co-owner');
  const cancellations = new Map();
  const items = after.items.flatMap(item => {
    if (item.kind !== 'row') return [item];
    const { table, row } = item;
    if (table === 'oa_invitation_cancellations' && held.has(row.operator_id)) {
      assert.equal(cancellations.has(row.operator_id), false, 'one cancellation marker per restored identity');
      cancellations.set(row.operator_id, row.operator_version);
      return [];
    }
    if (table === 'oa_operators' && held.has(row.id)) {
      const prior = held.get(row.id);
      assert.equal(row.status, 'inactive');
      assert.equal(row.version, prior.version + 1);
      return [{ ...item, row: { ...row, status: prior.status, version: prior.version } }];
    }
    if (table === 'operators' && held.has(row.id)) {
      const prior = before.items.find(record => record.kind === 'row' && record.table === table && record.row.id === row.id).row;
      assert.ok(Date.parse(row.updated_at) >= Date.parse(prior.updated_at), 'the native attribution row records the restore');
      assert.equal(row.deactivated_at, prior.deactivated_at ?? row.updated_at);
      return [{ ...item, row: { ...row, updated_at: prior.updated_at, deactivated_at: prior.deactivated_at } }];
    }
    return [item];
  });
  assert.deepEqual(cancellations, new Map([...held].map(([id, row]) => [id, row.version + 1])));
  assert.deepEqual({ items, objects: after.objects }, before, 'restore preserves every archived record and original object apart from the verified staff hold');
}

export async function restoredRole(db, prior, ownerCookie) {
  assert.equal((await db.prepare('SELECT role FROM operator_roles WHERE operator_id=?').bind(prior.id).first()).role,'responder');
  const fixture=authFixture(db);
  assert.equal(await fixture.auth.getSession(fixture.request('/auth/session',{cookie:prior.cookie})),null,'restored role metadata does not restore sessions');
  const held = (await fixture.auth.listOperators(fixture.request('/auth/operators', { cookie: ownerCookie }))).find(operator => operator.id === prior.id);
  assert.ok(held?.needsInvite, 'restored staff need a fresh invitation');
  await assert.rejects(fixture.signIn(prior.email), /No link delivered/, 'sign-in alone cannot open the held identity');
  await assert.rejects(fixture.auth.setOperatorStatus(fixture.request('/auth/operators/status', { method: 'POST', cookie: ownerCookie }), prior.id, 'active'),
    { code: 'invitation_required' });
  const invite = await fixture.handle(fixture.request('/auth/invite', { method: 'POST', cookie: ownerCookie,
    body: { email: prior.email, displayName: prior.person.display_name, role: 'member' } }));
  assert.equal(invite.status, 202);
  const token = new URL(fixture.messages.at(-1).text.match(/https?:\/\/[^\s]+/)[0]).searchParams.get('token');
  const joined = await fixture.handle(fixture.request('/auth/confirm', { method: 'POST', body: { token } }));
  assert.equal(joined.status, 303);
  const cookie = joined.headers.get('set-cookie').split(';')[0];
  const {createLampAuth,requireOperator,registerOperatorRoutes,registerAuditLogRoutes,createAuditLogRepository}=await load('tests/auth-adoption/adapter.ts');
  const bindings={DB:db,LAMP_APP_HOST:'app.example.test',SETUP_OPERATOR_EMAIL:['owner','example.test'].join('@'),SESSION_SECRET:secret,SETUP_TOKEN:setupToken};
  const auth=createLampAuth(bindings),app=new Hono();
  app.use('/api/app/*',requireOperator(()=>auth));registerOperatorRoutes(app,()=>auth,'page.example.test');registerAuditLogRoutes(app,createAuditLogRepository(db));
  const call=path=>app.fetch(fixture.request(path,{cookie}),bindings);
  const session=await call('/api/app/session');assert.equal(session.status,200);
  const { operator } = await session.json();
  assert.equal(operator.id, prior.id);
  assert.equal(operator.role, 'responder');
  assert.equal((await call('/api/app/audit-log')).status,403,'restoring a Responder never grants manager access');
}
