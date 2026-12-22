import { createHash, randomInt } from 'node:crypto';
import { setupPageSettingsStatement } from '../../scripts/ops-config.mjs';

async function nativeRequest({ request, origin, cookie }, path, body, status, method = 'POST') {
  const response = await request(new URL(path, origin).href, {
    method,
    headers: { Origin: origin, Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status !== status) throw new Error(`Lamp fixture ${path} returned HTTP ${response.status}.`);
  return response.json();
}

async function preparePage(context) {
  const db = await context.database('DB');
  if (await db.prepare("SELECT 1 FROM setup_readiness WHERE step='first-run'").first()) return;
  // The hosted harness applies schema before native owner bootstrap. Supply the
  // same per-installation page input that Lamp's deployment adapter supplies.
  const pageHost = 'status.' + new URL(context.origin).hostname;
  const setup = setupPageSettingsStatement({
    pageName: 'Lamp agent conformance',
    pageTagline: 'Disposable status page',
    pageAccentColor: '#16794c',
    pageTimezone: 'UTC',
    pageHost,
    mailFromAddress: '',
  }, new Date(context.now).toISOString());
  await db.prepare(setup.trimEnd().replace(/;$/, '')).run();
  await nativeRequest(context, '/api/app/overview/first-run', {}, 200);
}

/** The reviewed subscriber batch alone, for a journey that must send and announce nothing. */
export async function preparePreferences(context) {
  await preparePage(context);
  return { values: await preferenceReview(context, await context.database('DB')) };
}

export default async function prepare(context) {
  await preparePage(context);
  const db = await context.database('DB');
  const component = async (name, internal = false) => {
    const { component: saved } = await nativeRequest(context, '/api/app/components', {
      name, groupId: null, description: '', internal, displayOrder: 0, note: '',
    }, 201);
    // The owner catalogue predates revisions. Read the standing-claim ledger
    // independently so agent fixtures also work with the agent policy unset.
    const { events } = await db.prepare("SELECT count(*) AS events FROM component_claim_events WHERE component_id=? AND cause_type='standing-claim'").bind(saved.id).first();
    return { ...saved, revision: JSON.stringify([saved.updatedAt, Number(saved.internal), saved.name, events]) };
  };
  // Work already under way, which an agent can extend and then complete.
  const running = await component(`Reports ${context.phase}`);
  const { maintenance: scheduled } = await nativeRequest(context, '/api/app/maintenance', {
    title: 'Report database upgrade', affectedAudience: 'Customers using reports', customerImpact: 'Reports are paused.', componentIds: [running.id],
    startsAt: new Date(context.now - 1_800_000).toISOString(), endsAt: new Date(context.now + 1_800_000).toISOString(), autoStart: false, autoComplete: false,
  }, 201);
  const { maintenance } = await nativeRequest(context, `/api/app/maintenance/${scheduled.id}/start`, {}, 200);
  const startsAt = context.now + 86_400_000;
  const values = {
    ...await preferenceReview(context, db),
    component: await component(`Checkout ${context.phase}`),
    standingComponent: await component(`Payments ${context.phase}`),
    internalComponent: await component(`Internal queue ${context.phase}`, true),
    nextUpdateAt: new Date(context.now + 3_600_000).toISOString(),
    runningMaintenance: { id: maintenance.id, revision: JSON.stringify([maintenance.updatedAt, maintenance.startsAt, maintenance.endsAt, maintenance.state]),
      newEnd: new Date(context.now + 7_200_000).toISOString() },
    uptimeWindow: { component_id: running.id, from: new Date(context.now - 86_400_000).toISOString(), to: new Date(context.now).toISOString() },
    reportDays: { from: new Date(context.now - 86_400_000).toISOString().slice(0, 10), to: new Date(context.now + 86_400_000).toISOString().slice(0, 10) },
    window: {
      startsAt: new Date(startsAt).toISOString(),
      endsAt: new Date(startsAt + 3_600_000).toISOString(),
    },
  };
  return { values };
}

// Native owner custody for a disposable public-first review. Only the
// resulting opaque references enter the conformance journey.
async function preferenceReview(context, db) {
  const send = async (action, body) => {
    const response = await context.request(new URL('/api/operator/import/' + action, context.origin).href, {
      method: 'POST', headers: { Origin: context.origin, Cookie: context.cookie, 'Content-Type': 'application/json', 'X-Import-Source': 'sorry' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error('Synthetic subscriber review failed.');
    return response.json();
  };
  const upload = async value => {
    const bytes = Buffer.from(JSON.stringify(value));
    const hash = createHash('sha256').update(bytes).digest('hex');
    const { uploadId } = await send('uploads', { name: value.subscriberMode === 'inactive'
      ? 'sorry-inactive-' + createHash('sha256').update('rer-agent-conformance').digest('hex') + '.json'
      : 'sorry-move-in.json', bundleSha256: hash,
      totalBytes: bytes.length, totalChunks: 1, index: 0, chunkSha256: hash, base64: bytes.toString('base64') });
    return { uploadId };
  };
  const file = (name, body) => ({ name: 'sorry-' + name + '.json', text: JSON.stringify(body) });
  const source = { source: 'sorry', pageId: 'synthetic', publicAccessAcknowledged: true };
  const page = { id: source.pageId, name: 'Agent fixture', created_at: '2025-02-01T00:00:00.000Z' };
  const components = [{ id: 51, name: 'Fixture service', state: 'operational', created_at: page.created_at }];
  if (!await db.prepare("SELECT 1 FROM ik_door_namespaces WHERE namespace='sorry' AND head_id IS NOT NULL").first()) {
    const publicInput = await upload({ ...source, files: [
      file('status', { page: { ...page, url: 'https://status.example.invalid' } }),
      file('components', { components, meta: { count: 1, total_count: 1 } }),
      file('notices', { notices: [], meta: { count: 0, total_count: 0 } }),
    ] });
    const { planId, fingerprint } = await send('plan', publicInput);
    const { job } = await send('apply', { planId, reviewedFingerprint: fingerprint });
    if (job.state !== 'completed') throw new Error('Synthetic public import did not complete.');
  }
  const id = randomInt(1, 2 ** 40);
  const input = await upload({ ...source, subscriberMode: 'inactive', files: [
    file('page', { response: { ...page, endpoint: 'status.example.invalid' } }),
    file('components', { response: components, count: 1 }),
    file('notices', { response: [], count: 0 }),
    file('subscribers', { response: [{ id, email: 'fixture-' + id + '@example.invalid', notify_by_email: true, component_ids: [51] }], count: 1 }),
  ] });
  const { batch_id, reviewed_fingerprint } = await send('preferences-review', input);
  const settings = await nativeRequest(context, '/api/app/import-door/settings', { enabled: true }, 200, 'PUT');
  if (!settings.enabled) throw new Error('Synthetic Business imports opt-in failed.');
  return { preferences: { batch_id, reviewed_fingerprint }, preferenceUpload: input };
}
