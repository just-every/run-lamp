import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseFirstRun } from '../../management/integration/first-run.ts';
import { companyContent } from '../../src/core/features/setup/company-content.ts';

export { parseFirstRun };

export async function savedCompany(root) {
  const { content } = JSON.parse(await readFile(join(root, 'src/first-run.json'), 'utf8'));
  return content;
}

export async function companyFirstRun(root, answers) {
  const company = answers ?? await savedCompany(root);
  return company ? companyContent(company) : undefined;
}

export function resolveFirstRun(answer, company) {
  const layout = parseFirstRun(answer);
  if (layout === null || !company) return layout;
  const components = answer?.trim() ? [] : company.components;
  return {
    ...layout,
    components: [...layout.components, ...components.map(component => component.name)],
    company: {
      supportEmail: company.supportEmail, contactUrl: company.contactUrl,
      descriptions: Object.fromEntries(components.filter(component => component.description)
        .map(component => [component.name, component.description])),
    },
  };
}


import { zeroSetupOwner } from '@runeditrun/rer/internal/onboarding/local/owner.mjs';
import { displayName } from '@runeditrun/rer/internal/modules/operator-auth/accounts/admin.mjs';
import { bindSql } from '../signin-link/database.mjs';

export const pageProfileFields = ['LAMP_PAGE_NAME', 'LAMP_PAGE_TAGLINE', 'LAMP_ACCENT_COLOR', 'LAMP_PAGE_TIMEZONE'];

// A trial or earlier setup can already have written a profile without opening
// the page. Replace only this checkout's own previous, unedited first draft.
export function adoptUnfinishedPage(previous, input) {
  const before = pageProfileFields.map(field => previous?.[field]);
  const after = pageProfileFields.map(field => input[field]);
  if (!before.every(value => typeof value === 'string') || before.every((value, i) => value === after[i])) return '';
  return bindSql(`UPDATE page_settings SET page_name=?, tagline=?, accent_color=?, timezone=?, updated_at=?
    WHERE id='default' AND page_name=? AND tagline=? AND accent_color=? AND timezone=?
      AND NOT EXISTS (SELECT 1 FROM audit_entries WHERE entity_type='page-settings' AND entity_id='default' AND action='updated')
      AND NOT EXISTS (SELECT 1 FROM setup_readiness WHERE step IN ('first-run','first-run-publishing','first-run-started'));`,
  ...after, new Date().toISOString(), ...before);
}

// Base has already renamed the checkout's zero-setup owner email in place.
// Finish only that placeholder identity and retain a name the owner has edited.
export function adoptTrialOwnerName(checkout, previous, input) {
  const placeholder = zeroSetupOwner(checkout);
  if (previous?.SETUP_OPERATOR_EMAIL !== placeholder || input.SETUP_OPERATOR_EMAIL === placeholder
      || previous.OWNER_DISPLAY_NAME !== 'Owner') return '';
  return bindSql(`UPDATE oa_operators SET display_name=?
    WHERE id=(SELECT claim_id FROM oa_bootstrap WHERE singleton=1) AND role='owner' AND status='active'
      AND email=? AND display_name='Owner'
      AND NOT EXISTS (SELECT 1 FROM setup_readiness WHERE step IN ('first-run','first-run-publishing','first-run-started'));`,
  displayName(input.OWNER_DISPLAY_NAME), input.SETUP_OPERATOR_EMAIL);
}
