// The relay mails the owner and the visitors who confirmed in its own mail, nobody else, so with MAIL_PROVIDER=rer
// an unset MAIL_RECIPIENTS follows mail.sender's answer: its subscribe sitekey means subscribers, none means owner.
// Every other provider keeps the ordinary default, any.
export function mailRecipientsFor(env) {
  const stated = env.MAIL_RECIPIENTS?.trim();
  if (stated || env.MAIL_PROVIDER?.trim() !== "rer") return stated || "any";
  return env.MAIL_SUBSCRIBE_SITE_KEY?.trim() ? "subscribers" : "owner";
}
