import assert from 'node:assert/strict';
import { realpath } from 'node:fs/promises';
import { hostedCheckDeclaration } from '../../../scripts/installer/deploy-declaration.mjs';
import { baseline } from './case.mjs';

const clauses = [
  'BASE-AGENT-001', 'BASE-AGENT-002', 'BASE-AGENT-003', 'BASE-AGENT-004',
  'BASE-AGENT-005', 'BASE-AGENT-006', 'BASE-AGENT-007', 'BASE-AGENT-008',
  'BASE-AGENT-009', 'BASE-AGENT-010', 'BASE-AGENT-011', 'BASE-AGENT-012',
  'BASE-AGENT-013',
];

baseline(clauses, 'The built Lamp Worker passes Base agent-door conformance', async () => {
  const { checkAgentDoor } = await import(new URL('agent-door.mjs', import.meta.resolve('@runeditrun/rer/adapter')));
  const { commandAdapter } = await import('../../../scripts/installer/local.mjs');
  const result = await checkAgentDoor(await realpath('.'), {
    declaration: hostedCheckDeclaration(),
    owner: commandAdapter.hooks?.owner,
  });
  assert.equal(result.declared, true);
  const passed = new Set(result.points.filter(point => point.ok).map(point => point.id));
  const proofOfRefusal = new Map([
    ['BASE-AGENT-003', 'resources'],
    ['BASE-AGENT-010', 'events'],
  ]);
  for (const clause of clauses) {
    const capability = proofOfRefusal.get(clause);
    if (result.capabilities.refused.includes(capability)) {
      assert.ok(passed.has(`BASE-AGENT-subset.refused.${capability}`), clause);
    } else {
      assert.ok([...passed].some(point => point.startsWith(`${clause}.`)), clause);
    }
  }
});
