import { join, resolve } from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { accentColor, firstRunReviewQuery, setupPageSettingsStatement, stageFirstRunStatement } from '../ops-config.mjs';
import { sqlDatabase, wranglerDatabase } from '../signin-link/database.mjs';
import { awaitFirstRunPublication, readFirstRunState } from './first-run-publication.mjs';
import { adoptTrialOwnerName, adoptUnfinishedPage, resolveFirstRun } from './first-run.mjs';
import { retireOwnerClaimSession } from '@runeditrun/rer/internal/cli/deploy-claim-session.mjs';

async function postAuth(context, path, body) {
  const response = await fetch(new URL(path, context.origin), {
    method: 'POST', signal: context.signal, redirect: 'manual',
    headers: { Origin: context.origin, 'Content-Type': 'application/json', 'X-Lamp-Resume-First-Run': '1' },
    body: JSON.stringify(body),
  });
  if (path === '/auth/bootstrap' && response.status === 409 && (await response.json()).error === 'already_initialized') return;
  await response.body?.cancel();
  if (response.status !== 303) throw Error(`Lamp setup could not complete ${path} (HTTP ${response.status}).`);
  // The installer has finished using this session. The owner gets a separate entry.
  await retireOwnerClaimSession(fetch, response, context.origin, () => {
    throw Error('Lamp setup could not sign out its temporary installer session.');
  });
}

export async function nativeOwner(context) {
  const { origin, input, vars, signal, store } = context;
  if (context.demo) {
    await postAuth(context, '/auth/bootstrap', { token: vars.SETUP_TOKEN, displayName: 'Demo owner', returnTo: '/app' });
    await store.step('Disposable demo owner claimed');
    return;
  }

  // A zero-setup dev trial has only a placeholder owner and page. Keep its
  // website editor available until a real setup supplies the company answers.
  const explicit = Boolean(context.firstRunAnswer?.trim());
  const trial = process.env.RER_SETUP_LOCAL_DEFAULTS === '1' && !explicit;
  const layout = trial ? null : resolveFirstRun(context.firstRunAnswer, context.companyFirstRun);
  const status = await fetch(new URL('/setup/status', origin), { signal, redirect: 'error' });
  await status.body?.cancel();
  if (![200, 409, 503].includes(status.status)) throw context.fail('setup');
  const persistence = resolve(context.root, context.env?.RER_STATE_DIR ?? process.env.RER_STATE_DIR ?? '.wrangler/state');
  const configFile = join(context.root, 'wrangler.jsonc');
  const db = sqlDatabase(wranglerDatabase({ config: configFile, remote: false, persistence, cwd: context.root, signal }));
  if (status.status === 200 && await readFirstRunState(origin, signal) === 'claimed') {
    const page = await db.prepare("SELECT accent_color FROM page_settings WHERE id='default'").first();
    if (!page?.accent_color) throw Error('The existing status page has no saved accent colour.');
    if (context.setupAnswers) context.setupAnswers.LAMP_ACCENT_COLOR = accentColor(page.accent_color);
    context.setupDestination = '/app';
    await store.step('Existing owner and page preserved');
    if (input.LAMP_ACCENT_COLOR) await store.step('Your existing accent colour was kept. You can change it in Settings → Look.');
    return;
  }

  const bindings = { ...JSON.parse(await readFile(join(context.root, 'dist/server/wrangler.json'), 'utf8')).vars, ...vars };
  const config = {
    pageName: input.LAMP_PAGE_NAME, pageTagline: input.LAMP_PAGE_TAGLINE,
    pageAccentColor: accentColor(input.LAMP_ACCENT_COLOR), pageTimezone: input.LAMP_PAGE_TIMEZONE,
    pageHost: bindings.LAMP_PAGE_HOST,
    mailFromAddress: bindings.MAIL_PROVIDER === 'rer' ? bindings.MAIL_FROM : bindings.MAIL_FROM_ADDRESS,
  };
  const statements = [setupPageSettingsStatement(config)];
  if (!trial) {
    const update = adoptUnfinishedPage(context.previousProfile, { ...input, LAMP_ACCENT_COLOR: config.pageAccentColor });
    if (update) statements.push(update);
    const name = adoptTrialOwnerName(await realpath(context.root), context.previousProfile, input);
    if (name) statements.push(name);
    statements.push(stageFirstRunStatement(layout, explicit || Boolean(context.companyFirstRun), { preserveReview: !explicit }));
  }
  await context.run('Saving the status page', 'pnpm', ['exec', 'wrangler', 'd1', 'execute', 'DB', '--local',
    '--config', configFile, '--persist-to', persistence, '--command', statements.join('\n')],
  { cwd: context.root, step: 'setup' });

  // A restored installation may have requested manual review without this
  // checkout having saved its setup answers. Honor the persisted decision.
  const review = trial || Boolean((await db.prepare(firstRunReviewQuery).first()).review);
  const resume = bounded => postAuth({ ...context, signal: bounded }, '/auth/bootstrap', {
    token: vars.SETUP_TOKEN, displayName: input.OWNER_DISPLAY_NAME, returnTo: '/app',
  });
  if (status.status === 409 || !review) await resume(signal);
  if (!review) {
    await awaitFirstRunPublication(origin, signal, resume);
    context.setupDestination = '/app';
  }
  await store.step(!review ? 'Owner and published status page are ready' : 'Owner and page are ready for first-run review');
}
