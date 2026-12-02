import { z } from 'zod';
import type { Hono } from 'hono';
import type { OperatorAuth } from '@runeditrun/rer/modules/operator-auth';
import { createImportDoorHandler, DoorError, type ImportDoorSource } from '../../../../modules/import-kit/src/door';
import { createImportOperatorHandler } from '../../../../modules/import-kit/src/door/operator';
import { canonicalJson, sha256, type D1Sql } from '../../../../modules/import-kit/src/d1/index';
import type { Json } from '../../../../modules/import-kit/src/types';
import { businessOwnerTrust } from '../../platform/auth/claim';
import { authOrigin } from '../../platform/auth/config';
import { readInstallationOwner } from '../../platform/auth/owner-profile.repository';
import { sessionAuthority } from '../../platform/auth/authority';
import type { AppBindings, AppEnv } from '../../app/types';
import type { StatuspageImportService } from './service';
import { attributedStatuspageTargets } from './targets';
import { createImportDoorRepository, reviewedTeammateGuard } from './door.repository';
import { openDoorAtFirstClaim } from './door-claim';
import { importLimits } from './source';
import { isImportSource } from './adapters';
import { refusal } from './routes';
import { moveInPlan, reviewedPage } from './door-plan';
import { instatusUserErasureGuard } from './custody';
import { reportFromPlan } from './planning';
import { withCredentialNames } from '../../../../modules/import-kit/src/provenance/credential-names';
import { DOOR_BATCH_RECORDS } from '../../../../modules/import-kit/src/door/authority';
import type { ImportPlan } from '../../../../modules/import-kit/src/types';

/** The whole upload is one JSON value, so one record may be the whole bundle.
 * It carries each saved response as JSON text, so it may take twice the 8 MiB
 * of responses the source readers accept, as Move in's request always could. */
const doorLimits = { maxBytes: importLimits.maxBytes * 2, maxRecords: importLimits.maxRecords, maxRecordBytes: importLimits.maxBytes * 2 };
const operatorPrefix = '/api/operator/import/';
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
const hasTeammates = (plan: ImportPlan) => plan.entries.some(entry => entry.source.kind === 'teammate');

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
  let input: { uploadId?: unknown; planId?: unknown; archiveId?: unknown } | null;
  try { input = JSON.parse(new TextDecoder().decode(bytes)); } catch { input = null; }
  return { input, request: new Request(request.url, { method: request.method, headers: request.headers, body: request.body ? bytes : null }) };
}

