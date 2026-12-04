import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { submitPublicSubscription } from './public-subscribe-request.mjs';

const relay = 'https://relay.example.test/api/managed-mail';
const siteKey = '1x00000000000000000000AA';
const from = 'status@example.test';

export function packagedRelay() {
  const signIns = [], confirmations = [], statusChecks = [];
  return {
    bindings: { MAIL_PROVIDER: 'rer', MAIL_FROM: from, MAIL_RELAY_URL: relay + '/send',
      MAIL_API_KEY: 'synthetic-packaged-relay', MAIL_SUBSCRIBE_SITE_KEY: siteKey },
    async outbound(request) {
      assert.equal(request.method, 'POST');
      const body = await request.json();
      switch (request.url) {
        case relay + '/send':
          signIns.push(body);
          return Response.json({ messageId: '<packaged-owner@relay.example.test>' }, {status: 202});
        case relay + '/subscribers/status':
          statusChecks.push(body.email);
          return Response.json({state: 'none'});
        case relay + '/subscribers/confirm':
          confirmations.push(body.email);
          return Response.json({accepted: true}, {status: 202});
        default: throw new Error('Unexpected outbound request in packaged relay fixture');
      }
    },
    async check({ runtime, request, publicRequest, owner }) {
      const challenge = await (await publicRequest('/subscribe/challenge')).json();
      assert.equal(challenge.siteKey, siteKey, 'public ingress derives subscribers from the relay sitekey');
      const db = await runtime.getD1Database('DB');
      const admin = 'other-operator@example.test';
      await db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) VALUES(?,?,'Other operator','admin','active',?)")
        .bind('01J00000000000000000000002', admin, Date.now()).run();
      const post = body => ({ method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body) });
      for (const email of [admin, owner]) assert.equal((await request('/auth/magic-link', post({email}))).status, 202);
      assert.deepEqual(signIns.map(message => message.to), [owner], 'the auth object sends only to the installation owner');
      const link = new URL(signIns[0].text.match(/https?:\/\/[^\s]+/)[0]);
      const confirmed = await request('/auth/confirm', post({token: link.searchParams.get('token')}));
      assert.equal(confirmed.status, 303);
      const cookie = confirmed.headers.get('set-cookie').split(';')[0];
      assert.equal((await request('/api/app/session', {headers:{Cookie:cookie}})).status, 200);

      const worker = await runtime.getWorker();
      const result = await worker.scheduled({cron: '* * * * *', scheduledTime: Date.now()});
      assert.equal(result.outcome, 'ok');
      let state;
      for (let i = 0; i < 100; i++) {
        const health = await request('/health');
        assert.equal(health.status, 200, await health.clone().text());
        state = (await health.json()).subscriberMail;
        if (state === 'relay-ready') break;
        await wait(100);
      }
      assert.ok(statusChecks.includes(from), 'the scheduler and queue consumer checked the bound sender');
      assert.equal(state, 'relay-ready', 'app health reports the proof produced by queued work');
      const reader = 'packaged-reader@example.test', origin = 'https://status.lamp.test';
      const submitted = await submitPublicSubscription(runtime.dispatchFetch.bind(runtime), origin + '/subscribe', {
        method: 'POST', headers: {Origin:origin, Host:'status.lamp.test', 'CF-Connecting-IP':'192.0.2.17'},
        body: new URLSearchParams({email:reader, 'cf-turnstile-response':'synthetic-turnstile-pass'}),
      });
      assert.equal(submitted.status, 202, await submitted.text());
      assert.deepEqual(confirmations, [reader], 'only the relay confirms a new subscriber');
      assert.deepEqual(signIns.map(message => message.to), [owner], 'no subscriber used the ordinary sender');
    },
  };
}
