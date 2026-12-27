import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { operatorHydrated } from './operator-hydrated.mjs';

// Continue the configured-zone journey with its original, already rescheduled window.
// The page is now on New York time. The browser is on a different clock.
export async function maintenanceWindowHistory({ page, browser, origin, publicOrigin, api, window, component }) {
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
  const finalEnd = '2027-07-15T04:25:00.000Z';
  for (const [localEnd, end, impact] of [
    ['2027-07-15T00:05', nextEnd, 'Checking the rebuilt index.'],
    ['2027-07-15T00:25', finalEnd, 'Repeating the check. Search may be slow.'],
  ]) {
    const before = await read();
    await row.getByText('Extend window', { exact: true }).click();
    await row.getByLabel(window.reference + ' end', { exact: true }).fill(localEnd);
    await row.getByLabel('Customer impact', { exact: true }).fill(impact);
    if (end === nextEnd) await row.getByLabel(window.reference + ' title', { exact: true }).fill('Index checks');
    await button('Preview notice').click();
    const preview = row.getByRole('complementary', { name: 'Window change preview' });
    await expect(preview).toContainText('Affects ' + component.name);
    await expect(preview).toContainText(impact);
    assert.deepEqual(await times(preview.locator('.maintenance-window')), [revised, end]);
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
  await row.getByText('Window history (6)', { exact: true }).click();
  await expect(row).toContainText('Checking the rebuilt index.');
  await expect(row).toContainText('Repeating the check.');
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
      const notices = record.locator('.maintenance-notice');
      assert.deepEqual(await notices.locator('.update-head strong').allTextContents(),
        ['completed', 'extended', 'extended', 'started', 'rescheduled', 'scheduled']);
      assert.deepEqual(await times(notices.locator('p').filter({ has: reader.locator('time') })),
        [nextEnd, finalEnd, firstEnd, nextEnd, revised, firstEnd, original, firstEnd]);
      await expect(notices.nth(1)).toContainText('Repeating the check.');
      await expect(notices.nth(2)).toContainText('Checking the rebuilt index.');
      await expect(notices.nth(2)).toContainText('Title changed to Index checks');
      await expect(notices.last()).toContainText('Announced as Configured-zone window');
      await expect(record).toContainText(component.name);
      await expect(record).toContainText('Recorded work');
      const shown = await times(record.locator(':scope > p'));
      assert.ok(shown.includes(start) && shown.includes(completed.completedAt), 'the record distinguishes actual work from the last estimate');
    }
  } finally { await reader.close(); }
}
