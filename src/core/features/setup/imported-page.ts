import { AuthError } from '@runeditrun/rer/modules/operator-auth';
import { parseFirstRun } from '../../../../management/integration/first-run';
import { pageDefaults } from './page-defaults';
import type { AppServices } from '../../app/services';
import type { AppBindings } from '../../app/types';
import { pageSettingsSchema } from '../../shared/schemas';
import { createSetupRepository } from './repository';

type Auth = Awaited<ReturnType<AppServices['signInAuth']>>;

function pageInitializer(env: AppBindings) {
  const sender = env.MAIL_PROVIDER === 'rer' ? env.MAIL_FROM : env.MAIL_PROVIDER === 'none' ? '' : env.MAIL_FROM_ADDRESS;
  if (sender === undefined) throw new AuthError('invalid_page_setup', 400);
  const page = pageSettingsSchema.parse({
    pageName: env.LAMP_PAGE_NAME, tagline: env.LAMP_PAGE_TAGLINE, timezone: env.LAMP_PAGE_TIMEZONE,
    accentColor: env.LAMP_ACCENT_COLOR || pageDefaults.LAMP_ACCENT_COLOR, hostname: env.LAMP_PAGE_HOST,
    footerCreditEnabled: true, mailFromAddress: sender,
  });
  new Intl.DateTimeFormat('en', {timeZone: page.timezone});
  const layout = parseFirstRun(env.LAMP_FIRST_RUN);
  const setupRepository = createSetupRepository(env.DB);
  return () => setupRepository.initializeImportedPage({
    pageName: page.pageName, pageTagline: page.tagline, pageTimezone: page.timezone,
    pageAccentColor: page.accentColor, pageHost: page.hostname, mailFromAddress: sender,
  }, layout);
}

// Generic projects receive the setup answers as bindings. Native and built-in
// installs already applied their page initializer and omit these bindings.
export function importedBootstrap(auth: Auth, env: AppBindings): Auth {
  if (env.LAMP_PAGE_NAME === undefined) return auth;
  return {
    ...auth,
    async bootstrap(request, input) {
      let initialize;
      try { initialize = pageInitializer(env); }
      catch { throw new AuthError('invalid_page_setup', 400); }
      if (!env.OWNER_DISPLAY_NAME?.trim()) throw new AuthError('invalid_page_setup', 400);

      // Only a verified claim (including a retry after an interrupted write)
      // may initialize a page. Neither statement replaces an existing choice.
      const result = await auth.bootstrap(request, {...input, displayName: env.OWNER_DISPLAY_NAME}).catch(async error => {
        if (error instanceof AuthError && error.code === 'already_initialized') await initialize();
        throw error;
      });
      await initialize();
      return result;
    },
  };
}
