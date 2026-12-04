import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { reachBuiltWorkerOptions } from '../e2e/helpers/reach-built-worker.mjs';
import { submitPublicSubscription } from '../e2e/helpers/public-subscribe-request.mjs';
import { eventually } from '../e2e/helpers/status-journey.mjs';
const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler'))('miniflare');

export async function nativePostalContent({ bindings, address, stale, databaseDirectory }) {
  const { externalWorkers, ...worker } = await reachBuiltWorkerOptions();
  const proxy = randomUUID(), sends = [], reader = 'reader@example.test';
  const app = 'https://app.example.test', page = 'https://status.example.test';
  const runtime = new Miniflare(convertV4MiniflareOptions({
    unsafeProxySharedSecret: proxy, port: 0, inspectorPort: 0, resourcePersistencePath: databaseDirectory,
    workers: [{ ...worker, bindings: { ...worker.bindings, ...bindings }, d1Databases: ['DB'],
      outboundService: async request => {
        assert.equal(new URL(request.url).origin, 'https://relay.example.test');
        const body = await request.json();
        if (request.url.endsWith('/status')) return Response.json({ state: body.email === reader ? 'confirmed' : 'none' });
        if (request.url.endsWith('/confirm')) { assert.equal(body.email, reader); return Response.json({ accepted: true }, { status: 202 }); }
        assert.ok(request.url.endsWith('/subscribers/send') && body.to === reader);
        sends.push(body);
        return Response.json({ messageId: '<native-postal@recorder.example.test>' }, { status: 202 });
      } }, ...externalWorkers],
  }));
  try {
    const fetcher = (url, init = {}) => runtime.dispatchFetch(url, { ...init, redirect: 'manual',
      headers: { ...init.headers, 'MF-Proxy-Shared-Secret': proxy } });
    const post = (body, cookie) => ({ method: 'POST', headers: { Origin: app, 'Content-Type': 'application/json', ...(cookie && { Cookie: cookie }) }, body: JSON.stringify(body) });
    const claim = await fetcher(app + '/auth/bootstrap', post({ token: bindings.SETUP_TOKEN, displayName: 'Recorder owner' }));
    assert.equal(claim.status, 303);
    const cookie = claim.headers.get('set-cookie').split(';')[0];
    const api = async (path, input, status) => {
      const result = await fetcher(app + path, post(input, cookie));
      assert.equal(result.status, status);
      return result.json();
    };
    const work = await runtime.getWorker(worker.name);
    const tick = async () => assert.equal((await work.scheduled({ cron: '* * * * *', scheduledTime: Date.now() })).outcome, 'ok');
    await tick();
    await eventually(async () => (await (await fetcher(app + '/health')).json()).subscriberMail, state => state === 'relay-ready', 'native relay readiness');
    const response = await submitPublicSubscription(fetcher, page + '/subscribe', { method: 'POST', headers: { Origin: page, 'CF-Connecting-IP': '192.0.2.1' },
      body: new URLSearchParams({ email: reader, 'cf-turnstile-response': 'synthetic-pass' }) });
    assert.equal(response.status, 202);
    await tick();
    const db = await runtime.getD1Database('DB', worker.name);
    await eventually(() => db.prepare('SELECT state FROM subscribers WHERE destination=?').bind(reader).first('state'), state => state === 'active', 'native relay confirmation');
    const { component } = await api('/api/app/components', { name: 'Receiver API', description: '', groupId: null, internal: false, displayOrder: 0, note: '' }, 201);
    const { incident } = await api('/api/app/incidents', { title: 'Receiver delays', components: [{ componentId: component.id, state: 'Partially unavailable', relationship: 'Primary' }] }, 201);
    const startsAt = new Date(Date.now() + 3600000).toISOString();
    const draft = await api(`/api/app/incidents/${incident.id}/draft/preview`, { lifecycle: 'Monitoring', affectedAudience: 'API users',
      customerImpact: 'Requests are slow.', whatStillWorks: 'Reads work.', details: 'Restoring service.', nextUpdateAt: startsAt }, 200);
    const maintenance = { title: 'Receiver maintenance', affectedAudience: 'API users', customerImpact: 'Updates pause.',
      startsAt, endsAt: new Date(Date.now() + 7200000).toISOString(), componentIds: [component.id] };
    const planned = await api('/api/app/maintenance/preview', maintenance, 200);
    assert.ok(draft.preview.email.plainText.includes(address) && draft.preview.email.html.includes(address));
    assert.ok(planned.preview.email.html.includes(address));
    await api('/api/app/maintenance', maintenance, 201);
    await tick();
    await eventually(async () => sends.length, count => count === 1, 'one native maintenance delivery');
    if (stale) assert.ok(!JSON.stringify([draft.preview.email, planned.preview.email, sends[0]]).includes(stale), 'stale address absent throughout');
    assert.ok(sends[0].text.includes(address) && sends[0].html.includes(address));
  } finally { await runtime.dispose(); }
}
