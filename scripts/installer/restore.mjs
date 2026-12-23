import { RerError } from '@runeditrun/rer/errors';
import { PortabilityError } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';
import { tombstone } from '@runeditrun/rer/modules/portability/journal';

/** The manifest of an archive and the IDs of its subscribers, by whether Lamp had deleted them when it was made. */
async function contents(path) {
  const found = { manifest: null, deleted: new Set(), present: new Set() };
  try {
    for await (const record of fileRecords(path)) {
      if (record.kind === 'manifest') found.manifest = record;
      if (record.kind === 'part') for (const item of record.items) if (item.kind === 'row' && item.table === 'subscribers') {
        (item.row.destination === `deleted:${item.row.id}` ? found.deleted : found.present).add(item.row.id);
      }
    }
  } catch (error) {
    // The restore itself checks both files whole and names what is wrong with one.
    if (!(error instanceof PortabilityError)) throw error;
  }
  return found;
}

/**
 * Deleting a subscriber, or erasing an operator, clears the row and keeps it for the counts and the history. A restore
 * leaves out rows that are gone, not rows that were cleared, so an older backup would bring these people back.
 */
async function refuseOlderThanDeletion({ path, journal }) {
  if (!journal) return;
  const older = await contents(path), later = await contents(journal);
  if (!older.manifest || !later.manifest || older.manifest.sourceIdentity !== later.manifest.sourceIdentity) return;
  const subscribers = [...later.deleted].filter(id => older.present.has(id)).length;
  const operator = older.manifest.epoch < later.manifest.epoch
    && later.manifest.journal.includes(await tombstone(later.manifest.sourceIdentity, 'rer_portability_state', { id: 1 }));
  if (!subscribers && !operator) return;
  const who = subscribers ? `${subscribers} ${subscribers === 1 ? 'subscriber was' : 'subscribers were'} deleted` : 'an operator was erased';
  throw new RerError('restore_refused', `Restore refused (erasure_epoch): ${who} after the --input backup was made, and it would bring them back. Nothing was changed. Restore the backup given with --journal instead: rer import --input FILE.`, 4);
}

/** The local export and import, where an import given the later backup never brings back somebody deleted since. */
export const keepDeleted = portability => ({ ...portability, async import(context) {
  await refuseOlderThanDeletion(context);
  return portability.import(context);
} });
