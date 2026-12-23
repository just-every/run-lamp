import type { PageSettingsService } from '../page-settings';
import type { OverviewRepository } from './repository';
import { checkSender, senderEvidenceKey, MANAGED_SENDER_NOTICE, type SenderCheckOptions } from './sender-check';

type CheckResult = { ok: boolean | null; reason: string | null };
/** A null result means Lamp could not complete the check. */
export interface LiveCheck extends CheckResult { checkedAt: string }
/** `elsewhere`: something answered at the public address, and it was not a Lamp page. */
type PageResult = CheckResult & { through: 'address' | 'worker'; elsewhere: boolean };
export interface SenderStatus { state: 'local' | 'off' | 'owner-only' | 'verified' | 'failed' | 'unchecked'; message: string | null; checkedAt: string | null }
export interface LiveStatus {
  preview: boolean;
  publicOrigin: string;
  publishedAt: string | null;
  page: (LiveCheck & PageResult) | null;
  subscribe: LiveCheck | null;
  sender: SenderStatus;
  /** The relay exposes submission, without a provider domain-verification read. */
  senderVerificationManaged: boolean;
}
export interface LiveStatusService {
  /** Current state; checks older than the latest publish or two minutes run first. */
  get(): Promise<LiveStatus>;
  /** The page and subscribe-form checks, as the minute Cron runs them. */
  runChecks(): Promise<void>;
  /** The mail-provider check, when the sender changed or a day has passed. */
  checkSenderIfDue(operatorEmail?: string): Promise<void>;
  firstRunComplete(): Promise<boolean>;
  completeFirstRun(attempt: string, source: "installer" | "complete"): Promise<void>;
}

const PAGE_STEP = 'page-check';
export const OWNER_ONLY_SENDER_NOTICE = 'Email goes to the owner only: the owner\'s sign-in link. Subscriber and incident email is off.';
const SENDER_FAILED_STEP = 'sender-failed';
const PAGE_CHECK_MAX_AGE_MS = 2 * 60_000;
const SENDER_CHECK_MAX_AGE_MS = 24 * 60 * 60_000;
const NOT_ANSWERING = 'Your public page is not answering. Check the deployment address in Settings.';
const UNVERIFIED = 'Lamp could not verify your public page. Open the address to check it.';
const ELSEWHERE = 'This address still leads to another page, not to Lamp.';
const NO_FORM ='No subscribe form found. Check your public address in Settings.';

async function blockedCloudflareCheck(response: Response) {
  if (response.headers.get('CF-Mitigated') === 'challenge') return true;
  if (response.headers.get('Server') !== 'cloudflare') return false;
  // Cloudflare can use 1042 for both a refused subrequest and an inactive route.
  const blocked = /^(?:1010|1019|1020|1021|1024|1042)$/;
  if (blocked.test(response.headers.get('CF-Error-Code') ?? '')) return true;
  const size = Number(response.headers.get('Content-Length'));
  return size > 0 && size <= 32 && response.headers.get('Content-Type')?.startsWith('text/plain')
    && blocked.test((await response.text()).trim().replace(/^error code: /, ''));
}

/** Before the name moves, the former status page answers at the public address, itself or by forwarding to its own
 * host. Every page Lamp serves names its snapshot; an answer without that name is somebody else's. */
function answeredElsewhere(response: Response, origin: string) {
  if (response.headers.has('X-Lamp-Snapshot-Version')) return false;
  const forward = response.headers.get('Location');
  if (response.status >= 300 && response.status < 400 && forward) return new URL(forward, origin).hostname !== new URL(origin).hostname;
  return response.status === 200 && Boolean(response.headers.get('Content-Type')?.includes('text/html'));
}

