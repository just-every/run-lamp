import type { MiddlewareHandler } from 'hono';
import { importsClosed, importSwitch } from '../../../../modules/owner-claim/import-switch.mjs';
import type { AppBindings, AppEnv } from '../../app/types';
import { authOrigin } from '../../platform/auth/config';
import { RER_AGENT_EMAIL } from '../../platform/auth/authority';

/** Door actions that read, undo or drop an earlier import. They stay open after the owner turns imports off. */
const AFTER_IMPORT = ['status', 'reconcile', 'undo', 'cancel'];
/** Operator routes that bring records in from a file or another service. Undoing or reading an import is not one. */
const IMPORT_ROUTE = /^\/api\/app\/(?:subscribers\/import\/(?:preview|apply)|components\/bulk\/(?:preview|apply)|page-data\/(?:check|restore)|statuspage-import\/(?:fetch|pages|jobs\/[^/]+\/resume))$/;

/** The refusal of import work while a linked installation's switch is closed, in the import door's own shape, or null.
 * `signed` asks for the linked Business rather than the installation's own agent. */
export async function closedImports(bindings: AppBindings, signed = false) {
  const closed = await importsClosed(bindings.DB, { setting: bindings.RER_IMPORT_DOOR, signed, app: 'Lamp', origin: authOrigin(bindings) });
  return closed && { error: closed.code, details: { message: closed.message, next: closed.next } };
}

/** What the installation's own rer agent may do at the native import door. Without a Business link only
 * RER_IMPORT_DOOR=on admits it, as long as the owner has not stored the door as closed. */
export function agentImportRule(bindings: AppBindings, key: string, action: string) {
  const unpaired = bindings.RER_IMPORT_DOOR === 'on'
    ? { sql: 'NOT EXISTS(SELECT 1 FROM ik_door_settings WHERE installation_id=? AND enabled=0)', params: [key] } : { sql: '0' };
  const { own, ownUndo } = importSwitch({ setting: bindings.RER_IMPORT_DOOR, unpaired });
  return AFTER_IMPORT.includes(action) ? ownUndo : own;
}

/** The rer agent signs in as a person, so its import requests meet the switch here. People keep their own import doors. */
export function refuseClosedAgentImports(bindings: AppBindings): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (c.req.method === 'POST' && c.get('operatorSession').operator.email === RER_AGENT_EMAIL && IMPORT_ROUTE.test(c.req.path)) {
      const closed = await closedImports(bindings);
      if (closed) return c.json(closed, 403, { 'Cache-Control': 'no-store' });
    }
    await next();
  };
}
