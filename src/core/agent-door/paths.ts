import { ACCESS_REVOCATION_PATH } from '../../../modules/agent-access-revocation/index.ts';

const metadataPath = '/.well-known/oauth-protected-resource';

export const businessSettingsPath = '/api/rer/business-settings';

/** The door's own list (modules/agent-door/index.ts), kept apart so that a public page read never loads the door. */
export function isAgentDoorPath(path: string): boolean {
  return path === '/mcp' || path === metadataPath || path === metadataPath + '/mcp'
    || path === '/api/rer/agent-policy' || path === '/api/rer/agent-decisions'
    || path === '/api/rer/native-approval-read' || path === '/api/rer/standing-approvals-read' || path === ACCESS_REVOCATION_PATH
    || path === businessSettingsPath || path === '/agents' || path.startsWith('/agents/');
}
