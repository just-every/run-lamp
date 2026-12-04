import assert from 'node:assert/strict';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { hookState } from '@runeditrun/rer/internal/cli/deploy-hook-record.mjs';

export async function preparePostalRotation({ checkout, env, args, run, receipt, address, warm }) {
  // Let pinned rer generate the session secret and retain it in private custody.
  delete env.SESSION_SECRET;
  env.LAMP_RECORD_SESSION_CUSTODY = '1';
  const custody = async () => parseEnv(await readFile(join(checkout, '.rer/deploy/production.secrets.env'), 'utf8')).SESSION_SECRET;
  let previous;
  if (warm) {
    await assert.rejects(run(args, env), error => !(error.stdout + error.stderr).includes(address));
    const initial = JSON.parse(await readFile(receipt, 'utf8'));
    assert.ok(initial.sessionMatchesCustody && initial.postal === address && initial.privateFile && initial.stashed && !initial.visibleValue && !initial.publicPostal);
    previous = await custody();
    assert.ok(previous);
    await rm(receipt);
  }
  assert.equal(await hookState(checkout, 'production'), undefined, 'intercepted uploads never return a completed hook pointer');
  return async result => {
    assert.ok(result?.sessionMatchesCustody, 'rotated private upload must match the new local custody');
    const current = await custody();
    assert.ok(current && current !== previous);
    return { ordinaryUploadsBeforeRotation: Number(warm), ...(warm && { ordinaryPrivatePostalMatched: true }), keptBeforeRotation: Boolean(previous), hookPointer: false, freshSessionMatchesUpload: true };
  };
}
