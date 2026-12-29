import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { operatorHydrated } from './operator-hydrated.mjs';

// "2 days 20 min" in minutes, and zero for work under a minute.
const minutes = text => [[1440, /(\d+) days?\b/], [60, /(\d+) h\b/], [1, /(\d+) min\b/]].reduce((sum, [unit, part]) => sum + unit * Number(text.match(part)?.[1] ?? 0), 0);

// Each publication as a reader meets it: when it appeared, the window it announced and that window's stated length,
// the title it names beside the current one, and which of the operator's own impact texts it carries.
async function ledger(notices, impacts) {
  const entries = await notices.evaluateAll((nodes, impacts) => nodes.map(node => {
    const lines = [...node.querySelectorAll('p')];
    const plan = lines.find(line => line.querySelector('time'));
    return {
      publishedAt: node.querySelector('.update-head time, h4 time').dateTime,
      window: plan ? [...plan.querySelectorAll('time')].map(time => time.dateTime) : [],
      planned: plan?.textContent ?? '',
      title: lines.map(line => line.querySelector('strong')).find(name => name?.previousSibling)?.textContent ?? null,
      impact: impacts.filter(impact => node.textContent.includes(impact)),
    };
  }), impacts);
  return entries.map(entry => ({ ...entry, planned: minutes(entry.planned) }));
}

async function feedNotices(reader, url, href) {
  const response = await reader.request.get(url);
  assert.equal(response.status(), 200, url);
  return reader.evaluate(({ xml, href }) => {
    const parser = new DOMParser();
    const feed = parser.parseFromString(xml, 'application/xml');
    return [...feed.querySelectorAll('entry, item')].flatMap(node => {
      const link = node.querySelector('link');
      if (new URL(link.getAttribute('href') ?? link.textContent).pathname !== href) return [];
      const html = node.querySelector('content, description').textContent;
      return [{
        id: node.querySelector('id, guid').textContent,
        published: node.querySelector('updated, pubDate').textContent,
        text: parser.parseFromString(html, 'text/html').body.textContent,
      }];
    });
  }, { xml: await response.text(), href });
}

