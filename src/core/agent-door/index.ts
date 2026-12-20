import { CORE_CAPABILITIES, createAgentDoor } from '../../../modules/agent-door/index.ts';
import { headerName, rpcError } from '../../../modules/agent-door/wire.ts';
import { notificationOrigin } from '../app/mail.ts';
import type { createApp } from '../app/server.ts';
import type { AppBindings } from '../app/types.ts';
import { drafts, publishes, managesTeam, OPERATOR_ROLES } from '../features/operators/permissions.ts';
import { ownerClaimConfig } from '../platform/auth/claim.ts';
import { authOrigin } from '../platform/auth/config.ts';
import { agentSponsorErased } from '../features/operators/agent-artifacts.repository.ts';
import { lampBusinessSettings } from './business-settings.ts';
import { catalogueTools } from './catalogue.ts';
import { incidentTools } from './incidents.ts';
import { businessSettingsPath } from './paths.ts';
import { lampEffectAuthority } from './effect-authority.ts';
import { lampAgentPeople } from './people.ts';
import { boundedPolicyRequest } from './policy-request.ts';
import { lampReceiverQualification } from './receiver-qualification.ts';
import { sorryPreferenceTools, preflightName, preflightScope, stageScope, reconcileScope } from './sorry-preferences';
import { uptimeJoinTools } from './uptime-join.ts';

export async function lampAgentResponse(
  request: Request, bindings: AppBindings, runtime: ReturnType<typeof createApp>, execution: ExecutionContext,
) {
  const url = new URL(request.url);
  const origin = authOrigin(bindings);
  if (url.origin !== origin) return new Response('Not found.', { status: 404 });
  if (url.pathname === '/mcp' && url.searchParams.has('access_token')) {
    return rpcError(null, -32001, 'Unauthorized', 401, undefined, {
      'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
    });
  }

  if (url.pathname === businessSettingsPath) {
    return lampBusinessSettings(bindings, runtime.services.auth().businessTeam).handle(request);
  }

  const claim = ownerClaimConfig(bindings);
  const trust = claim && {
    issuer: claim.issuer, installationId: claim.installationId,
    appOrigin: claim.appOrigin, publicKeys: claim.publicKeys,
  };
  // Older MCP clients may omit the name header. Read this copy only after
  // the door has authenticated, bounded and parsed a preflight call.
  const named = headerName(request.headers.get('mcp-name'));
  const method = request.headers.get('mcp-method');
  const preflightRequest = url.pathname === '/mcp' && request.method === 'POST' &&
    (!method || method === 'tools/call') && (!named || named === preflightName) ? request.clone() : undefined;
  const door = createAgentDoor({
    db: bindings.DB, origin, trust, seed: 'lamp', name: 'Lamp', specialist: 'incident-communicator',
    capabilities: CORE_CAPABILITIES, scopedToolDiscovery: true, nativeApprovalRead: ["lamp.incidents.discard"],
    ...(bindings.SESSION_SECRET ? { erasure: {
      secret: bindings.SESSION_SECRET,
      fenced: (_name, _args, ctx) => agentSponsorErased(bindings.DB, ctx.person.id),
    } } : {}),
    effectAuthority: lampEffectAuthority(bindings.DB, trust),
    receiverQualification: lampReceiverQualification(bindings),
    people: lampAgentPeople(bindings, runtime.services),
    tools: [...incidentTools(runtime, execution), ...catalogueTools(runtime, await notificationOrigin(bindings), work => execution.waitUntil(work)),
      ...sorryPreferenceTools(bindings, trust?.installationId ?? '', preflightRequest),
      ...uptimeJoinTools(runtime.services.intake, runtime.services.components, bindings.LAMP_PAGE_HOST)],
    async currentScopes({ person, scopes, source }) {
      const role = OPERATOR_ROLES.find(candidate => candidate === person.role);
      if (!role) return [];
      const requested = source === 'business' && managesTeam(role)
        ? scopes.filter(scope => scope === preflightScope || scope === stageScope || scope === reconcileScope) : [];
      return [...requested, 'lamp:read', ...(drafts(role) ? ['lamp:draft'] : []), ...(publishes(role) ? ['lamp:publish'] : [])];
    },
  });
  if (url.pathname === '/api/rer/agent-policy' && request.method === 'POST' && trust) {
    const bounded = await boundedPolicyRequest(request);
    if (!bounded) return Response.json({ code: 'policy_too_large' }, { status: 413, headers: { 'cache-control': 'no-store' } });
    return door.handle(bounded);
  }
  try {
    return await door.handle(request);
  } finally {
    if (preflightRequest && !preflightRequest.bodyUsed) void preflightRequest.body?.cancel();
  }
}