export function createLiveStatusService(repository: OverviewRepository, settings: PageSettingsService, options: {
  preview?: boolean;
  publicOrigin: () => Promise<string>;
  publishedAt: () => Promise<string | null>;
  /** A page that has not launched, or sends nothing to subscribers, offers no subscribe form; that is not a failure. */
  subscribeWithheld: () => Promise<boolean>;
  sender: SenderCheckOptions;
  pageWorker?: Pick<Fetcher, 'fetch'>;
  fetcher?: typeof fetch;
}): LiveStatusService {
  const subscribeExpected = !options.sender.local && !options.sender.ownerOnly && options.sender.provider !== 'none';

  async function runChecks() {
    // Nothing is published before first-run setup; there is nothing to check yet.
    if (!await options.publishedAt()) return;
    const origin = await options.publicOrigin();
    const through = options.pageWorker ? 'worker' : 'address';
    let page: PageResult = { through, ok: null, reason: UNVERIFIED, elsewhere: false };
    let subscribe: CheckResult | null = null;
    try {
      // Workerd supports manual/follow, not the browser's error redirect mode.
      // Fetch once without following, then require the canonical response itself.
      const request = new Request(`${origin}/`, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { Accept: 'text/html' } });
      const response = options.pageWorker ? await options.pageWorker.fetch(request) : await (options.fetcher ?? fetch)(request);
      if (!options.pageWorker && answeredElsewhere(response, origin)) {
        // Neither live nor broken, and the subscribe form there is not Lamp's.
        page = { through, ok: null, reason: ELSEWHERE, elsewhere: true };
        await response.body?.cancel();
      } else if (response.status !== 200 || !response.headers.get('Content-Type')?.includes('text/html')) {
        if (options.pageWorker || !await blockedCloudflareCheck(response)) page = { through, ok: false, reason: NOT_ANSWERING, elsewhere: false };
        if (!response.bodyUsed) await response.body?.cancel();
      } else {
        page = { through, ok: true, reason: null, elsewhere: false };
        if (subscribeExpected && !await options.subscribeWithheld()) {
          // Inspect the actual rendered form.
          const forms = (await response.text()).match(/<form\b[^>]*>[\s\S]*?<\/form>/gi) ?? [];
          const found = forms.some(form => /\baction=["']\/subscribe["']/i.test(form) && /\bmethod=["']post["']/i.test(form) && /<input\b[^>]*\bname=["']email["']/i.test(form) && /<button\b/i.test(form));
          subscribe = { ok: found, reason: found ? null : NO_FORM };
        } else await response.body?.cancel();
      }
    } catch { /* A transport failure is inconclusive. Keep any result already established. */ }
    await repository.record(PAGE_STEP, JSON.stringify({ origin, page, subscribe }));
  }

  async function storedPageChecks(origin: string) {
    const checkedAt = (await repository.evidence()).find(row => row.step === PAGE_STEP);
    if (!checkedAt) return null;
    const value = JSON.parse(checkedAt.evidence_key) as { origin: string; page: PageResult | string | null; subscribe: CheckResult | null };
    // Older results did not distinguish a failed check from a failed page, nor another service's page from Lamp's.
    if (value.origin !== origin || !value.page || typeof value.page !== 'object' || typeof value.page.elsewhere !== 'boolean' || value.page.through !== (options.pageWorker ? 'worker' : 'address')) return null;
    return { ...value, page: value.page, checkedAt: checkedAt.checked_at };
  }

  async function checkSenderIfDue(operatorEmail = '') {
    if (options.sender.local || options.sender.ownerOnly || options.sender.provider === 'none') return;
    const value = await settings.get();
    if (!value) return;
    const key = await senderEvidenceKey(value.mailFromAddress, options.sender);
    const evidence = await repository.evidence();
    const last = evidence.find(row => (row.step === 'sender' && row.evidence_key === key) || (row.step === SENDER_FAILED_STEP && row.evidence_key.startsWith(`${key}\n`)));
    if (last && Date.now() - Date.parse(last.checked_at) < SENDER_CHECK_MAX_AGE_MS) return;
    try {
      await checkSender(value.mailFromAddress, operatorEmail, options.sender);
      await repository.clear(SENDER_FAILED_STEP);
      await repository.record('sender', key);
    } catch (cause) {
      await repository.clear('sender');
      await repository.record(SENDER_FAILED_STEP, `${key}\n${cause instanceof Error ? cause.message : 'Your mail provider could not confirm the sender.'}`);
    }
  }

  async function sender(): Promise<SenderStatus> {
    if (options.sender.provider === 'none') return { state: 'off', message: 'Email is off for this installation', checkedAt: null };
    if (options.sender.local) return { state: 'local', message: null, checkedAt: null };
    if (options.sender.ownerOnly) return { state: 'owner-only', message: OWNER_ONLY_SENDER_NOTICE, checkedAt: null };
    const value = await settings.get();
    if (!value) return { state: 'unchecked', message: null, checkedAt: null };
    const key = await senderEvidenceKey(value.mailFromAddress, options.sender);
    const evidence = await repository.evidence();
    const verified = evidence.find(row => row.step === 'sender' && row.evidence_key === key);
    if (verified) return { state: 'verified',
      message: options.sender.provider === 'rer' ? MANAGED_SENDER_NOTICE : null,
      checkedAt: verified.checked_at };
    const failed = evidence.find(row => row.step === SENDER_FAILED_STEP && row.evidence_key.startsWith(`${key}\n`));
    return failed ? { state: 'failed', message: failed.evidence_key.slice(key.length + 1), checkedAt: failed.checked_at } : { state: 'unchecked', message: null, checkedAt: null };
  }

  return {
    async get() {
      const [origin, publishedAt] = await Promise.all([options.publicOrigin(), options.publishedAt()]);
      let stored = await storedPageChecks(origin);
      const stale = !stored || Date.now() - Date.parse(stored.checkedAt) > PAGE_CHECK_MAX_AGE_MS || (publishedAt !== null && Date.parse(stored.checkedAt) < Date.parse(publishedAt));
      if (stale && publishedAt) { await runChecks(); stored = await storedPageChecks(origin); }
      await checkSenderIfDue();
      const page = stored ? { ...stored.page, checkedAt: stored.checkedAt } : null;
      const subscribe = stored?.subscribe && subscribeExpected && !await options.subscribeWithheld() ? { ...stored.subscribe, checkedAt: stored.checkedAt } : null;
      return { preview: options.preview === true, publicOrigin: origin, publishedAt, page, subscribe, sender: await sender(),
        senderVerificationManaged: !options.sender.local && options.sender.provider === 'rer' && options.sender.mail.configured };
    },
    runChecks,
    checkSenderIfDue,
    // First-run setup at /setup is stored once and never cleared by a setup rerun.
    async firstRunComplete() { return (await repository.evidence()).some(row => row.step === 'first-run'); },
    async completeFirstRun(attempt, source) {
      if (!(await settings.get())?.pageName.trim()) throw new Error('Enter your page name first.');
      await repository.completeFirstRun(attempt, source);
    },
  };
}
