import assert from 'node:assert/strict';
import { openStatusJourney, visibleText } from './status-journey.mjs';

/** The name still leads to the former status page: the Overview says so, and the signed-in owner reads the new page. */
export async function pageBeforeTheNameMovesFlow() {
  const formerPage = () => new Response('<!doctype html><title>Parcelo status</title><h1>All systems operational</h1>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  let answerAddress = formerPage;
  const site = await openStatusJourney({ builtWorker: true, providerEdge(request) {
    const url = new URL(request.url);
    if (url.hostname === 'status.example.test') return answerAddress(request);
    if (url.hostname === 'api.resend.com' && url.pathname === '/domains') return Response.json({ data: [{ name: 'example.test', status: 'verified' }] });
  } });
  try {
    const checkout = await site.component('Parcel checkout');
    const delay = await site.incident('Parcel labels are delayed', [checkout]);
    await site.save(delay.id);
    await site.publish(delay.id);
    await site.visible('/', 'Parcel labels are delayed');

    const read = (path, headers = { cookie: site.cookie }) => site.raw(`${site.appOrigin}${path}`, { headers: { Accept: 'text/html', ...headers }, redirect: 'manual' });
    const recheck = async () => {
      await site.db.prepare("DELETE FROM setup_readiness WHERE step='page-check'").run();
      return (await site.json('/api/app/overview/live')).live;
    };
    const overview = async () => visibleText((await (await read('/app')).text()).replaceAll('<!-- -->', ''));

    // The owner reads the new page where they are signed in, and its links stay there.
    const preview = await read('/status-pages/public/');
    assert.equal(preview.status, 200, 'the signed-in owner sees the new page before the name moves');
    const page = await preview.text();
    assert.ok(visibleText(page).includes('Parcel labels are delayed'));
    assert.ok(visibleText(page).includes('Only people signed in to this Lamp see it here'));
    assert.match(page, /<form\b[^>]*action="\/subscribe"[^>]*\binert\b/, 'nobody subscribes through the preview');
    assert.equal(preview.headers.get('Cache-Control'), 'private, no-store');
    const links = [...page.matchAll(/<a\b[^>]*\bhref="(\/[^"]*)"/g)].map(match => match[1]).filter(link => !link.startsWith('/docs/'));
    assert.deepEqual(links.filter(link => !link.startsWith('/status-pages/public/')), []);
    const incident = links.find(link => link.includes('/incidents/'));
    assert.ok(incident);
    for (const link of [incident, '/status-pages/public/history', '/status-pages/public/assets/status-page.css']) {
      assert.equal((await read(link)).status, 200, link);
    }
    const stranger = await read('/status-pages/public/', {});
    assert.equal(stranger.status, 401);
    assert.ok(!(await stranger.text()).includes('Parcel labels are delayed'));

    // Another service answers at the name: that is neither live nor broken.
    const before = await recheck();
    assert.equal(before.page.elsewhere, true);
    assert.equal(before.subscribe, null, 'the former page says nothing about this subscribe form');
    const waiting = await overview();
    assert.ok(waiting.includes('Your status page is ready'), waiting.slice(0, 2000));
    assert.ok(waiting.includes('status.example.test still leads to another page'));
    assert.ok(!waiting.includes('Your status page is live'));
    answerAddress = () => Response.redirect('https://parcelo.former-status.example/', 302);
    assert.equal((await recheck()).page.elsewhere, true, 'a name that forwards to another host still leads elsewhere');

    // The name moves: Lamp itself answers.
    answerAddress = request => site.raw(request.url, { headers: { Accept: 'text/html' } });
    const after = await recheck();
    assert.equal(after.page.ok, true);
    assert.equal(after.page.elsewhere, false);
    assert.equal(after.subscribe.ok, true);
    assert.ok((await overview()).includes('Your status page is live'));
  } finally { await site.close(); }
}
