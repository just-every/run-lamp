import type { Hono } from 'hono';
import { verifyRerGrant } from '../../../../modules/import-kit/src/door';
import { OWNER_CLAIM_STATUS_PATH, ownerClaimStatusResponse, type OwnerClaimStatusOptions } from '../../../base/owner-claim-status';
import { businessOwnerTrust } from '../../platform/auth/claim';
import type { AppBindings, AppEnv } from '../../app/types';
import { createImportDoorRepository } from '../statuspage-import/door.repository';

/** A repeatable authenticated observation, never a bootstrap or settings mutation. */
export function registerOwnerClaimStatus(app: Hono<AppEnv>, bindings: AppBindings) {
  const door = createImportDoorRepository(bindings.DB);
  app.all(OWNER_CLAIM_STATUS_PATH, async c => {
    const options: OwnerClaimStatusOptions = {
      trust: () => null, doorKey: '', verify: verifyRerGrant, db: bindings.DB, deployment: bindings,
    };
    if (c.req.method === 'POST') {
      try {
        // Lamp derives the current mailbox and permanent door key from its native store.
        const trust = await businessOwnerTrust(bindings);
        if (trust) {
          options.doorKey = await door.key(bindings);
          options.trust = () => trust.claim;
        }
      } catch (error) {
        // Let the shared handler turn the failed trust read into its standard refusal.
        options.trust = () => { throw error; };
      }
    }
    return ownerClaimStatusResponse(c.req.raw, options);
  });
}
