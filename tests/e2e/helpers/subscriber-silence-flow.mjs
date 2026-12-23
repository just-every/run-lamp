import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { openStatusJourney, eventually, visibleText } from './status-journey.mjs';
import { submitPublicSubscription } from './public-subscribe-request.mjs';
import { smsBindings, smsProviderEdge, smsSignature } from './sms-subscriber-flow.mjs';

const SILENCE = '/api/app/subscriber-silence';
const PAUSED = 'This page isn’t sending updates to subscribers at the moment.';
const slackUrl = name => `https://hooks.slack.com/services/synthetic-lamp-silence/synthetic-lamp-${name}/synthetic-lamp-key`;

/** NOTIFY-001: a company whose customers follow another status page turns on "Send nothing to subscribers".
 * Whoever posts here then reaches the page and nobody's inbox, the owner's own alerts go on, and turning the
 * switch off never sends what waited. The built Worker runs; only the providers' network edges are captured. */
export async function subscriberSilenceFlow() {
  const texts = [], slack = [], social = [];
  const twilio = smsProviderEdge(texts);
  const j = await openStatusJourney({ builtWorker: true, extraBindings: smsBindings, providerEdge: async request => {
    const url = new URL(request.url);
    if (url.hostname === 'hooks.slack.com') { slack.push({ url: request.url, body: await request.text() }); return new Response('ok'); }
    if (url.hostname === 'mastodon.social') { social.push(await request.json()); return Response.json({ id: `synthetic-lamp-post-${social.length}` }); }
    return twilio(request);
  } });
  let browser;
  try {
    const component = await j.component('Orders');
    const follower = 'synthetic-lamp-silence-follower@example.test', stranger = 'synthetic-lamp-silence-stranger@example.test';
    const form = (path, fields) => j.raw(new URL(path, j.publicOrigin).href, { method: 'POST', body: new URLSearchParams(fields),
      headers: { Origin: j.publicOrigin, Accept: 'text/html', 'Content-Type': 'application/x-www-form-urlencoded', 'CF-Connecting-IP': '192.0.2.77' } });
    const subscribe = email => submitPublicSubscription(j.raw, new URL('/subscribe', j.publicOrigin).href, { method: 'POST', body: new URLSearchParams({ email, componentId: component.id }) });
    const mailTo = email => j.messages.filter(mail => mail.to.includes(email));
    assert.equal((await subscribe(follower)).status, 202);
    const confirmation = (await eventually(() => mailTo(follower)[0], Boolean, 'the confirmation arrives')).text;
    assert.equal((await j.raw(confirmation.match(/https?:\/\/\S+\/confirm-subscription\/\S+/)[0])).status, 200);
    const phone = '+12025550101';
    assert.equal((await form('/subscribe/sms', { phone, componentId: component.id })).status, 202);
    const inbound = new URL('/api/public/sms/inbound', j.publicOrigin).href, yes = { From: phone, To: smsBindings.TWILIO_FROM_NUMBER, Body: 'YES', MessageSid: 'synthetic-lamp-silence-yes' };
    assert.equal((await j.raw(inbound, { method: 'POST', body: new URLSearchParams(yes), headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Twilio-Signature': smsSignature(inbound, yes) } })).status, 200);
    await j.json('/api/app/channels', 'POST', { kind: 'slack', url: slackUrl('customers'), name: 'Customers', componentIds: [component.id] }, 201);
    await j.json('/api/app/channels', 'POST', { kind: 'slack', url: slackUrl('team'), name: 'Our team', componentIds: [component.id], operatorAlerts: true }, 201);
    await j.json('/api/app/social', 'POST', { network: 'mastodon', name: 'Company account', prefix: 'Status:', host: 'https://mastodon.social', credential: 'synthetic-lamp-3', scopes: ['write:statuses'] }, 201);

    // A stale subscribe address, and everything that reached somebody outside the company.
    const reached = () => ({ mail: mailTo(follower).length, texts: texts.length, customers: slack.filter(row => row.url === slackUrl('customers')).length, social: social.length });
    const post = async (title, patch) => {
      const incident = await j.incident(title, [component]);
      await j.save(incident.id, patch);
      await j.publish(incident.id, { channels: ['email', 'sms', 'chat', 'social'] });
      return incident;
    };
    const everyChannel = (from, by) => Object.fromEntries(Object.entries(from).map(([key, value]) => [key, value + by]));

    // Off, as every installation arrives: a notice reaches each channel once.
    assert.deepEqual(await j.json(SILENCE), { silent: false, since: null, waiting: 0 });
    let before = reached();
    const open = await post('Orders fail before the switch');
    await eventually(async () => { await j.tick(Date.now()); return reached(); }, now => JSON.stringify(now) === JSON.stringify(everyChannel(before, 1)), 'a notice reaches every channel');

    // On: posting here by habit reaches the page and nobody else.
    const on = await j.json(SILENCE, 'PATCH', { silent: true });
    assert.deepEqual({ ...on, since: typeof on.since }, { silent: true, since: 'string', waiting: 0, neverSent: 0 });
    before = reached();
    const teamBefore = slack.length, committed = Date.now() + 3600_000;
    const held = await post('Orders fail while silent', { nextUpdateAt: new Date(committed).toISOString() });
    await j.visible(`/incidents/${held.reference}`, 'Orders fail while silent');
    for (let run = 0; run < 3; run++) await j.tick(Date.now());
    assert.deepEqual(reached(), before, 'no mail, text, Slack post or social post left');
    const waiting = (await j.json(SILENCE)).waiting;
    assert.equal(waiting, 5, 'the email, the text, both Slack channels and the social post wait');

    // The owner's own notices go on: the due reminder by email and to the team's channel.
    const { operator } = await j.json('/api/app/session');
    const due = () => mailTo(operator.email).filter(mail => mail.subject.includes(held.reference) && /update due at/i.test(mail.subject));
    await eventually(async () => { await j.tick(committed - 10 * 60_000); return due().length; }, count => count === 1, 'the owner is reminded by email');
    const alerts = await eventually(() => slack.slice(teamBefore), rows => rows.length > 0, 'the team channel gets its alert');
    assert.deepEqual([...new Set(alerts.map(row => row.url))], [slackUrl('team')]);
    assert.deepEqual(reached(), before, 'still nothing outside the company');
    const followUps = (await j.json('/api/app/overview/follow-ups')).followUps;
    assert.deepEqual(followUps.filter(row => /notification/.test(row.kind)), [], 'what the switch holds is no unfinished work');

    // The page and the posting form say so; nobody can join, and the links people hold go on working.
    const home = await j.publicText('/');
    assert.ok(visibleText(home).includes(PAUSED));
    assert.ok(!/action="\/subscribe|href="\/?#subscribe"/.test(home), 'the page offers no subscription');
    assert.ok(visibleText(await j.publicText(`/incidents/${held.reference}`)).includes(PAUSED));
    assert.equal((await form('/subscribe', { email: stranger })).status, 503);
    assert.match(JSON.stringify(await j.json('/api/app/subscribers', 'POST', { channel: 'email', email: stranger, componentIds: [component.id] }, 409)), /Send nothing to subscribers/);
    assert.deepEqual(mailTo(stranger), []);
    const unsubscribe = confirmation.match(/https?:\/\/\S+\/unsubscribe\/\S+/)?.[0];
    if (unsubscribe) assert.equal((await j.raw(unsubscribe)).status, 200, 'an unsubscribe link still opens');
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, headless: true, args: ['--no-sandbox'] });
    const [name, value] = j.cookie.split(';')[0].split(/=(.*)/s);
    const context = await browser.newContext();
    await context.addCookies([{ name, value, url: j.appOrigin }]);
    const page = await context.newPage();
    for (const path of ['/app/incidents/new', `/app/incidents/${held.id}`, '/app/maintenance']) {
      await page.goto(j.appOrigin + path);
      await page.getByText('Lamp sends nothing to subscribers').waitFor();
    }
    await page.goto(`${j.appOrigin}/app/settings#notifications`);
    const card = page.getByRole('region', { name: 'Send nothing to subscribers' });
    await card.getByText('5 messages waiting. Turning this off does not send them.').waitFor();

    // Off again, by the owner in Settings: what waited is counted and never goes; the next notice does.
    page.once('dialog', dialog => { assert.match(dialog.message(), /5 messages waiting now will never go/); void dialog.accept(); });
    await card.getByRole('checkbox', { name: 'Send nothing to subscribers' }).click();
    await card.getByText('5 messages will never go.').waitFor();
    assert.deepEqual(await j.json(SILENCE), { silent: false, since: null, waiting: 0 });
    for (let run = 0; run < 3; run++) await j.tick(Date.now());
    assert.deepEqual(reached(), before, 'nothing that waited is sent afterwards');
    assert.equal((await j.json('/api/app/channels')).posts.filter(row => row.reference === held.reference && row.state === 'not sent').length, 2);
    assert.equal((await j.json('/api/app/social')).posts.find(row => row.reference === held.reference).state, 'not sent');
    assert.ok(!visibleText(await j.publicText('/')).includes(PAUSED), 'the page offers its form again');
    await j.save(held.id, { lifecycle: 'Monitoring' });
    await j.publish(held.id, { channels: ['email', 'sms', 'chat', 'social'] });
    await eventually(async () => { await j.tick(Date.now()); return reached(); }, now => JSON.stringify(now) === JSON.stringify(everyChannel(before, 1)), 'the next notice reaches every channel, once');
    assert.equal(mailTo(operator.email).filter(mail => /could not deliver/i.test(mail.subject)).length, 0, 'nothing withheld is reported as a failure');
    assert.ok(open.reference);
  } finally {
    await browser?.close();
    await j.close();
  }
}
