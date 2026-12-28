import { sorryIntake } from './sorry/intake.ts';
import { z } from 'zod';
import type { Hono } from 'hono';
import type { OperatorAuth } from '@runeditrun/rer/modules/operator-auth';
import { createImportDoorHandler, DoorError, type ImportDoorSource } from '../../../../modules/import-kit/src/door';
import { createImportOperatorHandler } from '../../../../modules/import-kit/src/door/operator';
import { canonicalJson, sha256, type D1Sql } from '../../../../modules/import-kit/src/d1/index';
import type { Json } from '../../../../modules/import-kit/src/types';
import { sorryPreflight } from './sorry/preflight.repository';
import { preferenceRepository } from './sorry/preference.repository';
import { stageInput } from './sorry/preference-batch';
import { activePlanId } from './sorry/schema';
import { SorryTemplatePageError } from './sorry/errors';
import { businessOwnerTrust, ownerClaimConfig } from '../../platform/auth/claim';
import { authOrigin } from '../../platform/auth/config';
import { readInstallationOwner } from '../../platform/auth/owner-profile.repository';
import { sessionAuthority, importAgentAuthority, RER_AGENT_EMAIL } from '../../platform/auth/authority';
import type { AppBindings, AppEnv } from '../../app/types';
import type { StatuspageImportService } from './service';
import { attributedStatuspageTargets } from './targets';
import { createImportDoorRepository } from './door.repository';
import { openDoorAtFirstClaim } from './door-claim';
import { agentImportRule, closedImports } from './import-switch';
import { importLimits, SourceRefusal } from './source';
import { isImportSource } from './adapters';
import { refusal } from './routes';
import { moveInPlan, reviewedPage } from './door-plan';
import { reportFromPlan } from './planning';
import { readSubscriberReconciliation } from './sorry/subscriber.repository';
import { withCredentialNames } from '../../../../modules/import-kit/src/provenance/credential-names';
import { DOOR_BATCH_RECORDS } from '../../../../modules/import-kit/src/door/authority';

/** The whole upload is one JSON value, so one record may be the whole bundle.
 * It carries each saved response as JSON text, so it may take twice the 8 MiB
 * of responses the source readers accept, as Move in's request always could. */
const doorLimits = { maxBytes: importLimits.maxBytes * 2, maxRecords: importLimits.maxRecords, maxRecordBytes: importLimits.maxBytes * 2 };
const operatorPrefix = '/api/operator/import/';
const subscriberPlan = z.strictObject({ subscribersOnly: z.literal(true), uploadId: z.uuid() });
const subscriberReference = z.strictObject({ subscribersOnly: z.literal(true), planId: activePlanId });
const subscriberApproval = subscriberReference.extend({
  subscriberMode: z.literal('live'), reviewedFingerprint: stageInput.shape.reviewed_fingerprint,
});
const templateRefusal = { error: 'Sorry template pagination is inconsistent. The private upload was removed. Check both template collections and all continuation pages in the saved export.' };
/** A dry run imports within 30 minutes of its review instant, as Move in always
 * allowed, and one dated in the future never does. */
const REVIEW_WINDOW_MS = 30 * 60 * 1000;
function expired(asOf: string | undefined) {
  const instant = Date.parse(asOf ?? '');
  return !Number.isFinite(instant) || instant > Date.now() + 60_000 || instant < Date.now() - REVIEW_WINDOW_MS;
}
const EXPIRED = 'This dry run has expired. Run the dry run again.';
const CHANGED = 'The source or this page changed since the dry run. Review a fresh dry run.';
type Prepared = Awaited<ReturnType<StatuspageImportService['prepareDoor']>> & { valueHash: string };

/** Lamp's one allow-list (adapters.ts `importSources`): every source Move in
 * offers, each one door namespace, for the owner's Move in and Business grants
 * alike. Lamp plans an upload with its native snapshot and existing imports,
 * which takes D1 reads, so a plan, archive or restore-check request prepares the
 * bytes it names before the door reads them again: the parser returns the
 * prepared records for exactly those bytes and the mapping maps them. Other door
 * actions never parse or map.
 * A preparation failure is the parser's, so the door's own refusals keep their order. */
