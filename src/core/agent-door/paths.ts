const metadataPath = '/.well-known/oauth-protected-resource';

export const businessSettingsPath = '/api/rer/business-settings';

export function isAgentDoorPath(path: string): boolean {
  return path === '/mcp' || path === metadataPath || path === metadataPath + '/mcp'
    || path === '/api/rer/agent-policy' || path === '/api/rer/agent-decisions'
    || path === '/api/rer/native-approval-read'
    || path === businessSettingsPath || path === '/agents' || path.startsWith('/agents/');
}
