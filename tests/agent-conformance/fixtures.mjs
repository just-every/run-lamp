import { setupPageSettingsStatement } from '../../scripts/ops-config.mjs';

async function nativeRequest({ request, origin, cookie }, path, body, status) {
  const response = await request(new URL(path, origin).href, {
    method: 'POST',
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
  const startsAt = context.now + 86_400_000;
  const values = {
    component: await component(`Checkout ${context.phase}`),
    standingComponent: await component(`Payments ${context.phase}`),
    internalComponent: await component(`Internal queue ${context.phase}`, true),
    nextUpdateAt: new Date(context.now + 3_600_000).toISOString(),
    window: {
      startsAt: new Date(startsAt).toISOString(),
      endsAt: new Date(startsAt + 3_600_000).toISOString(),
    },
  };
  return { values };
}