function importSource(name: string, prepared: Promise<Prepared> | null): Promise<ImportDoorSource | null> | null {
  if (!isImportSource(name)) return null;
  if (!prepared) return Promise.resolve({ parse() { throw new Error('Only a plan, archive or restore-check reads a bundle.'); }, mapping: { version: '1', map() { throw new Error('Only a plan, archive or restore-check maps records.'); } } });
  return prepared.then(
    ready => ({
      parse(value: Json) {
        if (sha256(canonicalJson(value)) !== ready.valueHash) throw new Error('The upload changed after it was prepared.');
        return ready.records;
      },
      mapping: ready.mapping,
    }),
    (error: unknown) => ({ parse() { throw error; }, mapping: { version: '1', map() { throw error; } } }),
  );
}

/** The door's own request bound: a larger body never reaches it. */
const MAX_DOOR_BODY = 100_000;
/** A door request Lamp reads first (a plan or undo): its JSON input, and the
 * same bytes as a fresh request for the door, which reads its body again.
 * Null when the body exceeds the door's bound. */
async function readFirst(request: Request) {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (request.body) for (const reader = request.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_DOOR_BODY) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  chunks.reduce((offset, chunk) => { bytes.set(chunk, offset); return offset + chunk.byteLength; }, 0);
  let input: { uploadId?: unknown; planId?: unknown; archiveId?: unknown; preview?: unknown } | null;
  try { input = JSON.parse(new TextDecoder().decode(bytes)); } catch { input = null; }
  return { input, request: new Request(request.url, { method: request.method, headers: request.headers, body: request.body ? bytes : null }) };
}

