import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, readFile, readdir, rm, mkdtemp, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { getPlatformProxy } from 'wrangler';
import { checkout } from '../helpers/native-transfer.mjs';

const account = '0'.repeat(32);
const database = '00000000-0000-4000-8000-000000000000';
const bucket = 'lamp-archive-fixture-files';
const lease = 'bz_cf_disposable_archive_fixture';
const scope = `/api/business/managed-cloudflare/accounts/${account}`;
const query = `${scope}/d1/database/${database}/query`;
const objects = `${scope}/r2/buckets/${bucket}/objects`;
const key = 'public/../snapshot #%.json.gz';
const encodedKey = 'public/%2E%2E/snapshot%20%23%25.json.gz';
const secondKey = 'public/é.json';
const bytes = gzipSync('{"fixture":true}');
const metadata = { contentType: 'application/json', contentEncoding: 'gzip', cacheControl: 'max-age=60' };
const tags = { origin: 'disposable-fixture' };
const execute = promisify(execFile);

const platformFor = (installation, state) => getPlatformProxy({
  configPath: join(installation, 'wrangler.jsonc'),
  remoteBindings: false,
  persist: { path: join(state, 'v3') },
});

test('HIST-004 PORT-001 — scoped Managed export restores D1 records and R2 bytes and metadata', { timeout: 300_000 }, async t => {
  const temporary = await mkdtemp(join(tmpdir(), 'lamp-managed-archive-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const installation = join(temporary, 'installation');
  const source = join(temporary, 'source');
  const env = { PATH: process.env.PATH, CI: 'true', WRANGLER_SEND_METRICS: 'false' };
  const script = (name, args, extraEnv) => execute(process.execPath, [name, ...args], {
    cwd: installation, env: { ...env, ...extraEnv }, timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
  });
  const archive = join(temporary, 'managed-archive');
  const target = join(temporary, 'managed-restored-state');
  const input = join(temporary, 'managed.env');
  const recordDir = join(installation, '.seed', 'deployment');
  await checkout(process.cwd(), installation);
  await script('scripts/migrate-local.mjs', [], { LAMP_WORKERS_STATE_PATH: source });
  await mkdir(recordDir, { recursive: true });
  await writeFile(join(recordDir, 'fixture.json'), JSON.stringify({
    accountId: account, resources: { database: 'lamp-archive-fixture-db', databaseId: database, bucket },
  }));

  const platform = await platformFor(installation, source);
  const { DB, SNAPSHOTS } = platform.env;
  const requests = [];
  const fixtureErrors = [];
  let dataBatches = 0;
  let denyObjectRead = false;
  const server = createServer(async (req, res) => {
    const [path, search] = req.url.split('?');
    requests.push([req.method, path, search]);
    const json = (result, extra) => res.setHeader('content-type', 'application/json').end(JSON.stringify({ success: true, result, ...extra }));
    try {
      assert.equal(req.headers.authorization, `Bearer ${lease}`);
      if (req.method === 'POST' && path === query) {
        const body = JSON.parse(Buffer.concat(await Array.fromAsync(req)));
        if (body.batch) {
          assert.ok(body.batch.length > 1);
          assert.ok(body.batch.every(({ sql }) => sql.startsWith('SELECT ')));
          dataBatches += 1;
        }
        const statements = (body.batch ?? [body]).map(({ sql, params = [] }) => {
          assert.match(sql, /^(SELECT|PRAGMA (foreign_key_list|table_info|table_xinfo)\()/i);
          assert.ok(params.every(value => typeof value === 'string'));
          return DB.prepare(sql).bind(...params);
        });
        return json(await DB.batch(statements));
      }
      if (req.method === 'GET' && path === objects) {
        const params = new URLSearchParams(search);
        assert.equal(params.get('per_page'), '1000');
        const cursor = params.get('cursor');
        assert.ok(cursor === null || cursor === 'fixture+/=');
        const object = await SNAPSHOTS.head(cursor ? secondKey : key);
        return json([{ key: object.key, etag: object.etag, size: object.size,
          http_metadata: object.httpMetadata, custom_metadata: object.customMetadata }],
        { result_info: cursor ? { is_truncated: false } : { is_truncated: true, cursor: 'fixture+/=' } });
      }
      if (req.method === 'GET' && [encodedKey, 'public/%C3%A9.json'].some(name => path === `${objects}/${name}`)) {
        if (denyObjectRead) return res.writeHead(403).end('private provider error');
        const object = await SNAPSHOTS.get(path.endsWith(encodedKey) ? key : secondKey);
        return res.writeHead(200, { etag: object.httpEtag }).end(Buffer.from(await object.arrayBuffer()));
      }
      // The fixture contract grants no preview or other account operation.
      res.writeHead(403, { 'content-type': 'application/json' }).end(JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Fixture scope refused this operation' }] }));
    } catch (error) {
      fixtureErrors.push(error);
      res.writeHead(500).end();
    }
  });

  try {
    // Reproduce a provisioned Managed ledger using the actual installed files.
    await DB.prepare('CREATE TABLE rer_migrations (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL, applied_at INTEGER NOT NULL DEFAULT 0)').run();
    const migrations = [];
    for (const group of ['core', 'ext']) {
      const directory = join(installation, 'migrations', group);
      for (const file of (await readdir(directory)).filter(file => file.endsWith('.sql'))) {
        migrations.push([`${group}-${file}`, await readFile(join(directory, file))]);
      }
    }
    await DB.batch([...migrations, ['setup-initial-page.sql', 'fixture initializer']].map(([name, sql]) =>
      DB.prepare('INSERT INTO rer_migrations(name, sha256) VALUES (?, ?)').bind(name, createHash('sha256').update(sql).digest('hex'))));
    await DB.batch([
      DB.prepare("INSERT INTO components (id, name, display_order, created_at, updated_at) VALUES ('fixture-component', 'Fixture Checkout', 1, '2026-01-01', '2026-01-01')"),
      DB.prepare("INSERT INTO oa_bootstrap(singleton, claim_id, claimed_at) VALUES (1, 'archive-owner', 1)"),
      DB.prepare("INSERT INTO oa_operators(id, email, display_name, role, status, created_at) VALUES ('archive-owner', 'owner@example.test', 'Archive Owner', 'owner', 'active', 1)"),
      DB.prepare("INSERT INTO oa_tokens(id, token_hash, kind, operator_id, operator_version, return_to, created_at, expires_at) VALUES ('pending-link', 'fixture-digest', 'magic', 'archive-owner', 1, '/', 1, 4102444800000)"),
    ]);
    await SNAPSHOTS.put(key, bytes, { httpMetadata: metadata, customMetadata: tags });
    await SNAPSHOTS.put(secondKey, '{"second":true}');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    await writeFile(input, `CLOUDFLARE_ACCOUNT_ID=${account}\nCLOUDFLARE_API_TOKEN=${lease}\n`, { mode: 0o600 });
    const runExport = output => script('scripts/export.mjs', ['--remote', '--environment', 'fixture', '--env-file', input, '--out', output], {
      RER_MANAGED_CLOUDFLARE_ORIGIN: origin, CLOUDFLARE_API_BASE_URL: `${origin}/api/business/managed-cloudflare`,
    });
    await runExport(archive).catch(error => {
      throw new Error(`Managed export failed. Fixture operations: ${requests.map(([method, path]) => `${method} ${path}`).join(', ')}\n${error.stderr}`, { cause: error });
    });
    assert.deepEqual(fixtureErrors, []);
    assert.equal(dataBatches, 1);
    assert.deepEqual(requests.filter(([, path]) => path.startsWith(objects)), [
      ['GET', objects, 'per_page=1000'],
      ['GET', objects, 'per_page=1000&cursor=fixture%2B%2F%3D'],
      ['GET', `${objects}/${encodedKey}`, undefined],
      ['GET', `${objects}/public/%C3%A9.json`, undefined],
    ]);
    assert.ok(requests.every(([, path]) => path === query || path.startsWith(objects)));
    assert.deepEqual(await readdir(recordDir), ['fixture.json']);

    const manifest = JSON.parse(await readFile(join(archive, 'manifest.json')));
    const entities = JSON.parse(await readFile(join(archive, 'entities.json')));
    assert.equal(entities.tables.some(table => table.name === 'rer_migrations'), false);
    const backup = entities.tables.find(table => table.name === 'oa_tokens').rows.find(row => row.id === 'pending-link');
    assert.equal(typeof backup.revoked_at, 'number');
    assert.equal((await DB.prepare("SELECT revoked_at FROM oa_tokens WHERE id = 'pending-link'").first()).revoked_at, null);
    assert.deepEqual(manifest.objects.map(object => object.key), [key, secondKey]);
    assert.deepEqual(manifest.objects[0].httpMetadata, metadata);
    assert.deepEqual(manifest.objects[0].customMetadata, tags);

    denyObjectRead = true;
    const refused = join(temporary, 'managed-refused-archive');
    await assert.rejects(runExport(refused), error => {
      assert.match(error.stderr, /GET \/r2\/buckets\/\{bucket\}\/objects\/\{key\}.*HTTP 403/);
      assert.doesNotMatch(error.stderr, /private provider error|disposable_archive_fixture/);
      return true;
    });
    assert.ok((await readdir(refused)).includes('.incomplete'));
    assert.ok(!(await readdir(refused)).includes('manifest.json'));

    await script('scripts/import.mjs', ['--from', archive, '--persist-to', target]);
    const restored = await platformFor(installation, target);
    try {
      const restoredComponent = await restored.env.DB.prepare("SELECT name FROM components WHERE id = 'fixture-component'").first();
      assert.equal(restoredComponent.name, 'Fixture Checkout');
      const restoredToken = await restored.env.DB.prepare("SELECT revoked_at FROM oa_tokens WHERE id = 'pending-link'").first();
      assert.equal(restoredToken.revoked_at, backup.revoked_at);
      const object = await restored.env.SNAPSHOTS.get(key);
      assert.deepEqual(Buffer.from(await object.arrayBuffer()), bytes);
      assert.deepEqual(object.httpMetadata, metadata);
      assert.deepEqual(object.customMetadata, tags);
      assert.equal(await (await restored.env.SNAPSHOTS.get(secondKey)).text(), '{"second":true}');
    } finally { await restored.dispose(); }
    t.diagnostic(`Restored ${manifest.database.tables} D1 tables and ${manifest.objects.length} R2 objects; scoped GET refusal left an incomplete archive.`);
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await platform.dispose();
  }
});
