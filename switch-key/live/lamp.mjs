// The built Lamp on throw-away local stores. Only the clock and the network edge are ours.
import { openStatusJourney } from '../../tests/e2e/helpers/status-journey.mjs';

const RealDate = Date;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function openLamp(startsAt) {
  let now = RealDate.parse(startsAt), lamp;
  globalThis.Date = class extends RealDate {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  };
  const sent = [];
  const note = row => sent.push({ at: now, during: lamp?.during ?? 'setup', ...row });
  /** Mail provider, webhook receivers and Twilio. Each accepts everything; we note what it was asked. */
  async function edge(request) {
    const url = new URL(request.url);
    if (url.href === 'https://api.resend.com/emails') {
      const mail = await request.clone().json();
      note({ channel: 'email', key: request.headers.get('Idempotency-Key') ?? '', to: mail.to, subject: mail.subject, text: mail.text, headers: mail.headers });
      return undefined;
    }
    if (url.hostname === 'hooks.example.com') {
      note({ channel: 'webhook', key: request.headers.get('webhook-id') ?? '', to: [url.href], text: await request.text() });
      return new Response(null, { status: 204 });
    }
    if (url.hostname === 'api.twilio.com') {
      const form = new URLSearchParams(await request.text());
      note({ channel: 'sms', key: '', to: [form.get('To')], text: form.get('Body') });
      return Response.json({ sid: 'SM' + String(sent.length).padStart(32, '0') }, { status: 201 });
    }
  }
  try {
    lamp = await openStatusJourney({ builtWorker: true, signInInitially: false, providerEdge: edge });
  } catch (cause) { globalThis.Date = RealDate; throw cause; }
  const setClock = async at => {
    now = at;
    const answer = await lamp.raw('/test/clock', { method: 'PUT', body: JSON.stringify({ now }) });
    if (answer.status !== 204) throw new Error('The clock could not be moved.');
  };
  await setClock(now);

  const due = `SELECT (SELECT count(*) FROM notification_outbox WHERE completed_at IS NULL AND failed_at IS NULL AND available_at<=?1)
    + (SELECT count(*) FROM notification_delivery_records r WHERE r.outcome='queued' AND r.queued_at<=?1
      AND NOT EXISTS(SELECT 1 FROM notification_attempt_records a WHERE a.delivery_id=r.id)) AS waiting`;
  /** Lamp sends in the background: wait until nothing is due and nothing new arrives. */
  async function settle() {
    for (let round = 0, quiet = 0; round < 400; round++) {
      const before = sent.length;
      await pause(8);
      const { waiting } = await lamp.db.prepare(due).bind(new Date(now).toISOString()).first();
      quiet = waiting === 0 && sent.length === before ? quiet + 1 : 0;
      if (quiet === 3) return;
    }
    throw new Error(`Lamp still had notices to send at ${new Date(now).toISOString()}.`);
  }
  const { restart, close, tick, signIn } = lamp;
  async function keepAlive() {
    const later = RealDate.now() + 86_400_000;
    await lamp.db.batch([lamp.db.prepare('UPDATE oa_sessions SET expires_at=?').bind(later),
      lamp.db.prepare('UPDATE subscriber_tokens SET expires_at=? WHERE expires_at IS NOT NULL').bind(new RealDate(later).toISOString())]);
  }
  Object.assign(lamp, {
    /** SQLite reads the machine's own clock, which we cannot move: there October's sessions and links have expired. Give them a later end. */
    keepAlive,
    async signIn(...args) {
      await signIn(...args);
      await keepAlive();
    },
    sent, setClock, settle, during: 'setup',
    /** The minute job at one moment. In production it runs every minute. */
    async minute(at) {
      await setClock(at);
      await tick(at);
      await settle();
    },
    async restart(options) { await restart(options); await setClock(now); },
    async stop() { globalThis.Date = RealDate; await close(); },
  });
  return Object.defineProperty(lamp, 'now', { get: () => now });
}