export function registerImportDoor(app: Hono<AppEnv>, bindings: AppBindings, service: StatuspageImportService, changed: ()=>Promise<unknown>, auth: () => OperatorAuth) {
  const repository = createImportDoorRepository(bindings.DB);
  app.use('/api/rer/import/*', (_, next) => withCredentialNames(next));
  app.use(`${operatorPrefix}*`, (_, next) => withCredentialNames(next));
  /** Plans an upload exactly as Move in plans a source, under the door's authority. */
  const prepareBytes = async (key: string, bytes: Uint8Array, namespace: string, principalId: string, operatorId: string, authority: D1Sql, business: boolean, asOf?: string, legacyReview = false): Promise<Prepared> => {
    const valueHash = sha256(canonicalJson(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Json));
    return { ...await service.prepareDoor(key, bytes, namespace, principalId, operatorId, authority, business, asOf, legacyReview), valueHash };
  };
  const prepare = async (key: string, namespace: string, uploadId: unknown, principalId: string, operatorId: string, authority: D1Sql, business: boolean): Promise<Prepared> => {
    const bytes = typeof uploadId === 'string' ? await repository.uploadBytes(key, namespace, uploadId) : null;
    if (!bytes) throw new Error('No complete upload to plan.');
    return prepareBytes(key, bytes, namespace, principalId, operatorId, authority, business);
  };
  /** What every successful apply or undo changes, whichever authority approved
   * it. The door's response is read once and answered with the same body. */
  const settle = async (path: string, response: Response, actor: string, fence: D1Sql, after: (work: Promise<unknown>) => void): Promise<Response> => {
    if (!response.ok || !['apply', 'undo'].includes(path.slice(path.lastIndexOf('/') + 1))) return response;
    const body = await response.text();
    const { job } = JSON.parse(body) as { job?: { id: string; state: string; total: number } };
    if (job) {
      if (!path.endsWith('/undo')) await repository.recordApproval(job.id, actor, fence);
      if (job.state === 'completed' || job.state === 'undone' || job.state === 'rolled_back') {
        // Native writes record durable snapshot work. Give a multi-batch move
        // a separate invocation for its larger rebuild. One-batch moves keep
        // the existing immediate background publication.
        const publication = job.total > DOOR_BATCH_RECORDS
          ? bindings.JOBS.send({ type: 'public-snapshot-rebuild' })
          : Promise.resolve().then(changed);
        after(publication.catch(cause => console.error('Lamp could not publish after an import; Cron retries it.', cause)));
      }
    }
    if (job?.state === 'undone' && path.endsWith('/undo')) {
      const headers = new Headers(response.headers); headers.delete('Content-Length');
      return new Response(JSON.stringify({ ...JSON.parse(body), staysStopped: await service.staysStopped(job.id) }), { status: response.status, headers });
    }
    return new Response(body, { status: response.status, headers: response.headers });
  };

  /** Business's dry run (an unstarted plan the door holds) imports within the same
   * 30 minutes: its apply is refused, and so is a plan of the same bytes, which
   * names the expired plan for Business to undo before it plans them afresh. */
  const refuseExpired = async (action: string, namespace: string, owner: string, authority: D1Sql, input: { uploadId?: unknown; planId?: unknown } | null | undefined) => {
    const key = await repository.key(bindings);
    let planId: string | undefined, retained = false;
    if (action === 'apply' && typeof input?.planId === 'string') planId = (await repository.unstarted(key, namespace, input.planId))?.id;
    if (action === 'plan' && typeof input?.uploadId === 'string') {
      const bytes = await repository.uploadBytes(key, namespace, input.uploadId);
      const existing = bytes ? await repository.planOf(key, namespace, sha256(bytes)) : null;
      if (existing && !existing.complete) return true;
      if (existing && !existing.started) { planId = existing.id; retained = true; }
    }
    const saved = planId ? await repository.planSnapshot(key, planId) : null;
    const review = saved ? reviewedPage(saved.plan) : undefined;
    if(action === "apply" && review?.overSubscriberLimit)throw new DoorError("This import is over the subscriber limit. Leave out subscribers or channels and run a fresh dry run.",409);
    const asOf = review?.asOf;
    if (asOf && expired(asOf)) throw new DoorError(EXPIRED, 409, action === 'plan' ? { planId } : undefined);
    if (action === 'apply' && saved && sorryIntake(saved.plan).inactive) {
      if (!review?.page || !review.pageState || !await service.reviewDestination(key, saved.plan, review.page, review.pageState, owner, owner, authority, true)) {
        throw new DoorError(CHANGED, 409);
      }
    }
    return retained;
  };

  app.get('/api/app/import-door/settings',async c=> {
    c.header('Cache-Control','no-store');
    return c.json(await repository.settings(await repository.key(bindings),(await businessOwnerTrust(bindings))?.claim ?? null,c.get('operatorSession'),bindings.RER_IMPORT_DOOR));
  });
  app.put('/api/app/import-door/settings',async c=> {
    c.header('Cache-Control','no-store');
    const input = z.object({enabled:z.boolean(),revokedKids:z.array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)).max(100).optional()}).strict().safeParse(await c.req.json().catch(()=>null));
    if (!input.success) return c.json({error:'Choose whether to allow Business imports and which grant keys to revoke.'},400);
    const claim = (await businessOwnerTrust(bindings))?.claim;
    if (!claim) return c.json({error:'The installation has no configured Business grant keys.'},409);
    const setting = bindings.RER_IMPORT_DOOR, key = await repository.key(bindings);
    if (setting === 'off' && input.data.enabled) return c.json({error:'RER_IMPORT_DOOR=off is set where Lamp is deployed. Whoever deploys it can set RER_IMPORT_DOOR=on there and deploy again.'},409);
    const { revokedKids } = input.data, current = await repository.settings(key,claim,c.get('operatorSession'),setting);
    // Revoking a key sends the setting along. Only a change of it is the owner's choice.
    await repository.save(key,c.get('operatorSession'),revokedKids && input.data.enabled === current.enabled ? { revokedKids } : input.data,setting);
    return c.json(await repository.settings(key,claim,c.get('operatorSession'),setting));
  });

  // Business grants: open with the Business link until the owner turns imports off, and only with RER's key ring.
  app.all('/api/rer/import/*',async c=> {
    const trust = await businessOwnerTrust(bindings);
    if (!trust?.owner) return c.json({error:'not_found'},404);
    const { claim, owner: { id: owner, version } } = trust;
    const key = await repository.key(bindings);
    const authority = { sql: 'EXISTS(SELECT 1 FROM lamp_sign_in_owner WHERE id=? AND version=?)', params: [owner, version] };
    const action = c.req.method === 'POST' ? c.req.path.slice('/api/rer/import/'.length) : '';
    const read = ['plan', 'apply', 'archive', 'restore-check'].includes(action) ? await readFirst(c.req.raw) : undefined;
    if (read === null) return c.json({error:'request_too_large'},413);
    const input = read?.input;
    /** The bytes this action parses, prepared as Move in plans them: a plan's or
     * an archive's upload, or the archive a restore-check reads. */
    const preparing = (namespace: string): Promise<Prepared> | null => {
      if (action === 'plan' || action === 'archive') return prepare(key,namespace,input?.uploadId,owner,owner,authority,true);
      if (action !== 'restore-check') return null;
      return (async () => {
        const bytes = typeof input?.archiveId === 'string' ? await repository.archiveBytes(key,namespace,input.archiveId) : null;
        if (!bytes) throw new Error('No complete archive to check.');
        return prepareBytes(key, bytes,namespace,owner,owner,authority,true);
      })();
    };
    const handle = createImportDoorHandler({database:bindings.DB,targets:attributedStatuspageTargets(owner),claim,installationId:key,setting:bindings.RER_IMPORT_DOOR,appName:'Lamp',ownerPrincipalId:owner,destination:'lamp',
      format:'json',limits:doorLimits,reversalPolicy:'preserve-conflicts',fullSizeCatchupNamespaces:['statuspage'],
      // Resolved once the grant is verified and before it is recorded: a Business
      // plan or apply of a dry run past its review window is refused and writes nothing.
      source:async namespace=> {
        const retained = isImportSource(namespace) && await refuseExpired(action, namespace, owner, authority, input);
        // The kit returns this complete, unapplied snapshot without parsing or
        // mapping. Changed bytes still prepare; expiry and grant checks still run.
        const prepared = isImportSource(namespace) && !retained ? preparing(namespace) : null;
        // The kit answers every parser failure with one fixed sentence. A refusal Lamp wrote itself says what to do about it.
        await prepared?.catch(error => { if (error instanceof SourceRefusal) throw new DoorError('source_parser_failed', 422, { reason: error.message }); });
        return importSource(namespace,prepared);
      },
    });
    const response = await handle(read?.request ?? c.req.raw);
    if (!response) return c.notFound();
    if (!['plan', 'reconcile'].includes(action) || !response.ok) return settle(c.req.path, response, owner, authority, work => c.executionCtx.waitUntil(work));
    // Only enrich successful, grant-checked reads of this installation's own plan.
    const planned = await response.json() as { planId?: string };
    const saved = typeof planned.planId === 'string' ? await repository.planSnapshot(key, planned.planId) : null;
    const report = saved && action === 'plan' ? reportFromPlan(saved.plan) : undefined;
    const job = saved?.jobId ?? saved?.previousJobId;
    const subscriberReconciliation = saved && job
      ? await readSubscriberReconciliation(bindings.DB, job, moveInPlan(saved.plan), !saved.jobId)
      : report?.subscriberReconciliation;
    if (!await repository.allowed(authority)) return c.json({error:'owner_required'},403);
    return c.json({ ...planned, ...(report ? { subscriberChannels: report.subscriberChannels } : {}), subscriberReconciliation },
      200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  });

  // Handle every method before the general operator handler can initialize settings.
  app.all(`${operatorPrefix}preferences-preflight`, async c => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method !== 'GET') return c.json({ error: 'get_required' }, 405);
    const origin = c.req.header('Origin');
    if ((origin && origin !== authOrigin(bindings)) || c.req.header('Sec-Fetch-Site') === 'cross-site')
      return c.json({ error: 'origin_required' }, 403);
    const session = await auth().getSession(c.req.raw);
    if (!session) return c.json({ error: 'owner_required' }, 401);
    const authority = sessionAuthority(session);
    if (!await repository.allowed(authority)) return c.json({ error: 'owner_required' }, 403);
    if (!z.strictObject({}).safeParse(c.req.query()).success || c.req.raw.body)
      return c.json({ error: 'no_input_expected' }, 400);
    const result = await sorryPreflight(bindings);
    if (!await repository.allowed(authority)) return c.json({ error: 'owner_required' }, 403);
    return c.json(result);
  });

  // The native Move in door accepts the Owner or the installation's rer agent,
  // under the owner's import permission. Both use the same origin, reviewed bytes and lineage.
  // Neither ever sends a source's key here: an upload holds saved responses only.
  app.all(`${operatorPrefix}*`,async c=> {
    const session = await auth().getSession(c.req.raw);
    if (!session) return c.json({error:'owner_required'},401);
    if (c.req.header('Origin') !== authOrigin(bindings)) return c.json({error:'origin_required'},403);
    const name = c.req.header('X-Import-Source') ?? '';
    const action = c.req.path.slice(operatorPrefix.length);
    const agent = session.operator.role === 'member' && session.operator.email === RER_AGENT_EMAIL;
    const key = await repository.key(bindings);
    const trust = agent && isImportSource(name) ? await businessOwnerTrust(bindings) : null;
    const authority = agent
      ? trust?.owner && importAgentAuthority(session,trust.owner,agentImportRule(bindings,key,action))
      : sessionAuthority(session);
    if (!authority || !await repository.allowed(authority)) {
      if (!agent) return c.json({error:'owner_required'},401);
      // Only the installation's own agent learns why the switch is closed.
      const known = trust?.owner && await repository.allowed(importAgentAuthority(session,trust.owner,{sql:'1'}));
      return c.json(known && await closedImports(bindings) || {error:'import_authority_required'},403,{'Cache-Control':'no-store'});
    }
    if (!isImportSource(name)) return c.json({error:'unknown_import_source'},400);
    const principal = trust?.owner?.id ?? (await readInstallationOwner(bindings.DB))?.id;
    if (!principal) return c.json({error:'owner_required'},409);
    const read = c.req.method === 'POST' && (['plan', 'apply', 'undo'].includes(action) || name === 'sorry' && action === 'reconcile')
      ? await readFirst(c.req.raw) : undefined;
    if (read === null) return c.json({error:'request_too_large'},413);
    const input = read?.input ?? null, request = read?.request ?? c.req.raw;
    // The same operator and import switch as a whole-source move, but only
    // the private batch transaction. Never create a catch-up or publish it.
    if (input && (Object.hasOwn(input, 'subscribersOnly') || activePlanId.safeParse(input.planId).success)) {
      c.header('Cache-Control', 'no-store');
      if (name !== 'sorry') return c.json({ error: 'unknown_import_source' }, 400);
      const actor = session.operator.id;
      const batches = preferenceRepository(bindings.DB, ownerClaimConfig(bindings)?.installationId ?? '', actor);
      try {
        if (action === 'plan') {
          const { uploadId } = subscriberPlan.parse(input);
          const review = await batches.review(key, uploadId, authority);
          return c.json({ planId: review.batch_id, fingerprint: review.reviewed_fingerprint, original: review.original,
            state: review.state ?? 'review', effect: review.state ? 'no changes' : 'additions only', earlierImports: review.earlier });
        }
        if (action === 'reconcile') {
          const { planId } = subscriberReference.parse(input);
          const { batch_id, reviewed_fingerprint, ...report } = await batches.read(planId, authority);
          return c.json({ planId: batch_id, fingerprint: reviewed_fingerprint, basis: 'original batch', ...report });
        }
        const { planId, reviewedFingerprint } = subscriberApproval.parse(input);
        const approved = { batch_id: planId, reviewed_fingerprint: reviewedFingerprint };
        if (action === 'undo') return c.json(await batches.undo(approved, actor, authority));
        const { staged } = await batches.stage(approved, `operator:${actor}:${planId}`, authority);
        return c.json({ planId, fingerprint: reviewedFingerprint, active: staged });
      } catch (cause) {
        if (cause instanceof SorryTemplatePageError) return c.json(templateRefusal, 409);
        if (cause instanceof Error && cause.message === 'SUPERSEDED_REVIEW') return c.json({
          error: 'A newer subscriber-only preview superseded this one. Check the latest complete copy and review its plan and fingerprint together.',
        }, 409);
        if (cause instanceof Error && cause.message === 'SUBSCRIBER_LIMIT') return c.json({ error: 'This subscriber-only import exceeds the subscriber limit. Review a smaller export.' }, 409);
        if (cause instanceof Error && cause.message === 'UNSAFE_OR_INVALID_UPLOAD') return c.json({ error: 'Check the complete subscriber-only export and use the --email-only copy.' }, 409);
        return c.json({ error: 'Check the subscriber-only Sorry export, retained public import and exact active review. Review again if anything changed.' }, 409);
      }
    }
    if (name === 'sorry' && c.req.method === 'POST' && ['preferences-review', 'preferences-undo'].includes(action)) {
      // An agent reviews a private batch with its own consent, through the agent door.
      if (agent) return c.json({ error: 'owner_required' }, 403);
      c.header('Cache-Control', 'no-store');
      const batches = preferenceRepository(bindings.DB, ownerClaimConfig(bindings)?.installationId ?? '');
      const request = await readFirst(c.req.raw);
      if (!request) return c.json({ error: 'request_too_large' }, 413);
      const { input } = request;
      try {
        if (action === 'preferences-review') {
          const { uploadId } = z.strictObject({ uploadId: z.uuid() }).parse(input);
          return c.json(await batches.review(key, uploadId, authority));
        }
        return c.json(await batches.undo(stageInput.parse(input), session.operator.id, authority));
      } catch (cause) {
        if (cause instanceof SorryTemplatePageError) return c.json(templateRefusal, 409);
        if (cause instanceof Error && cause.message === 'UNSAFE_OR_INVALID_UPLOAD') return c.json({
          error: 'This upload is incomplete or holds phone numbers, chat addresses or credentials, so it was removed. Upload a copy without them; sorry-capture.mjs --email-only makes one.',
        }, 409);
        return c.json({ error: 'Check the retained inactive upload, public Sorry import and reviewed batch.' }, 409);
      }
    }
    // On a Business-provisioned install the owner's claim opens the door; Move in
    // never records it closed first. The key then outlives a new installation id.
    await openDoorAtFirstClaim(bindings);
    await repository.ensureSettings(key, authority, bindings.RER_IMPORT_DOOR);
    const approvalEmail = action === 'apply' && typeof input?.planId === 'string'
      ? await repository.approvalEmail(key, name, input.planId, principal, session.operator)
      : session.operator.email;
    const handler = async (prepared: Promise<Prepared> | null) => createImportOperatorHandler({database:bindings.DB,targets:attributedStatuspageTargets(session.operator.id),installationId:key,appOrigin:authOrigin(bindings),
      ownerEmail:approvalEmail,ownerPrincipalId:principal,namespace:name,destination:'lamp',format:'json',limits:doorLimits,reversalPolicy:'preserve-conflicts',
      ...(await importSource(name,prepared))!,
      authorize:async()=>authority,
    });
    const cancel = async (planId: string) => {
      const headers = new Headers(request.headers); headers.delete('Content-Length'); headers.set('Content-Type','application/json');
      const cancelled = await (await handler(null))(new Request(new URL(`${operatorPrefix}undo`, c.req.url), { method: 'POST', headers, body: JSON.stringify({ planId }) }));
      if (!cancelled?.ok) throw new Error('An earlier dry run could not be discarded.');
    };
    // A dry run or undo replaces an earlier dry run nobody started importing.
    const discardUnstarted = async (keep: { bundle?: string; planId?: string }) => {
      const pending = await repository.unstartedPending(key, name);
      if (pending && pending.bundle_sha256 !== keep.bundle && pending.id !== keep.planId) await cancel(pending.id);
    };
    /** The review instant and page fingerprint of a saved dry run. */
    const reviewOf = async (planId: string) => {
      const saved = await repository.planSnapshot(key, planId);
      return saved ? reviewedPage(saved.plan) : {};
    };
    /** Whether an unstarted dry run still plans exactly as reviewed: within its
     * review window, its bytes prepared again at its review instant against the
     * page as it is now. With `now`, the same bytes prepared at the current time,
     * the clock since must also have changed nothing they import. */
    const stillPlans = async (reviewed: { asOf?: string; page?: string; pageState?: string }, bytes: Uint8Array | null, now?: Prepared) => {
      if (!bytes || !reviewed.asOf || !reviewed.page || expired(reviewed.asOf)) return false;
      const again = await prepareBytes(key, bytes, name, principal, session.operator.id, authority, false, reviewed.asOf, !reviewed.pageState);
      if (again.inactivePageState && again.inactivePageState !== reviewed.pageState) return false;
      return again.page === reviewed.page && (!now || again.shape() === now.shape());
    };
    let prepared: Promise<Prepared> | null = null;
    if (action === 'plan' && typeof input?.uploadId === 'string') {
      const bytes = await repository.uploadBytes(key, name, input.uploadId);
      const bundle = bytes ? sha256(bytes) : null;
      const existing = bundle ? await repository.planOf(key, name, bundle) : null;
      if (bytes && bundle && !existing?.started && existing?.complete !== false) {
        try {
          // Move in reports a source it imported before the door as already imported, as it always has.
          const before = await service.importedBefore(bytes, name, session, authority, agent ? principal : undefined);
          if (before) return c.json(before, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          // A dry run is always of the page as it is now, at the current time: an
          // earlier one of these bytes stands only while it is within its review
          // window and still plans the same now, and is replaced otherwise.
          const now = await prepareBytes(key, bytes, name, principal, session.operator.id, authority, false);
          if (!existing || !await stillPlans(await reviewOf(existing.id), bytes, now)) prepared = Promise.resolve(now);
        } catch (cause) {
          // Move in shows the owner why a source cannot be imported, as it always has.
          return c.json({ error: refusal(cause) }, 400);
        }
        try { if (prepared && existing) await cancel(existing.id); await discardUnstarted({ bundle }); }
        catch (cause) { return c.json({ error: refusal(cause) }, 409); }
      }
    }
    // MOVE-001: an import starts only from a dry run reviewed within 30 minutes,
    // of the page as it still is; otherwise the owner reviews a fresh one.
    const starts = action === 'apply' && typeof input?.planId === 'string' ? await repository.unstarted(key, name, input.planId) : null;
    if (starts) {
      const saved = await repository.planSnapshot(key, starts.id);
      const reviewed = saved ? reviewedPage(saved.plan) : {};
      if(reviewed.overSubscriberLimit)return c.json({error:"This import is over the subscriber limit. Leave out subscribers or channels and run a fresh dry run."},409);
      if (reviewed.asOf && expired(reviewed.asOf)) return c.json({ error: EXPIRED }, 409);
      let current: boolean;
      try {
        const bytes = await repository.bundleBytes(key, name, starts.bundle_sha256);
        current = saved && reviewed.page && reviewed.pageState
          ? !!bytes && await service.reviewDestination(key, saved.plan, reviewed.page, reviewed.pageState, principal, session.operator.id, authority)
          : await stillPlans(reviewed, bytes);
      }
      catch (cause) { return c.json({ error: refusal(cause) }, 409); }
      if (!current) return c.json({ error: CHANGED }, 409);
    }
    if (action === 'undo' && typeof input?.planId === 'string') {
      if (input.preview === true) {
        try { await repository.assertNewest(input.planId, (await repository.unstartedPending(key, name))?.id); } catch (cause) { return c.json({ error: refusal(cause) }, 409); }
        const job = await repository.completedJob(key, name, input.planId);
        return job ? c.json({ planId: input.planId, staysStopped: await service.staysStopped(job) }, 200, { 'Cache-Control': 'no-store' }) : c.json({ error: 'There is no finished import to undo.' }, 404);
      }
      try { await discardUnstarted({ planId: input.planId }); await repository.assertNewest(input.planId); }
      catch (cause) { return c.json({ error: refusal(cause) }, 409); }
    }
    const answered = await (await handler(prepared))(request);
    if (!answered) return c.notFound();
    // Move in's refusal of an import whose source changed since its dry run: the
    // dry run another one replaced, or another dry run's reviewed fingerprint.
    if (action === 'apply' && [403, 404].includes(answered.status)) {
      const { error } = await answered.clone().json().catch(() => ({})) as { error?: string };
      if (error === 'plan_not_found' || (starts && error === 'review_fingerprint_mismatch')) return c.json({ error: CHANGED }, 409, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    }
    const response = await settle(c.req.path, answered, session.operator.id, authority, work => c.executionCtx.waitUntil(work));
    if (action === 'reconcile' && name === 'sorry' && response.ok) {
      const reconciled = await response.json() as { planId: string };
      const saved = await repository.planSnapshot(key, reconciled.planId);
      const subscriberReconciliation = saved?.jobId
        ? await readSubscriberReconciliation(bindings.DB, saved.jobId, moveInPlan(saved.plan)) : undefined;
      if (!await repository.allowed(authority)) return c.json({ error: 'owner_required' }, 403);
      return c.json({ ...reconciled, subscriberReconciliation }, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    }
    if (action !== 'plan' || !response.ok) return response;
    const plan = await response.json() as { planId?: string };
    if (!plan.planId) return c.json(plan, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const saved = await repository.planSnapshot(key, plan.planId);
    return c.json(saved ? { ...plan, ...await service.planReport(saved.plan, saved.jobId, session, authority, saved.previousJobId, agent) } : plan, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  });
}
