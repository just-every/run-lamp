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
const key = 'public/snapshot #%.json.gz';
const encodedKey = 'public/snapshot%20%23%25.json.gz';
const retiredKey = 'public/rotating.json';
const escapedKey = 'public/status%20page.json';
const dotKey = 'public/../snapshot #%.json.gz';
const secondKey = 'public/é.json';
const objectPaths = new Map([
  [`${objects}/${encodedKey}`, key],
  [`${objects}/public/%C3%A9.json`, secondKey],
  [`${objects}/${retiredKey}`, retiredKey],
]);
const bytes = gzipSync('{"fixture":true}');
const secondBytes = Buffer.from('{"second":true}');
const metadata = { contentType: 'application/json', contentEncoding: 'gzip', cacheControl: 'max-age=60' };
const tags = { origin: 'disposable-fixture' };
const execute = promisify(execFile);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const getFailure = 'Managed R2 GET failed ';
const requestId = '12345678-1234-4234-8234-123456789abc';
const privateError = 'private provider error';

function refused(res, status, message = 'Cloudflare refused the scoped request.') {
  return res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    .end(JSON.stringify({ success: false, errors: [{ code: status, message }] }));
}

function platformFailure(res, code, fields = {}, id = requestId) {
  return res.writeHead(409, { 'Content-Type': 'application/json', 'X-Request-Id': id })
    .end(JSON.stringify({ code, error: privateError, requestId, ...fields }));
}

