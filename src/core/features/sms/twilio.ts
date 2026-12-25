export interface TwilioConfig { accountSid?: string; authToken?: string; fromNumber?: string; messagingService?: string }
export function twilioConfigured(config: TwilioConfig): boolean {
  return Boolean(config.accountSid && config.authToken && (config.fromNumber || config.messagingService));
}
function base64(bytes: Uint8Array) { return btoa(String.fromCharCode(...bytes)); }
export async function verifyTwilioSignature(secret: string | undefined, url: string, params: URLSearchParams, signature: string | null) {
  if (!secret || !signature) return false;
  const unique = [...new Set(params.keys())].sort();
  let signed = url;
  for (const key of unique) for (const value of [...new Set(params.getAll(key))].sort()) signed += key + value;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), {name:"HMAC",hash:"SHA-1"}, false, ["sign"]);
  const expected = base64(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(signed))));
  if (expected.length !== signature.length) return false;
  let different = 0;
  for (let i=0; i<expected.length; i++) different |= expected.charCodeAt(i) ^ signature.charCodeAt(i);
  return different === 0;
}
/** No answer says whether Twilio took the text, so it is never sent again. */
export class SmsUnconfirmed extends Error {
  readonly uncertain = true;
  constructor(options?: ErrorOptions) { super("Twilio did not confirm the text. It may have been sent.", options); }
}
/** The provider said it did not take this request, so sending it again cannot reach the reader twice.
 * A refusal is final. Any other failure leaves it open and is never retried. */
export class SmsProviderBusy extends Error {}
export async function sendTwilio(config: TwilioConfig, input: {to:string;body:string;statusCallback?:string}) {
  if (!twilioConfigured(config)) throw new Error("SMS sending is not configured.");
  const form = new URLSearchParams({To:input.to, Body:input.body});
  if (config.messagingService) form.set("MessagingServiceSid",config.messagingService);
  else form.set("From",config.fromNumber!);
  if (input.statusCallback) form.set("StatusCallback",input.statusCallback);
  let response: Response;
  try { response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.accountSid!)}/Messages.json`, {
    method:"POST", redirect:"manual", headers:{"Content-Type":"application/x-www-form-urlencoded",Authorization:`Basic ${btoa(`${config.accountSid}:${config.authToken}`)}`}, body:form.toString(),
  }); } catch (cause) { throw new SmsUnconfirmed({cause}); }
  if (response.status === 429 || response.status === 503) throw new SmsProviderBusy(`Twilio could not take the SMS yet (HTTP ${response.status}).`);
  if (response.status >= 500) throw new SmsUnconfirmed();
  if (!response.ok) throw new Error(`Twilio refused the SMS (HTTP ${response.status}).`);
  const result = await response.json().catch(() => null) as {sid?:unknown} | null;
  if (typeof result?.sid !== "string" || !result.sid) throw new SmsUnconfirmed();
  return result.sid;
}
