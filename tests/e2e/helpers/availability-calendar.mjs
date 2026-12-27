import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { createServer } from 'vite';
import { subscriberCsvRows } from './subscriber-management-fixture.mjs';

// UPTIME-006/009. Give the report, its CSV and the public bar the same invented history and observation window.
export async function availabilityCalendar() {
  const vite = await createServer({ configFile: false, appType: 'custom', server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true } });
  try {
    const load = path => vite.ssrLoadModule(`/src/core/features/${path}.ts`);
    const { createAvailabilityReportService } = await load('availability-reports/service');
    const { registerAvailabilityReportRoutes } = await load('availability-reports/routes');
    const { defaultPublicSnapshotPolicies: policies } = await load('public-snapshot/policies');
    const { computeUptime, reportingDays, uptimeMarkup } = await load('public-snapshot/uptime');
    const { localMidnight } = await load('public-snapshot/format');
    const id = 'synthetic-calendar';
    const iso = ms => new Date(ms).toISOString();
    const event = (changedAt, newState = 'Operational') => ({ componentId: id, changedAt, createdAt: changedAt, newState, causeType: 'standing-claim' });
    const check = async ({ timezone = 'UTC', day, until, history, minutes, percentage, tracking, coverage }) => {
      const component = { id, name: 'Synthetic calendar', uptimeStartDate: day };
      const facts = { component, pageTimezone: timezone, history, corrections: [], incidents: [], events: [], maintenance: [] };
      const generatedAt = iso(Date.parse(until)), month = day.slice(0, 7);
      const service = createAvailabilityReportService({ read: async () => facts, listComponents: async () => [component] }, policies, () => until);
      const report = await service.report({ component: id, month });
      const app = new Hono();
      registerAvailabilityReportRoutes(app, service);
      const path = `/api/app/availability-report?component=${id}&month=${month}&format=csv`;
      const dated = await app.request(path + '&filename=dated');
      assert.equal(dated.status, 200);
      assert.ok(dated.headers.get('content-disposition').endsWith(`-generated-${generatedAt.replaceAll(':', '-')}.csv"`));
      const contents = await dated.text();
      assert.equal(contents, await (await app.request(path)).text(), 'dating a filename preserves the CSV');
      const [csv] = subscriberCsvRows(contents);
      assert.equal(csv.observed_until, iso(Math.min(Date.parse(until), Date.parse(report.endsAt))));
      const window = await service.window({ component: id, from: report.startsAt, to: report.endsAt });
      const startsAt = Date.parse(report.startsAt), endsAt = Date.parse(report.observedUntil);
      const uptime = computeUptime(facts, id, endsAt, timezone, policies, day, { startsAt, endsAt });
      const reportedMinutes = minutes?.toFixed(2) ?? null;
      assert.deepEqual([window.trackingSince, window.downtimeMinutes, window.uptime], [tracking, reportedMinutes === null ? null : Number(reportedMinutes), percentage], day);
      assert.deepEqual([csv.tracking_since, csv.weighted_downtime_minutes, csv.uptime], [tracking ?? '', reportedMinutes ?? 'No data', percentage ?? 'No data'], day);
      assert.equal(uptime.trackingSince, tracking);
      assert.equal(uptime.coverageMinutes, coverage);
      assert.equal(uptime.percentage, percentage);
      assert.equal(uptime.marks.find(mark => mark.day === day)?.downtimeMinutes, minutes);
      assert.ok(uptime.marks.filter(mark => mark.day < day).every(mark => mark.downtimeMinutes === null));
      const html = uptimeMarkup({ ...component, uptime }, { timezone, now: endsAt, notices: [] }, startsAt);
      assert.ok(html.includes(`class="uptime-number">${percentage ?? 'No data'}`));
      return html;
    };

    const baseline = event('2026-01-01T00:00:00.000Z');
    for (const [day, previous, until, tracking, coverage, minutes, percentage] of [
      ['2026-10-04', '2026-10-03', '2026-11-01T00:00:00Z', '2026-10-03T14:00:00.000Z', 40260, 0, '100.00%'],
      ['2026-04-05', '2026-04-04', '2026-05-01T00:00:00Z', '2026-04-04T13:00:00.000Z', 37500, 30, '99.92%'],
    ]) {
      const history = [baseline, event(`${previous}T13:15:00Z`, 'Major outage'), event(`${previous}T13:45:00Z`)];
      const html = await check({ timezone: 'Australia/Sydney', day, until, history, minutes, percentage, tracking, coverage });
      assert.ok(html.includes(minutes ? 'Apr 5, 2026: 98.00% up · 30 weighted minutes lost' : 'Oct 4, 2026: No time lost'));
    }

    for (const [zone, day, start, length] of [
      ['Australia/Sydney', '2026-10-04', '2026-10-03T14:00Z', 1380],
      ['Australia/Sydney', '2026-04-05', '2026-04-04T13:00Z', 1500],
      ['Australia/Lord_Howe', '2026-10-04', '2026-10-03T13:30Z', 1410],
      ['Australia/Lord_Howe', '2026-04-05', '2026-04-04T13:00Z', 1470],
      ['America/Santiago', '2026-09-06', '2026-09-06T04:00Z', 1380],
      ['America/Havana', '2026-11-01', '2026-11-01T04:00Z', 1500],
      ['Asia/Kathmandu', '1986-01-01', '1985-12-31T18:30Z', 1425],
      ['Pacific/Apia', '2011-12-30', '2011-12-30T10:00Z', 0],
    ]) {
      const at = Date.parse(start);
      assert.equal(localMidnight(day, zone), at, zone);
      const days = reportingDays(at - 1, at + length * 60_000, zone);
      assert.deepEqual(days[1], { day, startsAt: at, endsAt: at + length * 60_000 }, zone);
      assert.equal(days[0].endsAt, days[1].startsAt);
      assert.equal(days[1].endsAt, days[2].startsAt);
      // A loss crossing the boundary contributes one minute to each observed date. A skipped date has no data.
      const startsAt = at - 60_000, endsAt = at + 60_000;
      const facts = { history: [event(iso(startsAt), 'Major outage'), event(iso(endsAt))], corrections: [] };
      const uptime = computeUptime(facts, id, endsAt, zone, policies, null, { startsAt, endsAt });
      assert.deepEqual(uptime.marks.map(mark => mark.downtimeMinutes), length ? [1, 1] : [1, null, 1], zone);
    }

    const normal = { day: '2026-07-01', tracking: '2026-07-01T00:00:00.000Z', until: '2026-07-02T00:00:00Z', coverage: 1440 };
    const start = Date.parse(normal.tracking);
    for (const [ms, percentage] of [
      [791 * 60_000, '45.06%'], [792 * 60_000 - 1, '45.00%'], [792 * 60_000, '45.00%'],
      [792 * 60_000 + 1, '44.99%'], [793 * 60_000, '44.93%'], [882 * 60_000, '38.75%'], [155520, '99.82%'],
    ]) {
      const history = [baseline, event(normal.tracking, 'Major outage'), event(iso(start + ms))];
      const html = await check({ ...normal, history, minutes: ms / 60_000, percentage });
      assert.ok(html.includes(`Jul 1, 2026: ${percentage} up`), `${ms} ms lost`);
    }
    const history = [baseline, event(normal.tracking, 'Major outage'), event(iso(start + 12 * 60_000)),
      event(iso(start + 60 * 60_000), 'Degraded performance'), event(iso(start + 80 * 60_000))];
    assert.match(await check({ ...normal, history, minutes: 22, percentage: '98.47%' }), /98\.47% up · 22 weighted minutes lost · Worst state: Down/);
    assert.match(await check({ ...normal, history: [], tracking: null, minutes: null, percentage: null, coverage: 0 }), /Jul 1, 2026: No record yet/);
  } finally { await vite.close(); }
}
