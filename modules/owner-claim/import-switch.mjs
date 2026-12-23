// Whether agents may bring records into an app linked to a Business. One rule, read by the owner-claim-status door, the
// signed import door, the installation's own agent and the agent door. The signed link opens imports. The owner's saved
// "off", a pause, a link that ended and RER_IMPORT_DOOR=off close them. An app without a link is outside this rule and
// keeps its own.
//
// Lamp keeps the owner's choice beside the door's own settings row, as reserved rows of `ik_door_settings`. The door's
// key stays the first row, which is how every Lamp release finds it, and carries the choice for an earlier release.
/** The owner turned imports off. */
const OFF = 'imports-off';
/** The link ended and the owner turned imports on again for the app's own agents. The signed door stays closed. */
const OWN = 'imports-own';
/** The key row's 0 is where it started, not a choice: the link decides. */
const LINK = 'imports-by-link';
const RESERVED = `('${OFF}','${OWN}','${LINK}')`;

const has = row => `EXISTS(SELECT 1 FROM ik_door_settings WHERE installation_id='${row}')`;
const KEY = `SELECT 1 FROM ik_door_settings WHERE installation_id NOT IN ${RESERVED}`;
const PAIRED = 'EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND document IS NOT NULL)';
const ENDED = 'EXISTS(SELECT 1 FROM bs_settings WHERE singleton=1 AND stopped=1)';
const PAUSED = `EXISTS(SELECT 1 FROM agent_door_state WHERE id=1
  AND (local_paused=1 OR COALESCE(json_extract(envelope,'$.paused'),0)=1))`;
/** A stored 0 is the owner's off when it was saved as one. An earlier release saved no reason: there it was a choice when
 * the door had been open before (RER_IMPORT_DOOR=on or a used grant), or the owner had changed its keys. */
const off = setting => `(EXISTS(${KEY} AND enabled=0) AND (${has(OFF)} OR NOT ${has(LINK)} AND (${setting === 'on' ? 1 : 0}
  OR EXISTS(SELECT 1 FROM ik_door_grants) OR EXISTS(SELECT 1 FROM ik_door_revoked_keys))))`;

/** SQL that is 1 while imports are open: `open` and `undo` for signed grants, `own` and `ownUndo` for the app's own agent,
 * which a pause stops altogether. `undo` covers reading, undoing and cancelling an earlier import. */
export function importSwitch({ setting, unpaired = { sql: '0' } } = {}) {
  if (setting === 'off') {
    const shut = { sql: '0', params: [] };
    return { open: shut, undo: shut, own: shut, ownUndo: shut };
  }
  const rule = closed => ({ sql: `CASE WHEN ${PAIRED} THEN NOT (${closed}) ELSE (${unpaired.sql}) END`, params: [...unpaired.params ?? []] });
  const apart = `${ENDED} AND NOT ${has(OWN)}`;
  return {
    open: rule(`${ENDED} OR ${PAUSED} OR ${off(setting)}`), undo: rule(ENDED),
    own: rule(`${apart} OR ${PAUSED} OR ${off(setting)}`), ownUndo: rule(`${apart} OR ${PAUSED}`),
  };
}

/** What the switch says for this app, or null when it has no Business link. `signed` asks for the linked Business, which
 * stays out after its link ended even when the owner opened imports for the app's own agents. */
export async function importState(db, { setting, signed = false } = {}) {
  const row = await db.prepare(`SELECT ${PAIRED} AS paired,${ENDED} AS ended,${PAUSED} AS paused,${has(OWN)} AS own,${off(setting)} AS off`).first();
  if (row.paired !== 1) return null;
  if (setting === 'off') return 'deployment';
  if (row.ended === 1 && (signed || row.own !== 1)) return 'ended';
  return row.off === 1 ? 'off' : row.paused === 1 ? 'paused' : 'open';
}

/** Stores the door key without a choice, first and once. Run it before anything that would make a stored 0 look chosen. */
export const pinImportKey = (key, setting) => ({ sql: `INSERT INTO ik_door_settings(installation_id,enabled)
  SELECT ?,0 WHERE NOT EXISTS(${KEY})
  UNION ALL SELECT '${LINK}',0 WHERE NOT EXISTS(${KEY} AND enabled=1) AND NOT ${off(setting)} AND NOT ${has(LINK)}`, params: [key] });

/** The statements that save the owner's choice, in order and in one batch. */
export function importChoice(on, key) {
  const drop = row => ({ sql: `DELETE FROM ik_door_settings WHERE installation_id='${row}'` });
  const save = (row, enabled, when) => ({ sql: `INSERT INTO ik_door_settings(installation_id,enabled) SELECT '${row}',${enabled} WHERE ${when}` });
  return [
    { sql: `INSERT INTO ik_door_settings(installation_id,enabled) SELECT ?,0 WHERE NOT EXISTS(${KEY})`, params: [key] },
    { sql: `UPDATE ik_door_settings SET enabled=? WHERE installation_id NOT IN ${RESERVED}`, params: [on ? 1 : 0] },
    drop(OFF), drop(OWN), drop(LINK),
    on ? save(OWN, 1, ENDED) : save(OFF, 0, '1'),
  ];
}
/** Saves the owner's choice. The caller has checked that this person is the owner. */
export async function turnImports(db, on, key) {
  await db.batch(importChoice(on, key).map(({ sql, params = [] }) => db.prepare(sql).bind(...params)));
}

/** Why import work is refused, who can open it and where. */
export function importRefusal(state, { app = 'this app', origin }) {
  const page = `${origin}/agents`;
  const [message, next] = {
    off: [`The owner turned imports off in ${app}.`, `The owner can turn them on again at ${page} under “Records coming in”.`],
    paused: [`Agents are paused in ${app}, so it takes no imports.`, `The owner can resume agents at ${page}, or in the Business if they were paused there.`],
    ended: [`The Business link of ${app} ended, so it takes no imports.`, `The owner can turn imports on again for this app’s own agents at ${page} under “Records coming in”. The Business that was linked stays out.`],
    // A deployment keeps the setting its Worker holds, so leaving it out does not lift it.
    deployment: [`RER_IMPORT_DOOR=off is set where ${app} is deployed, so it takes no imports.`, 'Whoever deploys this app can set RER_IMPORT_DOOR=on there and deploy it again.'],
  }[state];
  return { code: 'imports_closed', message, next };
}
/** The refusal while a linked app's switch is closed, otherwise null. */
export async function importsClosed(db, { setting, signed, app, origin }) {
  const state = await importState(db, { setting, signed });
  return state === null || state === 'open' ? null : importRefusal(state, { app, origin });
}
