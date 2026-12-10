import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { query } from '@runeditrun/rer/internal/modules/deploy-kit/migrations.mjs';

// Wrangler's own ledger for the core migrations (no custom migrations_table is set for migrations/core).
export const coreLedgerQuery = "SELECT name FROM d1_migrations ORDER BY name";
const coreLedger = "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);";
const observationLedger = "CREATE TABLE IF NOT EXISTS rer_migrations (name TEXT PRIMARY KEY, sha256 TEXT NOT NULL);";
const literal = value => `'${value.replaceAll("'", "''")}'`;
const observation = (name, bytes) => {
  const hash = createHash("sha256").update(bytes).digest("hex");
  return `INSERT OR IGNORE INTO rer_migrations (name, sha256) VALUES (${literal(name)}, ${literal(hash)});`;
};

export function shippedMigrations(directory = "migrations/core") {
  return readdirSync(directory).filter(name => name.endsWith(".sql")).sort();
}

/** The names in `wrangler d1 execute --json` output for coreLedgerQuery. */
export function ledgerNames(output) {
  let parsed;
  try { parsed = JSON.parse(output); } catch { throw new Error("Setup could not read the migration ledger back from D1: wrangler did not return JSON."); }
  return namesFromResults(parsed);
}

function namesFromResults(parsed) {
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  if (!entries.length || entries.some(entry => entry?.success !== true || !Array.isArray(entry.results)
    || entry.results.some(row => typeof row?.name !== "string"))) {
    throw new Error("Setup could not confirm applied migrations from D1's ledger.");
  }
  return entries.flatMap(entry => entry.results.map(row => row.name));
}

/** Setup is complete only when every shipped migration is recorded as applied. */
export function assertMigrationsApplied(shipped, applied, reason = "the migration apply did not finish") {
  const recorded = new Set(applied);
  const missing = shipped.filter(name => !recorded.has(name));
  if (!missing.length) return;
  const label = name => name.replace(/_.*$/, "");
  const range = missing.length > 1 ? `${label(missing[0])}-${label(missing.at(-1))}` : label(missing[0]);
  throw new Error(`Setup stopped: ${shipped.length - missing.length} of ${shipped.length} migrations are applied; ${missing.length} are missing (${range}): ${missing.join(", ")}. ${reason}; no page settings were written, and the install is left in place for a later retry.`);
}

/** Mirror only D1-confirmed core files; retries/backfills never replace a recorded hash. */
export function observationLedgerSql(shipped, applied, directory = "migrations/core") {
  const recorded = new Set(applied);
  return [observationLedger, ...shipped.filter(name => recorded.has(name)).map(name => observation(name, readFileSync(join(directory, name))))].join("\n");
}

/** Each D1 query batch commits its ordered files and both ledgers together.
 * An interrupted install can resume from these same names through Wrangler. */
export async function applyFreshMigrations(api, databaseId) {
  const directory = "migrations/core";
  const shipped = shippedMigrations(directory);
  // Leave room for the ledger writes while grouping small files. A larger file
  // stays a single request, just as on Wrangler's existing-install path.
  const targetBytes = 80_000;
  let batch = `${coreLedger}\n${observationLedger}\n`;
  for (const name of shipped) {
    const bytes = readFileSync(join(directory, name));
    const migration = `${bytes.toString('utf8')}\n;\nINSERT INTO d1_migrations (name) VALUES (${literal(name)});\n${observation(name, bytes)}\n`;
    if (batch && Buffer.byteLength(batch) + Buffer.byteLength(migration) > targetBytes) {
      await query(api, databaseId, batch);
      batch = '';
    }
    batch += migration;
  }
  await query(api, databaseId, batch);
  const applied = namesFromResults(await query(api, databaseId, coreLedgerQuery));
  assertMigrationsApplied(shipped, applied, "D1 did not confirm the fresh migration batches");
  console.log(`Cloudflare confirmed ${shipped.length} core migrations on the new database.`);
}

/** Apply the shipped core migrations to the configured remote D1 and record them in the
 * observation ledger. Wrangler applies migrations individually. A clean exit can still leave a
 * partial ledger, so resume here rather than making the owner deploy twice. */
export function applyShippedMigrations(wrangler, config) {
  const shipped = shippedMigrations();
  let previous = 0;
  for (let pass = 1; pass <= 5; pass += 1) {
    let applyError;
    try {
      wrangler(["d1", "migrations", "apply", "DB", "--remote", "--config", config], { timeout: 180_000, env: { ...process.env, CI: "true" } });
    } catch (error) {
      // A failed command may still have committed earlier files. Read back and
      // record that subset before surfacing the failure; a later run resumes.
      applyError = error;
    }
    const applied = ledgerNames(wrangler(["d1", "execute", "DB", "--remote", "--json", "--config", config, "--command", coreLedgerQuery], { timeout: 30_000 }));
    wrangler(["d1", "execute", "DB", "--remote", "--config", config, "--command", observationLedgerSql(shipped, applied)], { timeout: 30_000 });
    if (applyError) throw applyError;
    const recorded = new Set(applied);
    const count = shipped.filter(name => recorded.has(name)).length;
    if (count === shipped.length) return count;
    if (count <= previous || pass === 5) {
      assertMigrationsApplied(shipped, applied, count <= previous ? "the latest pass made no progress" : "the five-pass migration budget was reached");
    }
    console.log(`Cloudflare applied ${count} of ${shipped.length} migrations; setup is continuing with pass ${pass + 1} of 5 to apply the rest.`);
    previous = count;
  }
}
