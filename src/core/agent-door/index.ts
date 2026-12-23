import { CORE_CAPABILITIES, createAgentDoor } from '../../../modules/agent-door/index.ts';
import { notificationOrigin } from '../app/mail.ts';
import type { createApp } from '../app/server.ts';
import type { AppBindings } from '../app/types.ts';
import { newDoorKey } from '../features/statuspage-import/door.repository.ts';
import { drafts, publishes, managesTeam, OPERATOR_ROLES } from '../features/operators/permissions.ts';
import { businessTrust } from '../platform/auth/claim.ts';
import { authOrigin } from '../platform/auth/config.ts';
import { agentSponsorErased } from '../features/operators/agent-artifacts.repository.ts';
import { lampBusinessSettings } from './business-settings.ts';
import { catalogueTools } from './catalogue.ts';
import { incidentTools } from './incidents.ts';
import { businessSettingsPath } from './paths.ts';
import { lampAgentPeople } from './people.ts';
import { sorryPreferenceTools, preflightScope, reviewScope, stageScope, reconcileScope } from './sorry-preferences';
import { preflightRequest, maxBodyBytes } from './preflight-request';
import { uptimeJoinTools } from './uptime-join.ts';

export async function lampAgentResponse(
  request: Request, bindings: AppBindings, runtime: ReturnType<typeof createApp>, execution: ExecutionContext,
) {
  const url = new URL(request.url);
  const origin = authOrigin(bindings);
  if (url.origin !== origin) return new Response('Not found.', { status: 404 });
  if (url.pathname === businessSettingsPath) {
    return lampBusinessSettings(bindings, runtime.services.auth().businessTeam).handle(request);
  }

  const trust = businessTrust(bindings);
  const door = createAgentDoor({
    db: bindings.DB, origin, trust, seed: 'lamp', name: 'Lamp', specialist: 'incident-communicator',
    limits: { maxBodyBytes }, capabilities: CORE_CAPABILITIES,
    ...(bindings.SESSION_SECRET ? { erasure: {
      secret: bindings.SESSION_SECRET,
      fenced: (_name, _args, ctx) => agentSponsorErased(bindings.DB, ctx.person.id),
    } } : {}),
    people: lampAgentPeople(bindings, runtime.services),
    // The owner's own agent. Company policy still decides what it may do with either.
    ownKeys: { look: ['lamp:read'], work: ['lamp:draft', 'lamp:publish'] },
    imports: { setting: bindings.RER_IMPORT_DOOR, key: newDoorKey(bindings) },
    tools: [...incidentTools(runtime, execution), ...catalogueTools(runtime, await notificationOrigin(bindings), work => execution.waitUntil(work)),
      ...sorryPreferenceTools(bindings, trust?.installationId ?? ''),
      ...uptimeJoinTools(runtime.services.intake, runtime.services.components)],
    async currentScopes({ person, scopes, source }) {
      const role = OPERATOR_ROLES.find(candidate => candidate === person.role);
      if (!role) return [];
      const requested = source === 'business' && managesTeam(role)
        ? scopes.filter(scope => scope === preflightScope || scope === reviewScope || scope === stageScope || scope === reconcileScope) : [];
      return [...requested, 'lamp:read', ...(drafts(role) ? ['lamp:draft'] : []), ...(publishes(role) ? ['lamp:publish'] : [])];
    },
  });
  return door.handle(url.pathname === '/mcp' ? preflightRequest(request) : request);
}
