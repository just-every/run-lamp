import { readdir, readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createMoveInClient } from '../src/core/features/statuspage-import/move-in-client.ts';

const usage = 'node scripts/move-in-statuspage.mjs --responses DIRECTORY [--subscriber-export FILE] [--preview]\n'
  + 'node scripts/move-in-statuspage.mjs --undo PLAN_ID\n'
  + 'Pipe rer signin --as operator --json into either command.';

async function agentClient(input) {
  const credential = input.split('\n').flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  }).find(row => row?.member === 'operator@rer.invalid' && typeof row.link === 'string');
  if (!credential) throw new Error('Pass the JSON sign-in issued by rer signin --as operator.');
  const entry = new URL(credential.link);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(entry.hostname);
  const token = entry.searchParams.get('token');
  if (entry.pathname !== '/auth/confirm' || !token || entry.username || entry.password ||
      !(entry.protocol === 'https:' || local && entry.protocol === 'http:')) {
    throw new Error('The rer agent sign-in link is invalid.');
  }
  const origin = entry.origin;
  const entered = await fetch(new URL('/auth/confirm', origin), {
    method: 'POST', redirect: 'manual', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  const cookie = entered.headers.get('set-cookie')?.split(';')[0];
  await entered.body?.cancel();
  if (entered.status !== 303 || !cookie) throw new Error('Rer agent sign-in was refused. Issue a fresh operator link.');
  const session = await fetch(new URL('/auth/session', origin), { headers: { Cookie: cookie }, redirect: 'error' });
  const identity = (await session.json()).operator;
  if (!session.ok || identity?.email !== credential.member || identity.role !== 'member') {
    throw new Error('The sign-in did not open rer’s agent account.');
  }
  return createMoveInClient('statuspage', async (action, body) => {
    const response = await fetch(new URL(`/api/operator/import/${action}`, origin), {
      method: 'POST', redirect: 'error',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'X-Import-Source': 'statuspage' },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (result.error === 'import_authority_required') throw new Error('import_authority_required: this installation does not accept an agent import. '
      + 'It needs a connected Business, which turns the import door on. Otherwise the Owner signs in, opens Move in, chooses Statuspage and gives it these same files.');
    if (!response.ok) throw new Error(result.error ?? `Statuspage ${action} returned HTTP ${response.status}.`);
    return result;
  });
}

async function moveStatuspage(client, directory, subscriberExport, preview) {
  const saved = (await readdir(directory, { withFileTypes: true }))
    .filter(entry => entry.isFile() && /\.(?:json|csv)$/iu.test(entry.name)).map(entry => resolve(directory, entry.name));
  if (subscriberExport && !saved.includes(resolve(subscriberExport))) saved.push(resolve(subscriberExport));
  if (!saved.length) throw new Error('The response directory contains no Statuspage files.');
  const start = performance.now();
  const files = await Promise.all(saved.sort().map(async path => ({ name: basename(path), text: await readFile(path, 'utf8') })));
  const { planId, fingerprint, report, jobId } = await client.plan({ source: 'statuspage', files });
  if (!report) throw new Error('Lamp did not return a dry run.');
  const result = { planId, fingerprint, state: report.state, jobId, counts: report.counts, childCounts: report.childCounts,
    subscriberChannels: report.subscriberChannels, notCarried: notCarried(report.items), limits: report.limits, unavailableAddresses: report.unavailableAddresses,
    reviewSeconds: secondsSince(start) };
  if (preview || report.state === 'already imported') return result;
  if (report.limits.length) throw new Error(report.limits.join(' '));
  const applyStart = performance.now();
  const job = await client.apply(planId, fingerprint);
  if (job.state !== 'completed') throw new Error(`The import is ${job.state}.`);
  return { ...result, state: job.state, jobId: job.id, applySeconds: secondsSince(applyStart) };
}

/** What stays behind and why, by the source's own IDs. Subscriber rows carry no address. */
function notCarried(items) {
  const groups = new Map();
  for (const { kind, name, sourceId, outcome, reason } of items) {
    if (outcome === 'imported' || outcome === 'changed') continue;
    const why = reason.split(' The saved response retains')[0];
    const key = JSON.stringify([kind, outcome, why]);
    if (!groups.has(key)) groups.set(key, { kind, outcome, reason: why, records: [] });
    groups.get(key).records.push(kind === 'subscriber' ? sourceId : `${name} (${sourceId})`);
  }
  return [...groups.values()];
}

function secondsSince(start) {
  return Number(((performance.now() - start) / 1000).toFixed(2));
}

async function main() {
  const { values } = parseArgs({ options: {
    responses: { type: 'string' }, 'subscriber-export': { type: 'string' }, preview: { type: 'boolean' },
    undo: { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(usage); return; }
  if (Boolean(values.responses) === Boolean(values.undo) || values.undo && (values.preview || values['subscriber-export'])) throw new Error(usage);
  if (process.stdin.isTTY) throw new Error(usage);
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
  const client = await agentClient(input);
  const result = values.undo ? await client.undo(values.undo)
    : await moveStatuspage(client, values.responses, values['subscriber-export'], values.preview);
  console.log(JSON.stringify(result, null, 2));
}

main().catch(error => {
  // URLs in transport failures may contain a credential.
  console.error(error.message.replace(/https?:\/\/[^\s"'<>]+/g, '[address withheld]'));
  process.exitCode = 1;
});
