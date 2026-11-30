import { defaultPublicFooter, type PublicFooter } from "../../shared/public-footer";
import { escapeHtml } from "./format";

export const publicAccessibilityReportPath = "/accessibility/vpat";

export function publicSupportBlock(footer: PublicFooter = defaultPublicFooter) {
  const { supportEmail, contactUrl, twitterUrl, facebookUrl } = footer;
  const contacts = [
    supportEmail && [`mailto:${supportEmail.replace(/[?#%]/g, character => encodeURIComponent(character))}`, supportEmail],
    contactUrl && [contactUrl, "Contact us"],
    twitterUrl && [twitterUrl, "X / Twitter"],
    facebookUrl && [facebookUrl, "Facebook"],
  ].filter(Boolean) as [string, string][];
  if (contacts.length === 0) return "";
  const links = contacts.map(([href, label]) => `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`).join("");
  return `<section class="public-support" aria-labelledby="public-support-title"><h2 id="public-support-title">Need support?</h2><ul>${links}</ul></section>`;
}

export function footerSignIn(show: boolean | undefined, signIn: string) {
  return show === false ? "" : `<a data-lamp-signin href="${escapeHtml(signIn)}">Sign in</a>`;
}
