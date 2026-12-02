import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { load } from '../operator-readiness/runtime.mjs';

// Use the same saved fixture and native target writes as the import rehearsal.
// The ordinary archive intentionally leaves the import journals behind.
export async function prepareInstatusHistory(db, actor) {
  const folder = new URL('../fixtures/instatus/bracken-payments/responses/', import.meta.url);
  const source = async kind => JSON.parse(await readFile(new URL('instatus-' + kind + '.json', folder), 'utf8'));
  const incident = (await source('incidents'))[0];
  const groupsAndComponents = await source('components');
  const pages = await source('pages');
  const files = Object.entries({ pages, components: groupsAndComponents, incidents: [incident], maintenances: [], subscribers: [], 'audience-groups': [] })
    .map(([kind, value]) => ({ name: 'instatus-' + kind + '.json', text: JSON.stringify(value) }));
  const { createStatuspageImportService } = await load('src/core/features/statuspage-import/service.ts');
  const { statuspageTargets } = await load('src/core/features/statuspage-import/targets.ts');
  const { sessionAuthority } = await load('src/core/platform/auth/authority.ts');
  const input = { source: 'instatus', publicAccessAcknowledged: true, pageId: pages[0].id, files };
  const service = createStatuspageImportService(db, {});
  const { records, mapping } = await service.prepareDoor(Buffer.from(JSON.stringify(input)), 'instatus', actor.operator.id, actor.operator.id, sessionAuthority(actor), false);
  let incidentId;
  for (const record of records) {
    for (const effect of mapping.map(record).effects) {
      const writes = statuspageTargets.write({ ...effect, revision: 'archive-test' });
      await db.batch(writes.map(({ sql, params }) => db.prepare(sql).bind(...params)));
      if (effect.targetKind === 'incident') incidentId = effect.targetId;
    }
  }
  assert.ok(incidentId);
  return { incidentId, messages: incident.updates.map(update => update.message) };
}
