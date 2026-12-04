import type { OperatorAuth } from '@runeditrun/rer/modules/operator-auth';
import { createBusinessSettings } from '../../../modules/business-settings/index.ts';
import type { AppBindings } from '../app/types.ts';

export function lampBusinessSettings(bindings: AppBindings, team?: OperatorAuth['businessTeam']) {
  return createBusinessSettings({
    db: bindings.DB,
    trust: bindings.RER_BUSINESS_TRUST ?? null,
    business: { settings: 1, values: ['display_name'], team: { roles: { admin: 'admin', member: 'member' } } },
    team,
  });
}
