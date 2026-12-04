import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export async function readPackagedWorker(path) {
  const artifact = JSON.parse(await readFile(path, 'utf8'));
  const modules = await Promise.all(artifact.modules.map(async ({ name, payload, type }) => ({
    path: name,
    type: type === 'esm' ? 'ESModule' : type === 'compiled-wasm' ? 'CompiledWasm' : 'Text',
    contents: await readFile(resolve(dirname(path), payload), type === 'compiled-wasm' ? undefined : 'utf8'),
  })));
  modules.sort((a, b) => Number(b.path === artifact.mainModule) - Number(a.path === artifact.mainModule));
  return { artifact, modules };
}
