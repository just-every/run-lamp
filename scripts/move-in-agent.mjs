import { createMoveInClient } from '../src/core/features/statuspage-import/move-in-client.ts';

/** Opens rer's own agent account with the one-use sign-in on stdin. */
export async function agentClient(source, label, alternative = 'Otherwise the Owner signs in, opens Move in, chooses ' + label + ' and gives it these same files.') {
  if (process.stdin.isTTY) throw new Error('Pipe rer signin --as operator --json into this command.');
  let input = '';
  for await (const chunk of process.stdin) input += chunk;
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
  return createMoveInClient(source, async (action, body) => {
    const response = await fetch(new URL(`/api/operator/import/${action}`, origin), {
      method: 'POST', redirect: 'error',
      headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json', 'X-Import-Source': source },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (result.error === 'import_authority_required') throw new Error('import_authority_required: this installation does not accept an agent import. '
      + 'It accepts one once its Owner has linked it to a Business. ' + alternative);
    // The page's path is enough: run() withholds complete addresses.
    if (result.error === 'imports_closed') throw new Error(`imports_closed: ${result.details.message} ${result.details.next.replaceAll(origin, '')}`);
    if (!response.ok) throw new Error(result.error ?? `${label} ${action} returned HTTP ${response.status}.`);
    return result;
  });
}

/** Plans the upload and, unless this is a preview, applies exactly that plan. */
export async function moveFiles(client, input, preview) {
  const start = performance.now();
  const { planId, fingerprint, report, jobId } = await client.plan(input);
  if (!report) throw new Error('Lamp did not return a dry run.');
  const result = { planId, fingerprint, state: report.state, jobId, counts: report.counts, childCounts: report.childCounts,
    subscriberChannels: report.subscriberChannels, sinceLastImport: report.subscriberChangeCounts, notCarried: notCarried(report.items), limits: report.limits, unavailableAddresses: report.unavailableAddresses,
    reviewSeconds: secondsSince(start) };
  if (preview || report.state === 'already imported') return result;
  if (report.limits.length) throw new Error(report.limits.join(' '));
  const applyStart = performance.now();
  const job = await client.apply(planId, fingerprint);
  if (job.state !== 'completed') throw new Error(`The import is ${job.state}.`);
  return { ...result, state: job.state, jobId: job.id, applySeconds: secondsSince(applyStart) };
}

/** Undoes one import or, as a preview, only says how many people stay stopped. */
export async function undoMove(client, planId, preview) {
  return preview ? client.previewUndo(planId) : client.undo(planId);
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

export function run(main) {
  main().catch(error => {
    // URLs in transport failures may contain a credential.
    console.error(error.message.replace(/https?:\/\/[^\s"'<>]+/g, '[address withheld]'));
    process.exitCode = 1;
  });
}
