import { parseArgs } from 'node:util';
import { z } from 'zod';
import { activePlanId } from '../src/core/features/statuspage-import/sorry/schema.ts';
import { savedFiles } from './sorry-saved.mjs';
import { agentClient, moveFiles, run, undoMove } from './move-in-agent.mjs';

const usage = 'node --experimental-strip-types scripts/move-in-sorry.mjs --responses DIRECTORY --page-id PAGE --subscribers active|inactive --history-is-public [--preview]\n'
  + 'node --experimental-strip-types scripts/move-in-sorry.mjs --undo PLAN_ID [--preview]\n'
  + 'Both commands above cover the whole source, including history. For an existing public Sorry import, use a subscriber-only action.\n'
  + '  --subscribers-only --responses DIRECTORY --page-id PAGE --subscribers active --history-is-public --preview\n'
  + '  --subscribers-only --subscribers active --apply PLAN_ID --reviewed-fingerprint SHA256\n'
  + '  --subscribers-only --reconcile PLAN_ID\n'
  + '  --subscribers-only --undo PLAN_ID --reviewed-fingerprint SHA256\n'
  + 'Pipe rer signin --as operator --json into each command. Review the counts and choices before approving.\n'
  + 'First compare complete copies offline with sorry-capture.mjs --page-id PAGE --compare-from EARLIER --saved LATEST.\n'
  + 'Preview only the latest complete copy. A new active preview replaces your earlier one for this public import.\n'
  + 'Subscriber-only imports add people. Check earlierImports for active exceptions and local edits. Reconcile each original batch separately.\n'
  + 'Active email subscribers keep their choices. Future delivery follows Lamp’s settings. The import sends nothing.\n'
  + 'Inactive email preferences stay inactive. Lamp has no switch that activates them later.\n'
  + 'Use --history-is-public only when the owner has confirmed that the page and its history are published and unrestricted.';

const saved = { responses: z.string().min(1), 'page-id': z.string().min(1), 'history-is-public': z.literal(true) };
const only = { 'subscribers-only': z.literal(true) };
const approval = { ...only, 'reviewed-fingerprint': z.string().regex(/^[a-f0-9]{64}$/) };
const command = z.union([
  z.strictObject({ ...saved, subscribers: z.enum(['active', 'inactive']), preview: z.boolean().optional() }),
  z.strictObject({ undo: z.string().min(1).refine(id => !activePlanId.safeParse(id).success), preview: z.boolean().optional() }),
  z.strictObject({ ...only, ...saved, subscribers: z.literal('active'), preview: z.literal(true) }),
  z.strictObject({ ...approval, subscribers: z.literal('active'), apply: activePlanId }),
  z.strictObject({ ...only, reconcile: activePlanId }),
  z.strictObject({ ...approval, undo: activePlanId }),
]);

async function execute(values) {
  const files = values.responses ? [...await savedFiles(values.responses)].map(([name, bytes]) => ({ name, text: new TextDecoder('utf-8', { fatal: true }).decode(bytes) })) : [];
  const client = await agentClient('sorry', 'Sorry', values['subscribers-only']
    ? 'Check import permission with the owner. Keep --subscribers-only. Move in would import the whole history.' : undefined);
  const input = { source: 'sorry', files, pageId: values['page-id'], publicAccessAcknowledged: true };
  if (values['subscribers-only']) {
    const batch = client.subscribersOnly;
    if (values.apply) return batch.apply(values.apply, values['reviewed-fingerprint']);
    if (values.undo) return batch.undo(values.undo, values['reviewed-fingerprint']);
    if (values.reconcile) return batch.reconcile(values.reconcile);
    return batch.plan({ ...input, subscriberMode: 'live' });
  }
  if (values.undo) return undoMove(client, values.undo, values.preview);
  return moveFiles(client, { ...input, ...(values.subscribers === 'inactive' ? { subscriberMode: 'inactive' } : {}) }, values.preview);
}

async function main() {
  const { values } = parseArgs({ options: {
    responses: { type: 'string' }, 'page-id': { type: 'string' }, subscribers: { type: 'string' }, 'history-is-public': { type: 'boolean' },
    'subscribers-only': { type: 'boolean' }, apply: { type: 'string' }, reconcile: { type: 'string' }, 'reviewed-fingerprint': { type: 'string' },
    preview: { type: 'boolean' }, undo: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(usage); return; }
  if (!command.safeParse(values).success) throw new Error(usage);
  console.log(JSON.stringify(await execute(values), null, 2));
}

run(main);
