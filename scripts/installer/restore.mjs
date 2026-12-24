import { join } from 'node:path';
import { RerError } from '@runeditrun/rer/errors';
import { PortabilityError } from '@runeditrun/rer/modules/portability';
import { fileRecords } from '@runeditrun/rer/modules/portability/files';
import { tombstone } from '@runeditrun/rer/modules/portability/journal';
import { sqlDatabase, wranglerDatabase } from '../signin-link/database.mjs';

/** The manifest of an archive and its subscribers: the IDs Lamp had deleted when it was made, the ones who had stopped
 * news and how, by ID and by address, and the address of everybody not deleted. */
async function contents(path) {
  const found = { manifest: null, deleted: new Set(), stopped: new Map(), stoppedAt: new Map(), present: new Map() };
  try {
    for await (const record of fileRecords(path)) {
      if (record.kind === 'manifest') found.manifest = record;
      if (record.kind === 'part') for (const item of record.items) if (item.kind === 'row' && item.table === 'subscribers') {
        const { id, destination, state, deactivation_reason: reason, deactivated_at: at } = item.row;
        if (destination === `deleted:${id}`) { found.deleted.add(id); continue; }
        found.present.set(id, destination);
        if (state === 'deactivated') { found.stopped.set(id, { reason, at }); found.stoppedAt.set(destination, { reason, at }); }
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
async function refuseOlderThanDeletion(older, later) {
  const subscribers = [...later.deleted].filter(id => older.present.has(id)).length;
  const operator = older.manifest.epoch < later.manifest.epoch
    && later.manifest.journal.includes(await tombstone(later.manifest.sourceIdentity, 'rer_portability_state', { id: 1 }));
  if (!subscribers && !operator) return;
  const who = subscribers ? `${subscribers} ${subscribers === 1 ? 'subscriber was' : 'subscribers were'} deleted` : 'an operator was erased';
  throw new RerError('restore_refused', `Restore refused (erasure_epoch): ${who} after the --input backup was made, and it would bring them back. Nothing was changed. Restore the backup given with --journal instead: rer import --input FILE.`, 4);
}

/** Stops in the restored installation whoever stopped news after the restored backup was made. */
async function keepStopped({ root, signal, store }, people) {
  const db = sqlDatabase(wranglerDatabase({ config: join(root, 'wrangler.jsonc'), remote: false, persistence: join(root, '.wrangler/state'), cwd: root, signal }));
  const now = new Date().toISOString();
  try {
    // One command line holds one group.
    for (let at = 0; at < people.length; at += 300) {
      const group = JSON.stringify(people.slice(at, at + 300));
      await db.batch([
        db.prepare(`UPDATE subscribers SET state='deactivated',deactivation_reason=json_extract(p.value,'$.reason'),deactivated_at=coalesce(json_extract(p.value,'$.at'),?),updated_at=?
          FROM json_each(?) p WHERE subscribers.id=json_extract(p.value,'$.id') AND subscribers.state<>'deactivated'`).bind(now, now, group),
        db.prepare("UPDATE subscriber_tokens SET revoked_at=?,updated_at=? WHERE revoked_at IS NULL AND subscriber_id IN (SELECT json_extract(value,'$.id') FROM json_each(?))").bind(now, now, group),
      ]);
    }
  } catch {
    throw new RerError('transfer_failed', 'The backup was restored, but Lamp could not stop the people who stopped news after it was made. Do not start Lamp: it would send them news. Reset this local installation and run the same import again.', 1);
  }
  store.report(`${people.length} ${people.length === 1 ? 'person' : 'people'} stopped news after the --input backup was made and ${people.length === 1 ? 'stays' : 'stay'} stopped.`);
}

/** The local export and import, where an import given the later backup never brings back somebody deleted since, nor
 * subscribes somebody who stopped news since. */
export const keepDeletedAndStopped = portability => ({ ...portability, async import(context) {
  if (!context.journal) return portability.import(context);
  const older = await contents(context.path), later = await contents(context.journal);
  const related = older.manifest && later.manifest && older.manifest.sourceIdentity === later.manifest.sourceIdentity;
  if (related) await refuseOlderThanDeletion(older, later);
  const restored = await portability.import(context);
  // Somebody can have stopped under another ID, after an undone import and a new subscription of the same address.
  const stopped = related ? [...older.present].flatMap(([id, address]) => {
    const stop = !older.stopped.has(id) && (later.stopped.get(id) ?? later.stoppedAt.get(address));
    return stop ? [{ id, ...stop }] : [];
  }) : [];
  if (stopped.length) await keepStopped(context, stopped);
  return restored;
} });
