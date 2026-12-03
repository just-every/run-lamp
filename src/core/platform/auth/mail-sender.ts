import type { MailSender as BaseMailSender } from '@runeditrun/rer/modules/operator-auth';
import type { MailSender } from '../mail';

/**
 * Base operator-auth's mail sender over Lamp's transport; the idempotency key is stable per Base delivery.
 * An uncertain send (the relay timed out or answered 5xx; the mail may still arrive) is returned as `uncertain`, so
 * Base keeps the link live and answers as for a sent link. Other failures go to Base's link policy.
 */
export function baseMailSender(mail: MailSender, scope: 'operator-auth' | 'owner-signin' | 'owner-proof'): BaseMailSender {
  return { async send(message) {
    try {
      const messageKey = scope === 'owner-proof' && 'messageKey' in message && typeof message.messageKey === 'string'
        ? message.messageKey : undefined;
      const receipt = await mail.send({ from: message.from, to: message.to[0], subject: message.subject, text: message.text,
        html: message.html, headers: message.headers, messageKey, idempotencyKey: `${scope}/${message.deliveryId}` });
      if (scope === 'owner-proof' && receipt.disposition !== 'suppressed' && receipt.provider === 'rer') {
        return { status: 'accepted', provider: 'rer', providerMessageId: receipt.providerMessageId };
      }
      return { status: receipt.disposition === 'suppressed' ? 'development' : 'accepted', provider: 'lamp-mail', providerMessageId: null };
    } catch (error) {
      if ((error as { uncertain?: unknown } | null)?.uncertain === true) return { status: 'uncertain', provider: 'lamp-mail', providerMessageId: null };
      throw error;
    }
  } };
}