// Continue the configured-zone journey with its original, already rescheduled window.
// The page is now on New York time. The browser is on a different clock.
export async function maintenanceWindowHistory({ page, browser, origin, publicOrigin, api, window, component }) {
  const { component: unaffected } = await api('/api/app/components', 'POST', {
    groupId: null, name: 'Unaffected service', description: '', internal: false, displayOrder: 201, note: '',
  });
  const read = async () => (await api('/api/app/maintenance')).maintenance.find(item => item.id === window.id);
  const row = page.locator('.maintenance-row').filter({ hasText: window.reference });
  const button = name => row.getByRole('button', { name, exact: true });
  const times = locator => locator.locator('time').evaluateAll(nodes => nodes.map(node => node.dateTime));
  await page.goto(origin + '/app/maintenance');
  await operatorHydrated(page);
  await button('Start maintenance').click();
  await row.getByText('In progress', { exact: true }).waitFor();
  const started = await read();
  const original = '2027-07-14T23:00:00.000Z';
  const revised = '2027-07-14T23:15:00.000Z';
  const firstEnd = '2027-07-15T00:00:00.000Z';
  const nextEnd = '2027-07-15T04:05:00.000Z';
  // The last extension runs 48 hours and 20 minutes from the start. Its minutes count like any others.
  const finalEnd = '2027-07-16T23:35:00.000Z';
  const impacts = ['Checking the rebuilt index.', 'Repeating the check. Search may be slow.'];
  for (const [localEnd, end, impact] of [
    ['2027-07-15T00:05', nextEnd, impacts[0]],
    ['2027-07-16T19:35', finalEnd, impacts[1]],
  ]) {
    const before = await read();
    await row.getByText('Extend window', { exact: true }).click();
    await row.getByLabel(window.reference + ' end', { exact: true }).fill(localEnd);
    await row.getByLabel('Customer impact', { exact: true }).fill(impact);
    if (end === nextEnd) await row.getByLabel(window.reference + ' title', { exact: true }).fill('Index checks');
    await button('Preview notice').click();
    const preview = row.getByRole('complementary', { name: 'Window change preview' });
    await expect(preview).toContainText(component.name);
    await expect(preview).toContainText(impact);
    assert.deepEqual(await times(preview.locator('.maintenance-window')), [revised, end]);
    assert.equal(minutes(await preview.innerText()), (Date.parse(end) - Date.parse(revised)) / 60_000);
    assert.deepEqual(await read(), before, 'preview does not publish or move the window');
    await button('Extend window').click();
    await expect(row.locator('.maintenance-date-editor')).not.toHaveAttribute('open', '');
    const changed = await read();
    assert.deepEqual([changed.startsAt, changed.endsAt], [revised, end]);
    assert.deepEqual(changed.notices.slice(1), before.notices, 'a correction retains the earlier publications');
  }
  await button('Complete maintenance').click();
  await row.getByText('Completed', { exact: true }).waitFor();
  const completed = await read();
  const start = started.notices.find(notice => notice.kind === 'started').publishedAt;
  await page.reload();
  await operatorHydrated(page);
  // Newest first. An extension names the end it replaced and the new one, any other change the whole window.
  const entry = (window, planned, title, impact) => ({ window, planned, title, impact });
  const expected = [
    entry([], 0, null, [impacts[1]]),
    entry([nextEnd, finalEnd], 2900, null, [impacts[1]]),
    entry([firstEnd, nextEnd], 290, 'Index checks', [impacts[0]]),
    entry([], 0, window.title, []),
    entry([revised, firstEnd], 45, window.title, []),
    entry([original, firstEnd], 60, window.title, []),
  ].map((shown, index) => ({ publishedAt: completed.notices[index].publishedAt, ...shown }));
  const elapsed = (Date.parse(completed.completedAt) - Date.parse(start)) / 60_000;
  // The recorded start and finish are the actual ones, with the time between them, whatever the last estimate said.
  const recordedWork = async lines => {
    assert.ok((await times(lines)).includes(completed.completedAt), 'the recorded completion is the actual one');
    const work = lines.filter({ has: lines.page().locator(`time[datetime="${start}"]`) });
    assert.equal(minutes(await work.innerText()), elapsed < 1 ? 0 : Math.round(elapsed));
  };
  await row.locator('.maintenance-history summary').click();
  assert.deepEqual(await ledger(row.locator('.maintenance-history section'), impacts), expected, 'operator');
  await recordedWork(row.locator(':scope > div').first().locator('p'));
  const reader = await browser.newPage({ javaScriptEnabled: false });
  try {
    const href = '/maintenance/' + window.reference;
    for (const path of [href, '/history', href]) {
      const record = path === href ? reader.locator('article.maintenance')
        : reader.locator('.history-item').filter({ has: reader.locator(`a[href="${href}"]`) });
      await expect.poll(async () => {
        await reader.goto(publicOrigin + path);
        return record.locator('.maintenance-notice').count();
      }).toBe(6);
      assert.deepEqual(await ledger(record.locator('.maintenance-notice'), impacts), expected, path);
      await expect(record).toContainText(component.name);
      await recordedWork(record.locator(':scope > p'));
    }

    // Match each feed event to its own announcement on the original permalink, including both ends of an extension.
    const windows = await reader.locator('.maintenance-notice').evaluateAll(nodes =>
      nodes.map(node => [...node.querySelectorAll('p time')].map(time => time.textContent)));
    const stamps = [...new Set(windows.flat())];
    for (const format of ['atom', 'rss']) {
      const path = '/feed.' + format;
      const entries = await feedNotices(reader, publicOrigin + path, href);
      const forComponent = row => feedNotices(reader, publicOrigin + '/components/' + row.id.toLowerCase() + path, href);
      assert.equal(entries.length, completed.notices.length, path);
      assert.deepEqual(await forComponent(component), entries);
      assert.deepEqual(await forComponent(unaffected), []);
      for (const [index, notice] of completed.notices.entries()) {
        const { id, published, text } = entries[index];
        assert.ok(id.endsWith(':event:maintenance-notice-' + notice.id), path);
        assert.equal(published, format === 'atom' ? notice.publishedAt : new Date(notice.publishedAt).toUTCString(), path);
        assert.ok(text.includes(component.name) && !text.includes(unaffected.name), path);
        const shown = stamps.filter(time => text.includes(time)).sort((a, b) => text.indexOf(a) - text.indexOf(b));
        assert.deepEqual(shown, windows[index], path + ' ' + notice.kind);
      }
    }
  } finally { await reader.close(); }
}
