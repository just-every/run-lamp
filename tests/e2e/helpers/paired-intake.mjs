import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { accessToken, seconds } from '../../../modules/agent-door/conformance/crypto.mjs';
import { errorCode } from '../../../modules/agent-door/conformance/protocol.mjs';
import { monitorTool } from './paired-monitors.mjs';

const tool = 'lamp.incidents.inspect';

export async function pairedIntake(j, component, pairBusiness) {
  const member = { id: randomUUID(), email: 'synthetic-lamp-viewer@example.test', name: 'Second operator', role: 'member', invite: 1 };
  const client = await pairBusiness(j, [member]);
  await j.signIn(member.email);
  const operator = (await j.json('/api/app/session')).operator;
  assert.equal(operator.role, 'viewer');
  await j.signIn();
  const memberAgent = { ...client, agentId: randomUUID(), consent: randomUUID(), person: { sub: member.id, email: member.email } };
  const memberRead = { token: await accessToken(memberAgent, { scope: 'lamp:read' }) };
  const read = { token: await accessToken(client, { scope: 'lamp:read', exp: seconds() + 900 }) };
  const signingSecret = randomUUID();
  const monitorId = 'private-checkout-monitor';
  const { source } = await j.json('/api/app/intake/sources', 'POST', {
    name: 'Synthetic checkout', preset: 'uptime', credentialKind: 'hmac-sha256', signingSecret,
    monitorMappings: [{ monitorId, componentId: component.id }],
  }, 201);
  const monitors = () => client.tool(monitorTool, { component_id: component.id }, memberRead);
  const visible = await monitors();
  assert.deepEqual(visible.result.structuredContent.mappings, [{ source_id: source.id, monitor_id: monitorId }]);
  assert.ok(!JSON.stringify(visible.body).includes(signingSecret));
  const alert = async (recovered, tamper = false, incidentKey = 'private-correlation') => {
    const timestamp = new Date().toISOString();
    const state = recovered ? 'recovered' : 'firing';
    const body = JSON.stringify({
      schemaVersion: 2, id: randomUUID(), monitorId, incidentKey, title: 'Checkout outage',
      kind: recovered ? 'recovery' : 'trigger', state, eventType: `uptime.incident.${state}`,
      observedAt: Date.now(), probes: [], explanation: 'private-evidence@example.test',
    });
    const signature = createHmac('sha256', signingSecret).update(`${timestamp}.${body}`).digest('base64url');
    const response = await j.raw(j.publicOrigin + source.endpointPath, {
      method: 'POST', body: tamper ? body + ' ' : body,
      headers: { 'Content-Type': 'application/json', 'X-Lamp-Timestamp': timestamp, 'X-Lamp-Signature': signature },
    });
    assert.equal(response.status, tamper ? 401 : 202);
    return (await response.json()).incidentId;
  };
  await alert(false, true);
  const id = await alert(false);
  assert.ok(id);
  const inspect = async (options = {}) => {
    const answer = await client.tool(tool, { id, ...options }, read);
    assert.equal(answer.result?.isError, false, errorCode(answer));
    assert.equal(answer.result._meta['com.runeditrun/untrusted'], true);
    assert.deepEqual(answer.decision.classes.map(row => row.class), ['standard']);
    const wire = JSON.stringify(answer.body);
    assert.doesNotMatch(wire, /private-|@example|payload|receipt_id|author_operator_id|subscriber_id|destination|unsubscribe/i);
    assert.ok(!wire.includes(signingSecret));
    return answer.result.structuredContent;
  };
  const intake = await inspect();
  assert.deepEqual(intake, {
    id, state: 'intake', lifecycle: 'Investigating', opened_at: intake.opened_at, reference: intake.reference,
    resolved_at: null, revision: intake.revision, updates: [], next_cursor: null,
  });
  assert.match(intake.revision, /^[0-9A-HJKMNP-TV-Z]{26}:0$/);
  assert.ok(Number.isFinite(Date.parse(intake.opened_at)));
  assert.ok(intake.reference);
  // The agent finds the alert's draft in Lamp. It never sees the webhook's answer.
  const drafts = async access => {
    const answer = await client.tool('lamp.incidents.drafts', {}, access);
    assert.doesNotMatch(JSON.stringify(answer.body), /Checkout outage|private-|@example/);
    return answer;
  };
  const waiting = async (access = read) => (await drafts(access)).result.structuredContent;
  assert.deepEqual(await waiting(), { total: 1, drafts: [{
    id, reference: intake.reference, revision: intake.revision, opened_at: intake.opened_at, opened_by_alert: true, published_updates: 0,
    components: [{ id: component.id, name: component.name, state: 'Major outage' }],
  }] });
  assert.equal(errorCode(await drafts(memberRead)), 'native_permission_required');
  const denied = async (name, access, expected, incidentId = id) => {
    const answer = await client.tool(name, { id: incidentId }, access);
    assert.equal(errorCode(answer), expected);
    assert.equal(answer.result?.structuredContent, undefined);
    assert.doesNotMatch(JSON.stringify(answer.body), /Checkout|private-|@example|:0"/);
  };
  await denied(tool, { token: await accessToken(client, { scope: 'lamp:draft' }) }, 'insufficient_scope');
  await denied(tool, memberRead, 'native_permission_required');
  await j.json(`/api/app/operators/${operator.id}/role`, 'POST', { role: 'responder' });
  await denied(tool, memberRead, 'incident_not_found');
  await denied('lamp.incidents.read', read, 'incident_not_found');
  const authored = await client.tool('lamp.incidents.draft', {
    title: 'private-investigation', component_ids: [component.id], body: 'private-notice', idempotency_key: randomUUID(),
  }, { token: await accessToken(memberAgent, { scope: 'lamp:draft' }) });
  assert.equal(authored.result?.isError, false, errorCode(authored));
  const privateId = authored.result.structuredContent.id;
  const own = await client.tool('lamp.incidents.read', { id: privateId }, memberRead);
  assert.equal(own.result.structuredContent.body, 'private-notice');
  await denied('lamp.incidents.read', read, 'incident_not_found', privateId);
  assert.deepEqual((await waiting(memberRead)).drafts.map(row => [row.id, row.revision, row.opened_by_alert]),
    [[privateId, authored.result.structuredContent.revision, false]], 'each operator sees only their own drafts');
  assert.deepEqual((await waiting()).drafts.map(row => row.id), [id]);
  await denied(tool, read, 'incident_not_found', privateId);
  assert.deepEqual((await client.tool('lamp.incidents.list', {}, read)).result.structuredContent.incidents, []);
  await j.json(`/api/app/operators/${operator.id}/revoke-access`, 'POST', {}, 204);
  const revoked = await monitors();
  assert.equal(revoked.status, 401);
  assert.equal(revoked.result?.structuredContent, undefined);
  assert.ok(!JSON.stringify(revoked.body).includes(monitorId));
  return { client, id, read, inspect, intake, waiting, alert, recover: async () => assert.equal(await alert(true), id) };
}
