import { escapeHtml } from "./format";

export function publicNavigation(current?: "status" | "history" | "subscribe", subscribeOffered = true) {
  return `<nav class="status-utilities" aria-label="Status page"><a href="/"${current === "status" ? ' aria-current="page"' : ""}>Status</a><a href="/history"${current === "history" ? ' aria-current="page"' : ""}>History</a>${subscribeOffered ? `<a class="subscribe-link" href="/#subscribe"${current === "subscribe" ? ' aria-current="step"' : ""}>Subscribe</a>` : ""}</nav>`;
}

/** What every public page's header shows of the business: its name, tagline and uploaded logo. */
export interface PublicBrand { pageName: string; tagline: string; hasLogo: boolean }

export function publicBrand(settings: { pageName: string; tagline: string; logoKey: string | null }): PublicBrand {
  return { pageName: settings.pageName, tagline: settings.tagline, hasLogo: Boolean(settings.logoKey) };
}

/** The one header of every public page (status, incident, history, maintenance, not-found and every subscriber
 *  answer): the business's logo whole or its generated mark, its name and tagline, and the page tabs. */
export function publicMasthead(brand: PublicBrand, current?: "status" | "history" | "subscribe", subscribeOffered = true) {
  const tagline = brand.tagline.trim();
  return `<header class="masthead"><div class="masthead-brand"><a class="brand" href="/"><img class="${brand.hasLogo ? "brand-logo" : "brand-mark"}" src="${brand.hasLogo ? "/assets/logo" : "/assets/mark.svg"}" alt=""><span>${escapeHtml(brand.pageName)}</span></a>${tagline ? `<p class="tagline">${escapeHtml(brand.tagline)}</p>` : ""}</div>${publicNavigation(current, subscribeOffered)}</header>`;
}