async function sendObject(res, object) {
  return res.writeHead(200, { etag: object.httpEtag, 'cache-control': 'no-store, no-transform' })
    .end(Buffer.from(await object.arrayBuffer()));
}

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
  let firstKey = key;
  let interceptRead;
  let listStatus = 200;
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
        if (listStatus !== 200) return refused(res, listStatus);
        const params = new URLSearchParams(search);
        assert.equal(params.get('per_page'), '1000');
        const cursor = params.get('cursor');
        assert.ok(cursor === null || cursor === 'fixture+/=');
        const object = await SNAPSHOTS.head(cursor ? secondKey : firstKey);
        const rows = [{ key: object.key, etag: object.etag, size: object.size,
          ...(cursor ? {} : { http_metadata: object.httpMetadata, custom_metadata: object.customMetadata }) }];
        if (cursor) {
          const retired = await SNAPSHOTS.head(retiredKey);
          if (retired) rows.push({ key: retired.key, etag: retired.etag, size: retired.size });
        }
        return json(rows, { result_info: cursor ? { is_truncated: false } : { is_truncated: true, cursor: 'fixture+/=' } });
      }
      if (req.method === 'GET' && path === `${objects}/public/status%2520page.json`) {
        return res.writeHead(400).end('private provider error');
      }
      if (req.method === 'GET' && objectPaths.has(path)) {
        const objectKey = objectPaths.get(path);
        const interruption = await interceptRead?.(objectKey, res);
        if (interruption) return;
        const object = await SNAPSHOTS.get(objectKey);
        return object ? await sendObject(res, object) : refused(res, 404);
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
      DB.prepare('INSERT INTO rer_migrations(name, sha256) VALUES (?, ?)').bind(name, sha256(sql))));
    await DB.batch([
      DB.prepare("INSERT INTO components (id, name, display_order, created_at, updated_at) VALUES ('fixture-component', 'Fixture Checkout', 1, '2026-01-01', '2026-01-01')"),
      DB.prepare("INSERT INTO oa_bootstrap(singleton, claim_id, claimed_at) VALUES (1, 'archive-owner', 1)"),
      DB.prepare("INSERT INTO oa_operators(id, email, display_name, role, status, created_at) VALUES ('archive-owner', 'owner@example.test', 'Archive Owner', 'owner', 'active', 1)"),
      DB.prepare("INSERT INTO oa_tokens(id, token_hash, kind, operator_id, operator_version, return_to, created_at, expires_at) VALUES ('pending-link', 'fixture-digest', 'magic', 'archive-owner', 1, '/', 1, 4102444800000)"),
    ]);
    await SNAPSHOTS.put(key, bytes, { httpMetadata: metadata, customMetadata: tags });
    await SNAPSHOTS.put(secondKey, secondBytes);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    await writeFile(input, `CLOUDFLARE_ACCOUNT_ID=${account}\nCLOUDFLARE_API_TOKEN=${lease}\n`, { mode: 0o600 });
    const runExport = output => script('scripts/export.mjs', ['--remote', '--environment', 'fixture', '--env-file', input, '--out', output], {
      RER_MANAGED_CLOUDFLARE_ORIGIN: origin, CLOUDFLARE_API_BASE_URL: `${origin}/api/business/managed-cloudflare`,
    });
    const firstPage = ['GET', objects, 'per_page=1000'];
    const nextPage = ['GET', objects, 'per_page=1000&cursor=fixture%2B%2F%3D'];
    const getObject = encoded => ['GET', `${objects}/${encoded}`, undefined];
    const firstGet = getObject(encodedKey);
    const secondGet = getObject('public/%C3%A9.json');
    const r2Requests = () => requests.filter(([, path]) => path.startsWith(objects));
    const failures = stderr => stderr.split('\n').filter(line => line.startsWith(getFailure))
      .map(line => JSON.parse(line.slice(getFailure.length)));

    async function checkComplete(output, expectedBytes = [bytes, secondBytes]) {
      const manifest = JSON.parse(await readFile(join(output, 'manifest.json')));
      const entitiesBytes = await readFile(join(output, manifest.database.file));
      const { tables } = JSON.parse(entitiesBytes);
      assert.equal(manifest.format, 'lamp-export.v1');
      assert.equal(manifest.database.sha256, sha256(entitiesBytes));
      assert.equal(manifest.database.tables, tables.length);
      assert.equal(tables.some(table => table.name === 'rer_migrations'), false);
      assert.ok(tables.find(table => table.name === 'components').rows.some(row => row.id === 'fixture-component'));
      assert.deepEqual(manifest.skippedObjects, []);
      assert.deepEqual(manifest.objects.map(object => object.key), [key, secondKey]);
      for (const [index, entry] of manifest.objects.entries()) {
        const stored = await readFile(join(output, 'objects', entry.file));
        assert.deepEqual(stored, expectedBytes[index]);
        assert.equal(entry.size, stored.length);
        assert.equal(entry.sha256, sha256(stored));
      }
      assert.ok(!(await readdir(output)).includes('.incomplete'));
      return { manifest, tables };
    }

    async function expectIncomplete(name) {
      const output = join(temporary, name);
      const outcome = await runExport(output).catch(error => error);
      if (outcome.code === undefined) {
        const manifest = JSON.parse(await readFile(join(output, 'manifest.json')));
        assert.fail(`Export succeeded with ${manifest.objects.length} objects and skippedObjects ${JSON.stringify(manifest.skippedObjects)}.`);
      }
      assert.equal(outcome.code, 1);
      assert.doesNotMatch(outcome.stderr, /private provider error|disposable_archive_fixture|Cloudflare refused the scoped request/);
      const files = await readdir(output);
      assert.ok(files.includes('.incomplete'));
      assert.ok(!files.includes('manifest.json'));
      return outcome.stderr;
    }

    await t.test('plain export verifies and restores D1 and R2 with zero skips', async t => {
      const { stderr } = await runExport(archive);
      assert.equal(stderr, '');
      assert.equal(dataBatches, 1);
      assert.deepEqual(r2Requests(), [firstPage, nextPage, firstGet, secondGet]);
      assert.ok(requests.every(([, path]) => path === query || path.startsWith(objects)));
      assert.deepEqual(await readdir(recordDir), ['fixture.json']);

      const { manifest, tables } = await checkComplete(archive);
      const backup = tables.find(table => table.name === 'oa_tokens').rows.find(row => row.id === 'pending-link');
      assert.equal(typeof backup.revoked_at, 'number');
      assert.equal((await DB.prepare("SELECT revoked_at FROM oa_tokens WHERE id = 'pending-link'").first()).revoked_at, null);
      assert.deepEqual(manifest.objects[0].httpMetadata, metadata);
      assert.deepEqual(manifest.objects[0].customMetadata, tags);
      assert.deepEqual(manifest.objects[1].httpMetadata, {});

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
        const second = await restored.env.SNAPSHOTS.get(secondKey);
        assert.deepEqual(Buffer.from(await second.arrayBuffer()), secondBytes);
        assert.deepEqual(second.httpMetadata, {});
        assert.deepEqual(second.customMetadata, {});
        assert.equal(await restored.env.SNAPSHOTS.head(retiredKey), null);
      } finally { await restored.dispose(); }
      t.diagnostic(`Verified ${manifest.database.tables} D1 tables and ${manifest.objects.length} R2 objects with zero skips and matching sizes and SHA-256.`);
    });

    await t.test('a coded object conflict re-lists and recovers just the changed key', async () => {
      requests.length = 0;
      const newBytes = Buffer.from('{"updated":true,"privateFixtureObject":true}');
      interceptRead = async (objectKey, res) => {
        if (objectKey !== key) return;
        await SNAPSHOTS.put(key, newBytes, { httpMetadata: { contentType: 'application/json' }, customMetadata: { origin: 'updated' } });
        interceptRead = undefined;
        return platformFailure(res, 'managed_cloudflare_r2_provider_conflict', {
          success: false, errors: [{ code: 409, message: privateError }],
        });
      };
      const output = join(temporary, 'recovered');
      try {
        const { stderr } = await runExport(output).catch(async error => {
          assert.fail(`Export exited ${error.code} with ${JSON.stringify(await readdir(output))}. ${error.stderr.trim()}`);
        });
        assert.deepEqual(failures(stderr), [{
          key, attempt: 1, reason: 'HTTP 409', code: 'managed_cloudflare_r2_provider_conflict', requestId,
        }]);
        assert.doesNotMatch(stderr, /private provider error|privateFixtureObject/);
        assert.deepEqual(r2Requests(), [firstPage, nextPage, firstGet, firstPage, firstGet, secondGet]);
        const { manifest } = await checkComplete(output, [newBytes, secondBytes]);
        assert.deepEqual(manifest.objects[0].httpMetadata, { contentType: 'application/json' });
        assert.deepEqual(manifest.objects[0].customMetadata, { origin: 'updated' });
      } finally {
        interceptRead = undefined;
        await SNAPSHOTS.put(key, bytes, { httpMetadata: metadata, customMetadata: tags });
      }
    });

    await t.test('unavailable authority fails without refreshing the listing', async () => {
      for (const [name, platformReason, safeReason] of [
        ['authority-refused', 'verification_refused', 'verification_refused'],
        ['legacy-authority-refused', undefined, undefined],
        ['authority-unknown-reason', privateError, undefined],
      ]) {
        requests.length = 0;
        interceptRead = (_, res) => platformFailure(res, 'managed_cloudflare_unavailable', { reason: platformReason });
        const stderr = await expectIncomplete(name);
        const reason = 'Managed hosting authority unavailable (HTTP 409)';
        assert.deepEqual(failures(stderr), [{
          key, attempt: 1, reason, code: 'managed_cloudflare_unavailable', requestId,
          ...(safeReason ? { platformReason: safeReason } : {}),
        }], name);
        assert.deepEqual(r2Requests(), [firstPage, nextPage, firstGet], name);
      }
    });

    await t.test('ambiguous 409 responses keep only safe diagnostics and cannot trigger a refresh', async () => {
      for (const [name, read, safeId] of [
        ['unrecognized-envelope', res => platformFailure(res, privateError, {
          success: false, errors: [{ code: 409, message: privateError }], reason: privateError,
        }, privateError), undefined],
        ['malformed-envelope', res => res.writeHead(409, {
          'Content-Type': 'application/json', 'X-Request-Id': requestId,
        }).end(`{"reason":"${privateError}`), requestId],
        ['missing-envelope', res => res.writeHead(409).end(), undefined],
        ['oversized-envelope', res => {
          res.writeHead(409, { 'Content-Type': 'application/json', 'X-Request-Id': 'a'.repeat(1024) });
          // Send a chunked envelope without closing it, including a plausible
          // conflict code before the oversized content.
          res.write('{"code":"managed_cloudflare_r2_provider_conflict","error":"');
          res.write(privateError.repeat(10_000));
          return res;
        }, undefined],
      ]) {
        requests.length = 0;
        interceptRead = (_, res) => read(res);
        const stderr = await expectIncomplete(name);
        assert.deepEqual(failures(stderr), [{
          key, attempt: 1, reason: 'HTTP 409', ...(safeId ? { requestId: safeId } : {}),
        }], name);
        assert.deepEqual(r2Requests(), [firstPage, nextPage, firstGet], name);
      }
    });

    await t.test('successful validator drift and a legacy numeric conflict share the three-GET bound', async () => {
      requests.length = 0;
      let change = 0;
      interceptRead = async (objectKey, res) => {
        assert.equal(objectKey, key);
        change += 1;
        await SNAPSHOTS.put(key, `privateFixtureObject ${change}`);
        if (change === 2) return refused(res, 409);
        return sendObject(res, await SNAPSHOTS.get(key));
      };
      try {
        const stderr = await expectIncomplete('unstable');
        assert.ok(stderr.includes(`Managed R2 object ${JSON.stringify(key)}: ETag mismatch after 3 GET attempts.`), stderr);
        assert.doesNotMatch(stderr, /privateFixtureObject/);
        assert.deepEqual(failures(stderr), [
          { key, attempt: 1, reason: 'ETag mismatch' },
          { key, attempt: 2, reason: 'HTTP 409' },
          { key, attempt: 3, reason: 'ETag mismatch' },
        ]);
        assert.deepEqual(r2Requests(), [firstPage, nextPage, firstGet, firstPage, firstGet, firstPage, firstGet]);
      } finally {
        interceptRead = undefined;
        await SNAPSHOTS.put(key, bytes, { httpMetadata: metadata, customMetadata: tags });
      }
    });

    await t.test('a deleted key is logged and an absent fresh listing fails closed', async () => {
      requests.length = 0;
      await SNAPSHOTS.put(retiredKey, 'rotating snapshot');
      interceptRead = async objectKey => {
        if (objectKey === retiredKey) await SNAPSHOTS.delete(retiredKey);
      };
      try {
        const stderr = await expectIncomplete('deleted');
        assert.ok(stderr.includes(`Managed R2 object ${JSON.stringify(retiredKey)}: HTTP 404 on GET attempt 1, then absent from a fresh listing.`), stderr);
        assert.deepEqual(failures(stderr), [{ key: retiredKey, attempt: 1, reason: 'HTTP 404' }]);
        assert.deepEqual(r2Requests(), [firstPage, nextPage, firstGet, secondGet, getObject(retiredKey), firstPage, nextPage]);
      } finally {
        interceptRead = undefined;
        await SNAPSHOTS.delete(retiredKey);
      }
    });

    await t.test('a still-listed 404 is bounded', async () => {
      requests.length = 0;
      interceptRead = (_, res) => refused(res, 404);
      const stderr = await expectIncomplete('still-listed');
      assert.ok(stderr.includes(`Managed R2 object ${JSON.stringify(key)}: HTTP 404 after 3 GET attempts.`), stderr);
      assert.deepEqual(failures(stderr), [1, 2, 3].map(attempt => ({ key, attempt, reason: 'HTTP 404' })));
      assert.deepEqual(r2Requests(), [firstPage, nextPage, firstGet, firstPage, firstGet, firstPage, firstGet]);
      assert.ok(await SNAPSHOTS.head(key));
    });

    await t.test('a failed refresh names the key and leaves the archive incomplete', async () => {
      requests.length = 0;
      interceptRead = (_, res) => {
        listStatus = 503;
        return refused(res, 409);
      };
      try {
        const stderr = await expectIncomplete('refresh-refused');
        assert.ok(stderr.includes(`Managed R2 object ${JSON.stringify(key)}: HTTP 409 on GET attempt 1, then fresh listing failed (HTTP 503).`), stderr);
        assert.deepEqual(failures(stderr), [{ key, attempt: 1, reason: 'HTTP 409' }]);
        assert.deepEqual(r2Requests(), [firstPage, nextPage, firstGet, firstPage]);
      } finally {
        listStatus = 200;
      }
    });

    for (const [name, read, reason] of [
      ['refused', (_, res) => refused(res, 403, 'private provider error'), 'HTTP 403'],
      ['connection-lost', (_, res) => res.destroy(), 'request incomplete'],
      ['weak-etag', async (_, res) => {
        const object = await SNAPSHOTS.head(key);
        return res.writeHead(200, { etag: `W/${object.httpEtag}` }).end(bytes);
      }, 'missing or invalid ETag'],
      ['short-body', async (_, res) => {
        const object = await SNAPSHOTS.head(key);
        return res.writeHead(200, { etag: object.httpEtag }).end('privateFixtureObject');
      }, 'size mismatch'],
    ]) {
      await t.test(`${name} GET fails once and records only the key, attempt and reason`, async () => {
        requests.length = 0;
        interceptRead = read;
        const stderr = await expectIncomplete(name);
        assert.ok(stderr.includes(`Managed R2 object ${JSON.stringify(key)}: ${reason} on GET attempt 1.`), stderr);
        assert.doesNotMatch(stderr, /privateFixtureObject/);
        assert.deepEqual(failures(stderr), [{ key, attempt: 1, reason }]);
        assert.deepEqual(r2Requests(), [firstPage, nextPage, firstGet]);
      });
    }

    await t.test('provider-ambiguous and normalized keys remain refused', async () => {
      interceptRead = undefined;
      await SNAPSHOTS.put(escapedKey, 'escaped');
      firstKey = escapedKey;
      const refusedPath = await expectIncomplete('provider-ambiguous-path');
      assert.deepEqual(failures(refusedPath), [{ key: escapedKey, attempt: 1, reason: 'HTTP 400' }]);

      await SNAPSHOTS.put(dotKey, bytes);
      firstKey = dotKey;
      requests.length = 0;
      const unsafe = await expectIncomplete('normalized-key');
      assert.match(unsafe, /object key/);
      assert.deepEqual(r2Requests(), [firstPage]);
      assert.deepEqual(failures(unsafe), []);
    });
    assert.deepEqual(fixtureErrors, []);
  } finally {
    if (server.listening) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    await platform.dispose();
  }
});
