import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { executeSql, loadTypescript } from '../../reference-storage/runtime.mjs';
import { secret, setupToken, installationKey } from '../../auth-adoption/runtime.mjs';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler'))('miniflare');

export const senderAnswers = {
  LAMP_APP_HOST: 'app.lamp.test', LAMP_PAGE_HOST: 'status.lamp.test', LAMP_PAGE_NAME: 'Managed Lamp',
  LAMP_PAGE_TAGLINE: 'Synthetic status', LAMP_PAGE_TIMEZONE: 'UTC', LAMP_ACCENT_COLOR: '#163C60',
  RER_MANAGEMENT_ORIGIN: 'https://management.example.test', SETUP_OPERATOR_EMAIL: 'owner@example.test', MAIL_PROVIDER: 'rer', MAIL_FROM: 'status@example.test',
  MAIL_RELAY_URL: 'https://relay.example.test/api/managed-mail/send', MAIL_RECIPIENTS: 'subscribers',
  MAIL_SUBSCRIBE_SITE_KEY: '1x00000000000000000000AA', MAIL_PHYSICAL_ADDRESS: '25 Recorder Lane, Brisbane',
};

export async function installManagedSender({ modules, spec, directory, outbound, integrationPath = 'management/integration/index.ts' }) {
  const { createIntegration } = await loadTypescript(integrationPath);
  const integration = createIntegration({
    sha256: async value => createHash('sha256').update(value).digest('hex'),
    validatePlan: async plan => assert.ok(plan.resources.some(resource => resource.binding === 'DB')),
  });
  const manifest = JSON.parse(await readFile('rer-setup.json', 'utf8'));
  const generate = async (overrides, apiKey = 'synthetic-recorder-sender') => {
    const { MAIL_PHYSICAL_ADDRESS, ...answers } = { ...senderAnswers, ...overrides };
    const plan = await integration.generatePlan('managed-sender', 'production', answers, () => {
      throw Error('Managed relay plan unexpectedly attempted network access');
    });
    const supplied = {
      SETUP_TOKEN: setupToken, SESSION_SECRET: secret, INSTALLATION_KEY: installationKey, MAIL_API_KEY: apiKey,
      SUBSCRIBER_TOKEN_SECRET: 'synthetic-subscriber-secret-'.repeat(2),
      WEBHOOK_SIGNING_SECRET: 'synthetic-webhook-secret-'.repeat(2),
      MAIL_PHYSICAL_ADDRESS,
    };
    // Bind only the public values and secret names that Management actually installs.
    const bindings = { ...spec.publicVariables, ...plan.publicVariables };
    assert.ok(plan.optionalSecretNames.includes('MAIL_PHYSICAL_ADDRESS'));
    assert.ok(spec.optionalSecretNames.includes('MAIL_PHYSICAL_ADDRESS'));
    for (const name of [...plan.secretNames, ...spec.secretNames, ...spec.optionalSecretNames]) {
      if (name in supplied) bindings[name] = supplied[name];
    }
    assert.equal(manifest.fields.find(field => field.name === 'MAIL_PHYSICAL_ADDRESS')?.kind, 'secret');
    assert.equal(plan.publicVariables.MAIL_PHYSICAL_ADDRESS, undefined);
    assert.equal(bindings.MAIL_PHYSICAL_ADDRESS, MAIL_PHYSICAL_ADDRESS);
    return { plan, bindings, modules };
  };
  const original = await generate({});
  const { plan } = original;
  const resource = kind => plan.resources.find(row => row.kind === kind).name;
  const sqliteClasses = spec.durableObjectMigrations.flatMap(row => row.newSqliteClasses ?? []);
  const objects = scriptName => Object.fromEntries(spec.durableObjects.map(({ binding, className }) => [binding, {
    className, useSQLite: sqliteClasses.includes(className), ...(scriptName ? { scriptName } : {}),
  }]));
  const worker = {
    compatibilityDate: spec.compatibilityDate, compatibilityFlags: spec.compatibilityFlags,
    d1Databases: { DB: resource('d1') }, r2Buckets: { SNAPSHOTS: resource('r2') },
    queueProducers: { JOBS: resource('queue') }, outboundService: outbound,
  };
  // Miniflare uses this fixture-local proxy setting to restore Host from the original request URL.
  const proxySecret = randomUUID();
  const options = (receiver, page) => convertV4MiniflareOptions({
    port: 0, inspectorPort: 0, unsafeProxySharedSecret: proxySecret, resourcePersistencePath: directory, workers: [
      { ...worker, name: plan.workerName, routes: [senderAnswers.LAMP_APP_HOST + '/*'], modules: receiver.modules, durableObjects: objects(), bindings: receiver.bindings,
        queueConsumers: { [resource('queue')]: { maxBatchTimeout: 0, maxRetries: spec.queueConsumers[0].maxRetries } } },
      { ...worker, name: 'lamp-page', routes: [senderAnswers.LAMP_PAGE_HOST + '/*'], modules: page.modules, durableObjects: objects(plan.workerName), bindings: page.bindings },
    ],
  });
  const runtime = new Miniflare(options(original, original));
  try {
    const db = await runtime.getD1Database('DB', plan.workerName);
    // Management installs the candidate's release SQL and retains the installation's approved initializer.
    const initializer = plan.migrations.find(row => row.name === 'setup-initial-page.sql');
    assert.ok(initializer);
    for (const migration of [...spec.migrations, initializer]) await executeSql(db, migration.sql);
    return {
      original, generate, runtime,
      async revise(saved, publicVariables) {
        const plan = structuredClone(saved.plan);
        await integration.revisePlan(plan, { publicVariables, secretNames: plan.secretNames });
        const bindings = { ...saved.bindings };
        for (const name of Object.keys(saved.plan.publicVariables)) delete bindings[name];
        return { plan, modules, bindings: { ...bindings, ...spec.publicVariables, ...plan.publicVariables } };
      },
      database: () => runtime.getD1Database('DB', plan.workerName),
      use: (receiver, page) => runtime.setOptions(options(receiver, page)),
      async tick() {
        const worker = await runtime.getWorker(plan.workerName);
        assert.equal((await worker.scheduled({ cron: spec.schedules[0], scheduledTime: Date.now() })).outcome, 'ok');
      },
      fetch(url, init = {}) {
        return runtime.dispatchFetch(url, { ...init, headers: { ...init.headers, 'MF-Proxy-Shared-Secret': proxySecret } });
      },
    };
  } catch (error) {
    await runtime.dispose();
    throw error;
  }
}
