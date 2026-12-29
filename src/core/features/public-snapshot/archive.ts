/** Cursors seek through the immutable ordering rather than walking an OFFSET. */
export interface ArchiveCursor { at: string; id: string; kind: "incident" | "maintenance" | "incident-update" | "maintenance-notice" }
export interface ArchivePage {
  kind: "history" | "month" | "feed" | "incident" | "maintenance" | "api-incidents" | "api-maintenance";
  cursor?: string;
  month?: string;
  nextCursor: string | null;
  /** Timestamp of the first unseen event, for aging a retained first feed page. */
  nextAt?: string;
  pageSize: number;
  componentSlug?: string;
  previousMonth?: string;
  nextMonth?: string;
  /** False when this answer is not one of the publisher's own pages: it is served but never stored. */
  stored?: boolean;
}
export const ARCHIVE_PAGE_SIZE = 50;

// Match the database's binary order for equal-time event IDs, including
// imported IDs. The same tuple determines where the next page begins.
const descending = (a: string, b: string) => a === b ? 0 : a < b ? 1 : -1;
export function compareFeedEvents(left: ArchiveCursor, right: ArchiveCursor) {
  return descending(left.at, right.at) || descending(left.id, right.id) || descending(left.kind, right.kind);
}

export function encodeArchiveCursor(value: ArchiveCursor) {
  return btoa(JSON.stringify(value)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
/** The texts the publisher issues for a page anchor: the first page writes the
 * record as at,id,kind and an archive page writes the row it read (id,at[,recordId],kind).
 * Any other text naming the same record is not a page the publisher produced. */
export function issuedArchiveCursors(row: { id: string; at: string; kind: ArchiveCursor["kind"]; recordId?: string }) {
  const read = row.recordId === undefined ? { id: row.id, at: row.at, kind: row.kind } : { id: row.id, at: row.at, recordId: row.recordId, kind: row.kind };
  return [encodeArchiveCursor({ at: row.at, id: row.id, kind: row.kind }), encodeArchiveCursor(read as ArchiveCursor)];
}
export function decodeArchiveCursor(value: string): ArchiveCursor | null {
  if (!/^[A-Za-z0-9_-]{1,512}$/.test(value)) return null;
  try {
    const parsed = JSON.parse(atob(value.replaceAll("-", "+").replaceAll("_", "/"))) as ArchiveCursor;
    if (!parsed || !["incident", "maintenance", "incident-update", "maintenance-notice"].includes(parsed.kind) || !/^[A-Za-z0-9_.:-]{1,100}$/.test(parsed.id) || !Number.isFinite(Date.parse(parsed.at))) return null;
    return parsed;
  } catch { return null; }
}
export interface ArchiveRequest { kind: ArchivePage["kind"]; cursor?: string; month?: string; reference?: string; format?: "atom" | "rss"; componentSlug?: string }
export function parseArchiveKey(key: string): ArchiveRequest | null {
  let component = /^(?:archive\/components\/([A-Za-z0-9_-]{1,100})\/feed\/([A-Za-z0-9_-]{1,512})|components\/([A-Za-z0-9_-]{1,100})\/feed)\.(atom|rss)$/.exec(key);
  if (component) return { kind: "feed", componentSlug: component[1] ?? component[3], cursor: component[2], format: component[4] as "atom" | "rss" };
  const firstFeed = /^feed\.(atom|rss)$/.exec(key);
  if (firstFeed) return { kind: "feed", format: firstFeed[1] as "atom" | "rss" };
  let match = /^archive\/history\/([A-Za-z0-9_-]{1,512})\.html$/.exec(key);
  if (match) return { kind: "history", cursor: match[1] };
  match = /^(?:archive\/month\/|history\/)(\d{4}-(?:0[1-9]|1[0-2]))(?:\/([A-Za-z0-9_-]{1,512}))?\.html$/.exec(key);
  if (match) return { kind: "month", month: match[1], cursor: match[2] };
  match = /^archive\/feed\/([A-Za-z0-9_-]{1,512})\.(atom|rss)$/.exec(key);
  if (match) return { kind: "feed", cursor: match[1], format: match[2] as "atom" | "rss" };
  match = /^(incidents|maintenance)\/([^/]{1,200})\.html$/.exec(key);
  if (match) {
    try { return { kind: match[1] === "incidents" ? "incident" : "maintenance", reference: decodeURIComponent(match[2]) }; } catch { return null; }
  }
  match = /^api\/public\/v1\/(incidents|maintenance)(?:\/([A-Za-z0-9_-]{1,100}))?\.json$/.exec(key);
  return match ? { kind: match[1] === "incidents" ? "api-incidents" : "api-maintenance", cursor: match[2] } : null;
}
export function historyArchiveKey(month: string | undefined, cursor: string | undefined) {
  if (cursor && !decodeArchiveCursor(cursor)) return "history/invalid.html";
  return month ? cursor ? `archive/month/${month}/${cursor}.html` : `history/${month}.html` : cursor ? `archive/history/${cursor}.html` : "history.html";
}
export function feedArchiveKey(format: "atom" | "rss", cursor: string | undefined) {
  return cursor ? decodeArchiveCursor(cursor) ? `archive/feed/${cursor}.${format}` : "feed/invalid" : `feed.${format}`;
}

export function componentFeedArchiveKey(slug: string, format: "atom" | "rss", cursor: string | undefined) {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(slug)) return "feed/invalid";
  return cursor ? decodeArchiveCursor(cursor) ? `archive/components/${slug}/feed/${cursor}.${format}` : "feed/invalid" : `components/${slug}/feed.${format}`;
}
