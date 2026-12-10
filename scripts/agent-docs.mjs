import { readFile, writeFile } from 'node:fs/promises';

const mode = process.argv[2];
if (!['write', 'check'].includes(mode)) throw new Error('Usage: node scripts/agent-docs.mjs write|check');
const manifest = new URL('../agent-surface.json', import.meta.url);
const target = new URL('../docs/agents.md', import.meta.url);
const { tools } = JSON.parse(await readFile(manifest, 'utf8'));
const docs = `# Agents in Lamp

Connect the Business agent to \`/mcp\` on the operator host. The endpoint
uses Business access tokens scoped to Lamp. Connect the company
and deliver its signed policy before asking an agent to act. The live MCP
catalogue reports the input and output schemas for each available tool.

A private draft opens in the owner console and sends no notifications. Use
the returned ID to read it again. To discard it, pass its current revision.
Discard requires the sponsoring operator to have native delete permission.

To declare, update or resolve an incident, give the publication tool the ID
and revision of the saved draft. Each write requires an idempotency key.
Component claims and maintenance cancellation also use a current revision.

To prepare a service discovered after setup, call \`lamp.components.prepare\`
with its \`name\`, optional \`description\`, and an \`idempotency_key\`. Reuse
the same key with the same inputs if the call needs retrying. Pass the
returned \`id\` as the \`component_id\` when connecting Uptime or mapping
its monitors. When the owner wants to show the service, open it in
Components, clear **Hidden from the public page**, and save.

Signed Business policy can hold a customer-visible action. Follow the returned
approval link and sign in to review the exact request. Lamp also applies its
native publication review and recovery rules. Subscriber reporting is
aggregate. Agent-initiated maintenance uses non-SMS delivery, and incident
publication through MCP refuses an action that would incur an SMS send.

## Tools

${tools.map(tool => `- \`${tool.name}\` — ${tool.description} Scope \`${tool.scope}\`. Policy classes ${tool.classes.join(', ')}.`).join('\n')}
`;

if (mode === 'write') await writeFile(target, docs);
else if (await readFile(target, 'utf8') !== docs) throw new Error('Run node scripts/agent-docs.mjs write to update docs/agents.md.');
