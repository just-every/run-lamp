import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { resolveProject } from '@runeditrun/rer/internal/cli/project.mjs';
import { setupInput } from '@runeditrun/rer/internal/cli/setup-input.mjs';
import { withFirstRun } from '@runeditrun/rer/modules/first-run';
import { setupPageSettingsStatement } from '../../scripts/ops-config.mjs';
import { database, load } from '../operator-readiness/runtime.mjs';

const longOfferPrefix = 'Harbour and offshore navigation '.repeat(4);
const longOffers = [longOfferPrefix + 'for pilots', longOfferPrefix + 'for crews'];
const content = {
  name: 'Harbour Light', timeZone: 'Europe/London', email: 'support@example.com',
  website: 'https://harbour.example.com/contact',
  offers: [{ name: "Captain's dispatch" }, { name: 'Tide reports' }, { name: 'TIDE REPORTS' }, ...longOffers.map(name => ({ name }))],
};
const ownerSettings = {
  pageName: 'Harbour service status', pageTimezone: 'Europe/Dublin', pageAccentColor: '#186155',
  pageTagline: '', pageHost: 'status.example.com', mailFromAddress: '',
};

test('Lamp’s pinned rer accepts company answers and fills its native setup fields', async t => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const directory = await mkdtemp(join(root, '.lamp-company-answers-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const answers = join(directory, 'answers.json');
  await writeFile(answers, JSON.stringify({
    SETUP_OPERATOR_EMAIL: 'owner@example.com',
    OWNER_DISPLAY_NAME: 'Workshop Owner',
    LAMP_PAGE_TAGLINE: 'Service status',
    LAMP_ACCENT_COLOR: '#236354',
    MAIL_PROVIDER: 'none',
    company: content,
  }), { mode: 0o600 });
  const project = await resolveProject(root);
  const input = await setupInput(project, { answers: relative(root, answers), nonInteractive: true },
    {}, AbortSignal.timeout(5_000), { out: { progress() {} } });
  assert.equal(input.LAMP_PAGE_NAME, content.name);
  assert.equal(input.LAMP_PAGE_TIMEZONE, content.timeZone);
  assert.equal(input.LAMP_ACCENT_COLOR, '#236354');
  assert.deepEqual(project.company.given.offers, content.offers);
});

async function installation(t) {
  const directory = await mkdtemp(join(tmpdir(), 'lamp-first-content-'));
  const { db, runtime, execute } = await database(directory);
  t.after(async () => {
    try { await runtime.dispose(); } finally { await rm(directory, { recursive: true, force: true }); }
  });
  await execute(setupPageSettingsStatement(ownerSettings));
  const { applyCompanyPage } = await load('src/core/features/setup/company-page.ts');
  const apply = (input, publish = async () => {}) => applyCompanyPage(db, input, publish);
  return { db, execute, apply };
}

const page = db => db.prepare("SELECT page_name, timezone, accent_color, theme FROM page_settings WHERE id='default'").first();
const components = async db => (await db.prepare('SELECT * FROM components ORDER BY display_order, id').all()).results;
const count = (db, table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first('n');
const revision = db => db.prepare("SELECT requested_revision FROM public_snapshot_work WHERE id='default'").first('requested_revision');

test('Company first content retries a failed transaction, seeds each public component once and audits the installer', async t => {
  const { db, execute, apply } = await installation(t);
  const before = await page(db);
  const originalRevision = await revision(db);
  const worker = { fetch: async () => new Response('ready') };
  const start = () => withFirstRun(worker, { content, apply: (_env, answers) => apply(answers) });
  const request = new Request('https://status.example.com/');
  const fetch = handler => handler.fetch(request, { DB: db }, {});
  const first = start();

  await first.fetch(request, { DB: db, RER_DEMO: '1' }, {});
  assert.equal(await count(db, 'components'), 0);
  assert.equal(await db.prepare("SELECT 1 FROM sqlite_schema WHERE name='rer_first_run'").first(), null);

  await execute("CREATE TRIGGER reject_component BEFORE INSERT ON components WHEN NEW.name='Tide reports' BEGIN SELECT RAISE(ABORT, 'blocked component'); END;");
  await assert.rejects(fetch(first), /blocked component/);
  assert.deepEqual(await components(db), []);
  assert.deepEqual(await page(db), before);
  assert.equal(await revision(db), originalRevision);
  assert.equal(await count(db, 'audit_entries'), 0);
  assert.equal(await count(db, 'rer_first_run'), 0);
  await execute('DROP TRIGGER reject_component');

  await Promise.all([fetch(first), fetch(start())]);
  const seeded = await components(db);
  assert.deepEqual(seeded.slice(0, 2).map(row => row.name), ["Captain's dispatch", 'Tide reports']);
  const shortened = seeded.slice(2);
  assert.deepEqual(shortened.map(row => row.description), longOffers, 'long offers retain their full names in order');
  assert.equal(new Set(shortened.map(row => row.name)).size, 2);
  assert.ok(shortened.every(row => row.name.length <= 120));
  for (const row of seeded) {
    assert.equal(row.internal, 0);
    assert.equal(await db.prepare('SELECT state FROM component_claim_events WHERE component_id=?').bind(row.id).first('state'), 'Operational');
    assert.equal(await db.prepare('SELECT new_state FROM component_state_history WHERE component_id=?').bind(row.id).first('new_state'), 'Operational');
  }
  const settings = await page(db);
  const { publicFooter } = JSON.parse(settings.theme);
  assert.equal(publicFooter.supportEmail, content.email);
  assert.equal(publicFooter.contactUrl, content.website);
  assert.equal(settings.page_name, ownerSettings.pageName);
  assert.equal(settings.timezone, ownerSettings.pageTimezone);
  assert.equal(settings.accent_color, ownerSettings.pageAccentColor);
  const audits = async () => (await db.prepare("SELECT * FROM audit_entries WHERE action='first_run.applied'").all()).results;
  const installed = await audits();
  assert.equal(installed.length, 1);
  assert.equal(installed[0].operator_id, null);
  assert.equal(JSON.parse(installed[0].payload_json).components, seeded.length);
  assert.equal(await count(db, 'rer_first_run'), 1);
  assert.equal(await count(db, 'setup_readiness'), 1);
  const installedRevision = await revision(db);
  assert.ok(installedRevision > originalRevision);

  await apply(content);
  await fetch(start());
  assert.deepEqual(await components(db), seeded, 'IDs, order and timestamps survive replay');
  assert.deepEqual(await audits(), installed, 'one installer action even when multiple isolates start');
  assert.deepEqual(await page(db), settings);
  assert.equal(await revision(db), installedRevision, 'replay does not invalidate the saved public page');
});

test('A contact-only setup leaves the wizard open and a later website supplies a component', async t => {
  const { db, apply } = await installation(t);
  await apply({ name: content.name }, async () => assert.fail('no content to publish'));
  assert.equal(await count(db, 'audit_entries'), 0);
  await apply({ email: content.email });
  assert.equal(JSON.parse((await page(db)).theme).publicFooter.supportEmail, content.email);
  assert.equal(await count(db, 'setup_readiness'), 0, 'the owner can still choose components');
  await apply({ ...content, offers: [] });
  assert.deepEqual((await components(db)).map(row => row.name), ['harbour.example.com']);
  assert.equal(await count(db, 'setup_readiness'), 1);

  const { companyContent } = await load('src/core/features/setup/company-content.ts');
  for (const host of ['xn--fsqu00a.xn--fiqs8s', 'example.com.', '203.0.113.2']) {
    const website = 'https://' + host;
    const result = companyContent({ website });
    assert.equal(result.components[0].name, host);
    assert.equal(result.contactUrl, website);
  }
  assert.throws(() => companyContent({ website: 'ftp://example.com' }));
});

test('Company setup publishes a support mailbox with valid punctuation', async t => {
  const { db, apply } = await installation(t);
  const email = 'status!team%ops@example.com';
  await apply({ ...content, email });
  const { publicFooter } = JSON.parse((await page(db)).theme);
  assert.equal(publicFooter.supportEmail, email);
  const { publicSupportBlock } = await load('src/core/features/public-snapshot/public-footer.ts');
  assert.ok(publicSupportBlock(publicFooter).includes('href="mailto:status!team%25ops@example.com"'));
  assert.equal(await count(db, 'setup_readiness'), 1);
});

test('First content respects the owner’s catalogue and individual footer settings, including a completed empty page', async t => {
  const { db, execute, apply } = await installation(t);
  const theme = { publicFooter: { supportEmail: 'desk@example.com', showOperatorSignIn: false } };
  await db.prepare("UPDATE page_settings SET theme=? WHERE id='default'").bind(JSON.stringify(theme)).run();
  await execute("INSERT INTO components(id,name,display_order,created_at,updated_at) VALUES ('owner-component','Live harbour camera',9,'2026-01-01','2026-01-01')");
  const owned = await components(db);
  await db.prepare("INSERT INTO setup_readiness(step,evidence_key,checked_at) VALUES ('first-run-publishing','owner',?)").bind(new Date().toISOString()).run();
  const worker = withFirstRun({ fetch: () => new Response('ready') }, { content, apply: (_env, answers) => apply(answers) });
  const fetch = () => worker.fetch(new Request('https://app.example.com/app'), { DB: db }, {});
  await assert.rejects(fetch(), /owner is publishing/);
  assert.equal(await count(db, 'rer_first_run'), 0);
  assert.equal(await count(db, 'audit_entries'), 0);
  await execute("UPDATE setup_readiness SET checked_at='2000-01-01T00:00:00.000Z' WHERE step='first-run-publishing'");
  await fetch();
  assert.equal(await count(db, 'rer_first_run'), 1);
  assert.deepEqual(await components(db), owned);
  const footer = JSON.parse((await page(db)).theme).publicFooter;
  assert.equal(footer.supportEmail, theme.publicFooter.supportEmail);
  assert.equal(footer.showOperatorSignIn, false);
  assert.equal(footer.contactUrl, content.website);

  await execute("INSERT OR IGNORE INTO setup_readiness(step,evidence_key,checked_at) VALUES ('first-run','complete','2026-01-01')");
  await execute("DELETE FROM components; UPDATE page_settings SET theme='{}' WHERE id='default'");
  const empty = await page(db);
  const clearedRevision = await revision(db);
  await apply({ ...content, email: 'new@example.com', offers: [{ name: 'New offer' }] });
  assert.deepEqual(await components(db), []);
  assert.deepEqual(await page(db), empty);
  assert.equal(await revision(db), clearedRevision, 'a repeated setup leaves deliberate owner deletions intact');
});

test('Explicitly cleared public contact settings survive company setup', async t => {
  const { db, apply } = await installation(t);
  await db.prepare("UPDATE page_settings SET theme=? WHERE id='default'").bind('{"publicFooter":{"supportEmail":""}}').run();
  await apply(content);
  assert.deepEqual(JSON.parse((await page(db)).theme).publicFooter, { supportEmail: '', contactUrl: content.website });
});

test('A failed snapshot is retried from the saved catalogue before setup completes', async t => {
  const { db, apply } = await installation(t);
  const request = new Request('https://app.example.com/app');
  const start = (input, publish) => withFirstRun({ fetch: () => new Response('ready') }, {
    content: input, apply: (_env, answers) => apply(answers, publish),
  }).fetch(request, { DB: db }, {});
  await assert.rejects(start(content, async () => { throw new Error('snapshot unavailable'); }), /snapshot unavailable/);
  const staged = await components(db);
  assert.equal(staged.length, 4);
  assert.equal(await count(db, 'rer_first_run'), 0);
  assert.equal(await count(db, 'setup_readiness'), 0);

  // An owner who starts publishing after staging also retains the lease.
  await assert.rejects(start(content, async () => {
    await db.prepare("INSERT INTO setup_readiness VALUES ('first-run-publishing','owner',?)").bind(new Date().toISOString()).run();
  }), /owner is publishing/);
  assert.equal(await count(db, 'rer_first_run'), 0);
  assert.equal(await db.prepare("SELECT 1 FROM setup_readiness WHERE step='first-run'").first(), null);
  await db.prepare("DELETE FROM setup_readiness WHERE step='first-run-publishing'").run();

  let published = false;
  await start({ offers: [{ name: 'Late change' }] }, async () => {
    assert.deepEqual(await components(db), staged);
    assert.equal(await count(db, 'setup_readiness'), 0);
    published = true;
  });
  assert.ok(published);
  assert.equal(await count(db, 'setup_readiness'), 1);
  assert.equal(await count(db, 'rer_first_run'), 1);
  assert.equal(await db.prepare("SELECT count(*) AS n FROM audit_entries WHERE action='first_run.applied'").first('n'), 1);
});
