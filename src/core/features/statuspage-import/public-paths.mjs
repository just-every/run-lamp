/** Shared public snapshot path policy, also used before Vite handles a request. */
export const sourceFeedPaths = { statuspage: ["/history.atom"], betterstack: ["/feed.atom"], instatus: ["/history.atom"], sorry: [] };
const reserved = new Set(["app", "api", "auth", "signin", "setup", "health", "docs", "lamp", "history", "assets", "app-assets", "brand", "subscribe", "unsubscribe", "manage", "confirm-subscription", "node_modules", "src", "cdn-cgi"]);
const sorryMonths = "(?:january|february|march|april|may|june|july|august|september|october|november|december)";
export const isSorryHistoryMonthPath = (path) => new RegExp(`^/history/[0-9]{4}/${sorryMonths}/?$`, "iu").test(path);
const sorryHistoryNotice = new RegExp(`^/history/[0-9]{4}/${sorryMonths}/([A-Za-z0-9_-]+)$`, "iu");
/** Sorry also links a notice under its month (/history/2025/november/<id>-<slug>); it is the same notice as /notices/<id>-<slug>. */
export const sorryNoticeAlias = (path) => { const match = sorryHistoryNotice.exec(path); return match ? `/notices/${match[1]}` : path; };
/** Addresses a Sorry page used that Lamp has no record for: a notice it does not hold (such as one posted on Sorry after
 * the move), and Sorry's subscribe, subscriber and audience (manage subscription) pages. */
export const isSorryMovedPath = (path) => /^\/notices\/[A-Za-z0-9_-]+$/u.test(sorryNoticeAlias(path)) || /^\/(?:subscriber|subscribers|audience)(?:\/[A-Za-z0-9_.-]+)*\/?$/u.test(path);
export function isImportAliasPath(path) {
  if (path === "/history/" || path === "/notices" || isSorryHistoryMonthPath(path) || sorryHistoryNotice.test(path)) return true;
  // Lamp already serves these source-compatible addresses as its own feeds; /feed is Better Stack's public RSS address.
  if (path === "/feed.atom" || path === "/feed") return false;
  if (Object.values(sourceFeedPaths).some((paths) => paths.includes(path))) return true;
  if (!/^\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*\/?$/u.test(path)) return false;
  const first = path.split("/")[1].toLowerCase();
  if (first.startsWith("_") || first.startsWith("@") || reserved.has(first)) return false;
  if (first === "maintenance") return /^\/maintenance\/[A-Za-z0-9_-]+$/u.test(path) && !/^\/maintenance\/SCH-/iu.test(path);
  if (first === "incidents") return /^\/incidents\/[A-Za-z0-9_-]+$/u.test(path) && !/^\/incidents\/INC-/iu.test(path);
  return true;
}
export const isLampPermalink = (path) => /^\/(?:incidents\/INC|maintenance\/SCH)-[1-9][0-9]*$/u.test(path);
