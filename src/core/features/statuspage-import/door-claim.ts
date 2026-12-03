import { DoorError, enableDoorAtFirstClaim } from '../../../../modules/import-kit/src/door';
import { businessOwnerTrust } from '../../platform/auth/claim';
import type { AppBindings } from '../../app/types';
import { createImportDoorRepository } from './door.repository';

/** An install RER provisioned for a Business plan carries `RER_IMPORT_DOOR=on`
 * with its door trust. Its first owner claim opens the Business import door,
 * and the scheduler retries a missing settings row after the claim commits.
 * Once a row exists, the company's choice stands, including a disabled door.
 * Standalone installations leave the variable unset. */
export async function openDoorAtFirstClaim(bindings: AppBindings) {
  if (bindings.RER_IMPORT_DOOR !== 'on') return;
  const trust = await businessOwnerTrust(bindings);
  if (!trust?.owner) return;
  if (await bindings.DB.prepare('SELECT 1 FROM ik_door_settings LIMIT 1').first()) return;
  const key = await createImportDoorRepository(bindings.DB).key(bindings);
  try {
    await enableDoorAtFirstClaim(bindings.DB, key, {
      sql: 'EXISTS(SELECT 1 FROM lamp_sign_in_owner WHERE id=?)',
      params: [trust.owner.id],
    });
  } catch (error) {
    // No owner has claimed this install yet: the door stays closed.
    if (error instanceof DoorError && error.code === 'owner_required') return;
    throw error;
  }
}
