import type { AppBindings } from "../../app/types";
import { hashOpaqueToken } from "../security/opaque-tokens";

export type SubscriberSenderBindings = Partial<Pick<AppBindings, "MAIL_PROVIDER" | "MAIL_RECIPIENTS" | "MAIL_FROM" | "MAIL_RELAY_URL"
  | "MAIL_API_KEY" | "MAIL_SUBSCRIBE_SITE_KEY" | "MAIL_FROM_ADDRESS" | "MAIL_PROVIDER_API_KEY"
  | "MAIL_SECONDARY_PROVIDER" | "MAIL_SECONDARY_API_KEY" | "MAILGUN_REGION" | "SES_REGION" | "SES_CONFIGURATION_SET">>;

/** Both Workers must identify the same sender before passing visitor data to it. Only the digest crosses the RPC
 * or enters the readiness record. The page and app may legitimately hold different subscriber signing keys. */
export function subscriberSenderIdentity(env: SubscriberSenderBindings) {
  const provider = env.MAIL_PROVIDER || "resend";
  const scope = env.MAIL_RECIPIENTS || "any";
  const transport = provider === "rer"
    ? [env.MAIL_FROM, env.MAIL_RELAY_URL, env.MAIL_API_KEY, env.MAIL_SUBSCRIBE_SITE_KEY]
    : [env.MAIL_FROM_ADDRESS, env.MAIL_PROVIDER_API_KEY, env.MAIL_SECONDARY_PROVIDER, env.MAIL_SECONDARY_API_KEY,
       env.MAILGUN_REGION, env.SES_REGION, env.SES_CONFIGURATION_SET];
  return hashOpaqueToken(JSON.stringify(["lamp-subscriber-sender.v1", provider, scope, ...transport]));
}
