import { readFile, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { importDoor } from '@runeditrun/rer/internal/modules/deploy-kit/pairing-inputs.mjs';

// Both native workers.dev endpoints run the same verified host dispatcher. The
// page Worker shares storage and the app Worker's snapshot object, never its
// scheduled jobs or queue consumer.
export function publicWorkerConfig(config, names) {
  if (config.name !== names.worker) throw new Error('Public Worker must derive from the configured application Worker.');
  const result = structuredClone(config);
  result.name = names.publicWorker;
  result.workers_dev = true;
  delete result.routes;
  delete result.triggers;
  delete result.migrations;
  if (result.queues) delete result.queues.consumers;
  result.durable_objects = { bindings: (result.durable_objects?.bindings ?? []).map(binding => ({ ...binding, script_name: names.worker })) };
  return result;
}

export async function withPublicWorkerConfig(builtPath, names, action) {
  return withWorkerConfig(builtPath, 'wrangler.page.json', config => publicWorkerConfig(config, names), action);
}

export async function withPageCheckBinding(builtPath, names, action) {
  return withWorkerConfig(builtPath, 'wrangler.app.json', config => ({
    ...config,
    services: [...(config.services ?? []), { binding: 'PUBLIC_PAGE_WORKER', service: names.publicWorker }],
  }), action);
}

/** The same Worker with this RER_IMPORT_DOOR, or without one when `door` is undefined. */
export async function withImportDoor(builtPath, door, action) {
  return withWorkerConfig(builtPath, 'wrangler.door.json', config => {
    const { [importDoor]: _, ...vars } = config.vars ?? {};
    return { ...config, vars: door === undefined ? vars : { ...vars, [importDoor]: door } };
  }, action);
}

export async function withWorkerConfig(builtPath, filename, configure, action) {
  const path = join(dirname(builtPath), filename);
  try {
    await writeFile(path, JSON.stringify(configure(JSON.parse(await readFile(builtPath, 'utf8')))), { flag: 'wx' });
    return await action(path);
  } finally { await rm(path, { force: true }); }
}
