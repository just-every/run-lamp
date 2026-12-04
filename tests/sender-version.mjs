// From the candidate checkout: node tests/sender-version.mjs PREVIOUS_ARTIFACT_JSON CANDIDATE_ARTIFACT_JSON
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { generateIntegrationBundle } from '../scripts/delivery/base/generators/integration.mjs';
import { managedSenderFlow } from './e2e/helpers/managed-sender-flow.mjs';
import { join } from 'node:path';
import { eventually } from './e2e/helpers/status-journey.mjs';
import { readPackagedWorker } from './e2e/helpers/packaged-modules.mjs';
import { installManagedSender, senderAnswers } from './e2e/helpers/managed-sender-installation.mjs';
import { submitPublicSubscription } from './e2e/helpers/public-subscribe-request.mjs';

const paths = process.argv.slice(2);
assert.equal(paths.length, 2, 'Pass previous and candidate artifact JSON paths in that order.');
const [previous, candidate] = await Promise.all(paths.map(readPackagedWorker));
assert.ok(JSON.stringify(previous.artifact.modules) !== JSON.stringify(candidate.artifact.modules), 'The Worker versions must differ.');
const directory = await mkdtemp(join(tmpdir(), 'lamp-sender-rollout-'));
try {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const output = join(directory, 'integration');
  await symlink(join(process.cwd(), 'node_modules'), join(directory, 'node_modules'), 'dir');
  await generateIntegrationBundle({ projectRoot: process.cwd(), repository: 'just-every/run-lamp', revision, output });
  const spec = candidate.artifact.deploymentSpec, integrationPath = join(output, 'index.ts');
  const proof = await managedSenderFlow({ modules: candidate.modules, spec, directory: join(directory, 'managed'), integrationPath });
  console.log(JSON.stringify({ revision, packagedManagement: proof }));
  const outbound = [];
  const install = await installManagedSender({ modules: candidate.modules, spec, directory: join(directory, 'mixed'), integrationPath,
    async outbound(request) {
      const body = await request.json();
      outbound.push({ url: request.url, email: body.email });
      assert.equal(request.url, 'https://relay.example.test/api/managed-mail/subscribers/status');
      assert.equal(body.email, senderAnswers.MAIL_FROM);
      return Response.json({ state: 'none' });
    },
  });
  const { original, runtime } = install;
  const health = async () => (await (await install.fetch('https://' + senderAnswers.LAMP_APP_HOST + '/health')).json()).subscriberMail;
  const page = 'https://' + senderAnswers.LAMP_PAGE_HOST;
  try {
    for (const [order, receiver, caller] of [
      ['previous page to candidate object', candidate, previous],
      ['candidate page to previous object', previous, candidate],
    ]) {
      await install.use({ ...original, modules: receiver.modules }, { ...original, modules: caller.modules });
      const db = await install.database();
      await db.prepare("DELETE FROM setup_readiness WHERE step = 'relay-subscribers'").run();
      await install.tick();
      await eventually(health, state => state === 'relay-ready', 'the receiver has proved its own sender');
      const before = outbound.length;
      const response = await submitPublicSubscription(install.fetch, page + '/subscribe', {
        method: 'POST', headers: { Origin: page, 'CF-Connecting-IP': '192.0.2.17' },
        body: new URLSearchParams({ email: 'mixed-artifact-reader@example.test', 'cf-turnstile-response': 'synthetic-pass' }),
      });
      assert.equal(response.status, 409, await response.text());
      const outboundCalls = outbound.length - before;
      assert.equal(outboundCalls, 0);
      const stored = await db.prepare('SELECT COUNT(*) AS count FROM subscribers').first('count');
      assert.equal(stored, 0);
      console.log(JSON.stringify({ order, receiverProof: 'relay-ready', status: response.status, outboundCalls, stored }));
    }
  } finally { await runtime.dispose(); }
} finally { await rm(directory, { recursive: true, force: true }); }