export function registerImportDoor(app: Hono<AppEnv>, bindings: AppBindings, service: StatuspageImportService, changed: ()=>Promise<unknown>, auth: () => OperatorAuth) {
  const repository = createImportDoorRepository(bindings.DB);
  app.use('/api/rer/import/*', (_, next) => withCredentialNames(next));
  app.use(`${operatorPrefix}*`, (_, next) => withCredentialNames(next));
  /** Plans an upload exactly as Move in plans a source, under the door's authority. */
  const prepareBytes = async (bytes: Uint8Array, namespace: string, principalId: string, operatorId: string, authority: D1Sql, business: boolean, asOf?: string, legacyReview = false): Promise<Prepared> => {
    const valueHash = sha256(canonicalJson(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Json));
    return { ...await service.prepareDoor(bytes, namespace, principalId, operatorId, authority, business, asOf, legacyReview), valueHash };
  };
  const prepare = async (key: string, namespace: string, uploadId: unknown, principalId: string, operatorId: string, authority: D1Sql, business: boolean): Promise<Prepared> => {
    const bytes = typeof uploadId === 'string' ? await repository.uploadBytes(key, namespace, uploadId) : null;
    if (!bytes) throw new Error('No complete upload to plan.');
    return prepareBytes(bytes, namespace, principalId, operatorId, authority, business);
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
    return new Response(body, { status: response.status, headers: response.headers });
  };

  /** Business's dry run (an unstarted plan the door holds) imports within the same
   * 30 minutes: its apply is refused, and so is a plan of the same bytes, which
   * names the expired plan for Business to undo before it plans them afresh. */
  const refuseExpired = async (action: string, namespace: string, input: { uploadId?: unknown; planId?: unknown } | null | undefined) => {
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
    return retained;
  };

  app.get('/api/app/import-door/settings',async c=> {
    c.header('Cache-Control','no-store');
    return c.json(await repository.settings(await repository.key(bindings),(await businessOwnerTrust(bindings))?.claim ?? null,c.get('operatorSession')));
  });
  app.put('/api/app/import-door/settings',async c=> {
    c.header('Cache-Control','no-store');
    const input = z.object({enabled:z.boolean(),revokedKids:z.array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)).max(100).optional()}).strict().safeParse(await c.req.json().catch(()=>null));
    if (!input.success) return c.json({error:'Choose whether to allow Business imports and which grant keys to revoke.'},400);
    const claim = (await businessOwnerTrust(bindings))?.claim;
    if (!claim) return c.json({error:'The installation has no configured Business grant keys.'},409);
    const key = await repository.key(bindings);
    await repository.save(key,c.get('operatorSession'),input.data);
    return c.json(await repository.settings(key,claim,c.get('operatorSession')));
  });

  // Business grants: off until the owner opts in, and only with RER's key ring.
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
        return prepareBytes(bytes,namespace,owner,owner,authority,true);
      })();
    };
    let instatus = false;
    const handle = createImportDoorHandler({database:bindings.DB,targets:attributedStatuspageTargets(owner),claim,installationId:key,ownerPrincipalId:owner,destination:'lamp',
      format:'json',limits:doorLimits,reversalPolicy:'preserve-conflicts', reviewedWriteGuard: plan => reviewedTeammateGuard(plan, owner),
      sourceErasureGuard: instatusUserErasureGuard,
      // Resolved once the grant is verified and before it is recorded: a Business
      // plan or apply of a dry run past its review window is refused and writes nothing.
      source:async (namespace, grant)=> {
        instatus = namespace === 'instatus';
        if (instatus && (action === 'plan' || action === 'apply')) {
          const saved = action === 'apply' && typeof input?.planId === 'string' ? await repository.planSnapshot(key, input.planId, namespace) : null;
          const guard = saved && !saved.jobId ? reviewedTeammateGuard(saved.plan, owner) : undefined;
          if (guard && !await repository.allowed(guard)) throw new DoorError(CHANGED, 409);
          if (grant.catchup === 'bounded') {
            const prepared = action === 'plan' ? await preparing(namespace) : null;
            if (saved && hasTeammates(saved.plan) || prepared?.records.some(record => record.kind === 'teammate')) {
              throw new DoorError('teammate_access_requires_review',409);
            }
          }
        }
        const retained = isImportSource(namespace) && await refuseExpired(action, namespace, input);
        // The kit returns this complete, unapplied snapshot without parsing or
        // mapping. Changed bytes still prepare; expiry and grant checks still run.
        return importSource(namespace,isImportSource(namespace) && !retained ? preparing(namespace) : null);
      },
    });
    const response = await handle(read?.request ?? c.req.raw);
    if (!response) return c.notFound();
    if (instatus && action === 'reconcile' && response.ok) {
      const receipt = await response.json() as {
        planId: string; ok: boolean; counts: { present: number; explained: number };
        sourceIds: Array<{ kind: string; sourceId: string; status: 'present' | 'explained' | 'mismatched'; reason?: string; conflicts?: string[] }>;
      };
      const saved = await repository.planSnapshot(key, receipt.planId, 'instatus');
      if (!saved) return c.json({error:'snapshot_withdrawn'}, 410);
      const mismatched = await repository.mismatchedTeammates(saved.plan, owner);
      for (const row of receipt.sourceIds) {
        if (row.kind !== 'teammate' || !mismatched.has(row.sourceId) || row.status === 'mismatched') continue;
        receipt.ok = false;
        receipt.counts[row.status]--;
        row.status = 'mismatched';
        row.conflicts = ['reviewed_teammate_access_changed'];
        delete row.reason;
      }
      return c.json(receipt, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    }
    if (action !== 'plan' || !response.ok) return settle(c.req.path, response, owner, authority, work => c.executionCtx.waitUntil(work));
    // Business reads what the move does to the company's subscribers from the dry run itself: by channel, how many
    // come across subscribed and how many cannot. Counts only, never an address.
    const planned = await response.json() as { planId?: string };
    const saved = typeof planned.planId === 'string' ? await repository.planSnapshot(key, planned.planId) : null;
    if (!saved) return c.json(planned, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const report = reportFromPlan(saved.plan);
    const instatusReceipt = moveInPlan(saved.plan).namespace === 'instatus' ? {
      entityCounts: report.counts,
      exceptions: report.items.filter(item => item.outcome !== 'imported').map(({ kind, sourceId, outcome, reason }) => ({ kind, sourceId, outcome, reason })),
    } : {};
    return c.json({ ...planned, subscriberChannels: report.subscriberChannels, ...instatusReceipt }, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  });

  // The owner's own Move in: the current owner session, same-origin requests,
  // one source per request (X-Import-Source), on the same allow-list and door key.
  app.all(`${operatorPrefix}*`,async c=> {
    const session = await auth().getSession(c.req.raw);
    if (!session) return c.json({error:'owner_required'},401);
    const authority = sessionAuthority(session);
    if (!await repository.allowed(authority)) return c.json({error:'owner_required'},401);
    const name = c.req.header('X-Import-Source') ?? '';
    if (!isImportSource(name)) return c.json({error:'unknown_import_source'},400);
    const principal = (await readInstallationOwner(bindings.DB))?.id;
    if (!principal) return c.json({error:'owner_required'},409);
    // On a Business-provisioned install the owner's claim opens the door; Move in
    // never records it closed first.
    await openDoorAtFirstClaim(bindings);
    const key = await repository.key(bindings);
    await repository.ensureSettings(key, authority);
    const action = c.req.path.slice(operatorPrefix.length);
    const read = c.req.method === 'POST' && ['plan', 'apply', 'undo'].includes(action) ? await readFirst(c.req.raw) : undefined;
    if (read === null) return c.json({error:'request_too_large'},413);
    const input = read?.input ?? null, request = read?.request ?? c.req.raw;
    if (name === 'instatus' && session.operator.role !== 'owner' && ['apply', 'undo'].includes(action) && typeof input?.planId === 'string') {
      const saved = await repository.planSnapshot(key, input.planId, name);
      const plan = saved?.plan ?? await repository.jobPlan(key, name, input.planId);
      if (plan && hasTeammates(plan)) return c.json({error:'Only a Lamp Owner can apply or undo a teammate import.'},403);
    }
    const approvalEmail = action === 'apply' && typeof input?.planId === 'string'
      ? await repository.approvalEmail(key, name, input.planId, principal, session.operator)
      : session.operator.email;
    const handler = async (prepared: Promise<Prepared> | null) => createImportOperatorHandler({database:bindings.DB,targets:attributedStatuspageTargets(session.operator.id),installationId:key,appOrigin:authOrigin(bindings),
      ownerEmail:approvalEmail,ownerPrincipalId:principal,namespace:name,destination:'lamp',format:'json',limits:doorLimits,reversalPolicy:'preserve-conflicts',
      ...(await importSource(name,prepared))!,
      reviewedWriteGuard: plan => reviewedTeammateGuard(plan, session.operator.id),
      sourceErasureGuard: instatusUserErasureGuard,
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
      const again = await prepareBytes(bytes, name, principal, session.operator.id, authority, false, reviewed.asOf, !reviewed.pageState);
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
          const before = await service.importedBefore(bytes, name, session);
          if (before) return c.json(before, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          // A dry run is always of the page as it is now, at the current time: an
          // earlier one of these bytes stands only while it is within its review
          // window and still plans the same now, and is replaced otherwise.
          const now = await prepareBytes(bytes, name, principal, session.operator.id, authority, false);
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
          ? !!bytes && await service.reviewDestination(saved.plan, reviewed.page, reviewed.pageState, principal, session.operator.id, authority)
          : await stillPlans(reviewed, bytes);
      }
      catch (cause) { return c.json({ error: refusal(cause) }, 409); }
      if (!current) return c.json({ error: CHANGED }, 409);
    }
    if (action === 'undo' && typeof input?.planId === 'string') {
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
    if (action !== 'plan' || !response.ok) return response;
    const plan = await response.json() as { planId?: string };
    if (!plan.planId) return c.json(plan, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    const saved = await repository.planSnapshot(key, plan.planId);
    return c.json(saved ? { ...plan, ...await service.planReport(saved.plan, saved.jobId, session) } : plan, 200, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  });
}
