import { noScriptSubscribeLink, subscribeHoneypot } from "./public-subscribe-markup";
import { escapeHtml } from "../public-snapshot/format";
import { updatesPaused, type PublicSubscriptionChannels } from "./public-subscription-channels";

/** Each channel has its own native form, so choosing one never needs script. */
/** Where this page cannot follow one incident on its own, it sends the reader to the page's own Subscribe, which
 *  carries this incident's updates with every other notice; a page with no way to subscribe says nothing. */
function pageSubscribe(channels: PublicSubscriptionChannels, pageName: string, resolved: boolean) {
  if (!channels.email && !channels.sms && !channels.slack && !channels.teams) return "";
  return `<section id="incident-follow" class="subscribe incident-follow" aria-labelledby="incident-follow-title"><div class="subscribe-copy"><h2 id="incident-follow-title">Get updates</h2><p>Subscribe to ${escapeHtml(pageName)} to hear about ${resolved ? "future incidents" : "this incident's later updates and any future notices"}.</p></div><div class="subscribe-options"><a class="subscribe-button" href="/#subscribe">Subscribe to updates</a></div></section>`;
}

export function incidentFollowMarkup(incident: { id: string; reference: string }, channels: PublicSubscriptionChannels, includeReport: boolean, pageName: string, resolved = false) {
  if (channels.paused) return `<section id="incident-follow" class="subscribe incident-follow"><p>${updatesPaused}</p></section>`;
  const fields = (channel: string) => `<input type="hidden" name="incidentId" value="${escapeHtml(incident.id)}"><input type="hidden" name="channel" value="${channel}">`;
  const report=`<div class="subscribe-components"><input type="hidden" name="includeReport" value="0"><label><input type="checkbox" name="includeReport" value="1"${includeReport?' checked':''}> Include the post-incident report</label></div>`;
  const email = channels.lampEmail ? `<form method="post" action="/subscribe/incident" data-subscribe-check>${fields("email")}<label for="incident-follow-email">Email address</label><div class="subscribe-row"><input id="incident-follow-email" name="email" type="email" autocomplete="email" required><button type="submit">Get incident updates</button></div>${report}${subscribeHoneypot}</form>${noScriptSubscribeLink("incident-follow", "Get incident updates")}` : "";
  const webhook = channels.webhook ? `<details class="subscribe-channel"><summary>Get updates by webhook</summary><form method="post" action="/subscribe/incident" data-subscribe-check>${fields("webhook")}<label for="incident-follow-endpoint">Webhook endpoint</label><input id="incident-follow-endpoint" name="destination" type="url" autocomplete="off" required><label for="incident-follow-contact">Contact email address</label><input id="incident-follow-contact" name="contactEmail" type="email" autocomplete="email" required>${report}<button type="submit">Confirm webhook subscription</button>${subscribeHoneypot}</form>${noScriptSubscribeLink("incident-follow", "Confirm webhook subscription")}</details>` : "";
  const sms = channels.sms ? `<details class="subscribe-channel"><summary>Get updates by SMS</summary><form method="post" action="/subscribe/incident">${fields("sms")}<label for="incident-follow-phone">Mobile number</label><input id="incident-follow-phone" name="phone" type="tel" autocomplete="tel" placeholder="+12025550100" required>${report}<button type="submit">Send opt-in text</button></form></details>` : "";
  if (!channels.lampEmail && !channels.sms && !channels.webhook) return pageSubscribe(channels, pageName, resolved);
  const description = `<p>Follow ${escapeHtml(incident.reference)} only. Confirm your subscription to receive its later updates.</p>`;
  return `<section id="incident-follow" class="subscribe incident-follow" aria-labelledby="incident-follow-title"><div class="subscribe-copy"><h2 id="incident-follow-title">Get updates on this incident</h2>${description}</div><div class="subscribe-options">${email}${sms}${webhook}</div></section>`;
}
