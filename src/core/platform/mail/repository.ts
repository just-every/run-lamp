export interface MailSendRecord { id: string; envelope_hash: string; provider_receipt: string | null; state: 'sending' | 'accepted' | 'uncertain' | 'rejected'; created_at: string; updated_at: string }
/** Only Managed mail claims a message key, and it ends each request after 15 seconds. */
const SUBMISSION_MS = 30_000;

export function createMailSendRepository(database: D1Database) {
  return {
    async claim(id: string, hash: string, now: string, messageKey: string | null = null) {
      const result = await database.prepare("INSERT INTO mail_send_ledger (id,envelope_hash,state,created_at,updated_at,message_key) VALUES (?,?,'sending',?,?,?) ON CONFLICT(id) DO NOTHING").bind(id, hash, now, now, messageKey).run();
      return result.meta.changes === 1;
    },
    async get(id: string) { return database.prepare('SELECT * FROM mail_send_ledger WHERE id = ?').bind(id).first<MailSendRecord>(); },
    async receiptForMessageKey(messageKey: string) {
      return (await database.prepare("SELECT provider_receipt FROM mail_send_ledger WHERE message_key = ? AND state = 'accepted' AND provider_receipt IS NOT NULL LIMIT 1").bind(messageKey).first<{ provider_receipt: string }>())?.provider_receipt ?? null;
    },
    /** A message with this key is being submitted now, so its relay Message-ID may still come. An older claim lost its
     * record: waiting for it would keep the next updates, the all-clear among them, from every subscriber. */
    async messageKeyInFlight(messageKey: string) {
      return Boolean(await database.prepare("SELECT 1 FROM mail_send_ledger WHERE message_key = ? AND state = 'sending' AND updated_at > ? LIMIT 1")
        .bind(messageKey, new Date(Date.now() - SUBMISSION_MS).toISOString()).first());
    },
    /** Without this record nobody can tell later whether the message left, so the caller must not read it as refused. */
    async finish(id: string, state: 'accepted' | 'uncertain' | 'rejected', providerReceipt: string | null = null) {
      try {
        await database.prepare('UPDATE mail_send_ledger SET state = ?, provider_receipt = COALESCE(?, provider_receipt), updated_at = ? WHERE id = ?').bind(state, providerReceipt, new Date().toISOString(), id).run();
      } catch (cause) {
        if (state === 'rejected') throw cause;
        throw Object.assign(new Error('Lamp could not record what became of this message. It may have been sent, so Lamp does not send it again.', { cause }), { retryable: false, uncertain: true, providerMessageId: id });
      }
    },
    async releaseRejected(id: string) { await database.prepare("DELETE FROM mail_send_ledger WHERE id = ? AND state = 'sending'").bind(id).run(); },
  };
}
export type MailSendRepository = ReturnType<typeof createMailSendRepository>;
