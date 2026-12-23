import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { uuid } from '@runeditrun/rer/internal/modules/deploy-kit/validation.mjs';
import { importDoor } from '@runeditrun/rer/internal/modules/deploy-kit/pairing-inputs.mjs';
import { run } from './deploy-build.mjs';
import { identityVars } from './deployment-identity.mjs';
import { withDeploymentSecrets } from './deployment-secrets.mjs';
import { withImportDoor, withWorkerConfig } from './native-public-worker.mjs';

// Wrangler turns secrets.required into strict inherit directives only for
// names not bound by another input. Never supply a secret file on a code update.
export async function uploadWorkersDev({ path, door, ...upload }) {
  return door === upload.config.importDoor ? uploadBuilt({ path, ...upload })
    : withImportDoor(path, door, file => uploadBuilt({ path: file, ...upload }));
}

async function uploadBuilt({ path, worker, prior, replace, config, identity, options }) {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-upload-'));
  const output = join(directory, 'result.jsonl');
  try {
    const vars = identityVars(identity);
    const deploy = (file, secrets) => run('pnpm', ['exec', 'wrangler', 'deploy', '--config', file,
      ...(secrets ? ['--secrets-file', secrets] : []), ...vars],
      { env: { ...process.env, ...options.env, WRANGLER_OUTPUT_FILE_PATH: output } });
    if (!prior) await withDeploymentSecrets(config, [], file => deploy(path, file));
    else {
      const required = prior.required.filter(name => !replace.includes(name));
      await withWorkerConfig(path, 'wrangler.inherit.json', built => {
        const occupied = new Set([...Object.keys(built.vars ?? {}), importDoor, 'RER_DEPLOY_SOURCE', 'RER_DEPLOY_VERSION',
          'RER_DEPLOY_FINGERPRINT', 'DB', 'SNAPSHOTS', 'ASSETS', 'JOBS', 'RER_VERSION', 'PUBLIC_PAGE_WORKER',
          ...(built.durable_objects?.bindings ?? []).map(row => row.name)]);
        if (built.name !== worker || prior.worker !== worker || required.some(name => occupied.has(name) || name in Object.prototype)) {
          throw new Error(`The generated configuration conflicts with Worker ${worker}'s inherited bindings.`);
        }
        return { ...built, secrets: { required } };
      }, file => replace.length ? withDeploymentSecrets(config, [], secrets => deploy(file, secrets), replace) : deploy(file));
    }
    const uploads = (await readFile(output, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(row => row.type === 'deploy');
    if (uploads.length !== 1 || uploads[0].worker_name !== worker || !uuid(uploads[0].version_id)) {
      throw new Error(`Wrangler did not identify one uploaded version for Worker ${worker}.`);
    }
    return { deployment_id: uploads[0].version_id, ...(prior && !replace.length ? { inheritedFrom: prior.provider.versionId } : {}) };
  } finally { await rm(directory, { recursive: true, force: true }); }
}
