import { z } from "zod";
import { SorryReadError, SorryTemplatePageError } from "./errors.ts";

export const sorryLimits = { maxBytes: 8 * 1024 * 1024, maxRecords: 5000, maxRecordBytes: 512 * 1024, files: 200, pages: 50, subscribersPerPage: 500 };
export const sorryId = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/u);
// Older Workers accept only a bare UUID for inactive undo. Refuse cross-mode
// references before looking up members, including after a version rollback.
export const activePlanId = z.templateLiteral(["active-", z.uuid()]);
export const recordId = z.string().regex(/^(?:0|[1-9][0-9]*)$/u).max(128);
const text = z.string().max(100_000);
const time = z.string().datetime({ offset: true });
const optionalTime = time.nullable().optional();
export const componentSchema = z.object({
  id: recordId, name: text, description: text.nullable().optional(), state: z.enum(["operational", "degraded", "partially-degraded", "under-maintenance"]),
  parent_id: recordId.nullable().optional(), position: z.number().int().optional(), created_at: time, updated_at: time.optional(),
}).passthrough();
export const updateSchema = z.object({ id: recordId.optional(), content: text, state: z.string().nullable().optional(), created_at: time, updated_at: time.optional() }).passthrough();
export const noticeSchema = z.object({
  id: recordId, type: z.enum(["planned", "unplanned", "general"]), subject: text, state: z.string().nullable().optional(),
  created_at: time, updated_at: time.optional(), began_at: optionalTime, ended_at: optionalTime,
  begins_at: optionalTime, ends_at: optionalTime, url: z.string().url().optional(), link: z.string().url().optional(),
  components: z.array(z.object({ id: recordId }).passthrough()).optional(), component_ids: z.array(recordId).optional(),
  updates: z.array(updateSchema).optional(), latest_update: updateSchema.optional(),
}).passthrough();
export const subscriberSchema = z.object({
  id: recordId, email: z.string().max(320).nullable().optional(), notify_by_email: z.boolean(),
  components: z.array(z.object({ id: recordId }).passthrough()).optional(), component_ids: z.array(recordId).optional(),
}).passthrough();
// Saved inactive intake can account for missing evidence without treating
// it as permission. Ordinary live reads retain the required boolean.
export const inactiveSubscriberSchema = subscriberSchema.extend({ notify_by_email: z.boolean().nullable().optional() });
export const publicPageSchema = z.object({ name: text, url: z.string().url(), id: sorryId.optional(), created_at: time, updated_at: time.optional() }).passthrough();
export const managementPageSchema = z.object({ id: sorryId, name: text, endpoint: z.string().min(1).max(2048), created_at: time, updated_at: time.optional() }).passthrough();
/** Sorry templates expose reusable wording, not lifecycle or component-state
 * defaults. component_id scopes availability to one collection page only. */
const templateShape = {
  id: sorryId, name: text, subject: text.optional(),
  initial_comment: text.optional(), content: text.optional(),
  component_id: sorryId.nullable().optional(),
  page_id: sorryId.optional(), created_at: time, updated_at: time.optional(),
};
export const noticeTemplateSchema = z.object(templateShape).passthrough()
  .refine(row => row.subject !== undefined, "A Sorry notice template needs its subject.")
  .refine(row => row.initial_comment !== undefined || row.content !== undefined, "A Sorry notice template needs initial_comment or content.")
  .refine(row => row.initial_comment === undefined || row.content === undefined || row.initial_comment === row.content, "Sorry template initial_comment and content disagree; nothing was imported.");
export const updateTemplateSchema = z.object(templateShape).passthrough()
  .refine(row => row.initial_comment !== undefined || row.content !== undefined, "A Sorry update template needs content or initial_comment.")
  .refine(row => row.initial_comment === undefined || row.content === undefined || row.initial_comment === row.content, "Sorry template initial_comment and content disagree; nothing was imported.");
export type SorryTemplate = z.infer<typeof updateTemplateSchema>;

/** Both documented template collections use count plus this pagination
 * envelope. Missing/inconsistent pages refuse instead of implying completeness. */
export function templatePagination(value: ObjectValue, number: number, before: number, previous?: { total: number; perPage: number; pages: number }): { next: boolean; total: number; perPage: number; pages: number } {
  const rows = value.response;
  if (!Array.isArray(rows) || value.count !== rows.length) throw new SorryTemplatePageError("Sorry template count does not match its response records.");
  if (!value.pagination || typeof value.pagination !== "object" || Array.isArray(value.pagination)) throw new SorryTemplatePageError();
  const page = object(value.pagination);
  const total = Number(page.count), perPage = Number(page.per_page), pages = Number(page.pages);
  // Sorry can report zero pages on the first (and only) empty response.
  if (page.pages === 0 && page.count === 0 && !rows.length && number === 1 && !previous && before === 0 &&
      page.current === 1 && page.previous === null && page.next === null && Number.isSafeInteger(page.per_page) && perPage > 0) {
    return { next: false, total, perPage, pages };
  }
  if (![page.count, page.per_page, page.pages].every(Number.isSafeInteger) || total < 0 || perPage < 1 || pages < 1
    || pages !== Math.max(1, Math.ceil(total / perPage)) || page.current !== number || number > pages
    || page.previous !== (number === 1 ? null : number - 1) || page.next !== (number < pages ? number + 1 : null)
    || rows.length > perPage || number < pages && rows.length !== perPage
    || number === pages && before + rows.length !== total
    || previous && (previous.total !== total || previous.perPage !== perPage || previous.pages !== pages)) {
    throw new SorryTemplatePageError();
  }
  return { next: number < pages, total, perPage, pages };
}

export type SorryComponent = z.infer<typeof componentSchema>;
export type SorryNotice = z.infer<typeof noticeSchema>;
export type SorryUpdate = z.infer<typeof updateSchema>;
export type SorrySubscriber = z.infer<typeof inactiveSubscriberSchema>;
export type ObjectValue = Record<string, unknown>;

export function object(value: unknown): ObjectValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new SorryReadError("invalid", "Sorry returned an undocumented response envelope.");
  return value as ObjectValue;
}

/** No userinfo, access query or non-public destination can be a source endpoint. */
export function publicUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new SorryReadError("invalid", "Enter the complete HTTPS public Sorry page URL."); }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/gu, "");
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.port || url.href !== value && url.href !== `${value}/`
    || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.includes(":") || /^\d+(?:\.\d+){0,3}$/u.test(host) || !host.includes(".")) throw new SorryReadError("invalid", "Sorry needs an unrestricted public HTTPS URL without credentials, query parameters or a local address.");
  return url;
}

export function publicCollectionPath(path: string): string {
  if (!/^\/api\/v1\/(?:components|notices)$/u.test(path)) throw new SorryReadError("invalid", "Unsupported Sorry public collection.");
  return path;
}

/** Docs use both /v1 and /api/v1. Only page=N on this same collection is accepted. */
export function nextPublicPage(value: unknown, path: string, current: number, origin?: string): string | null {
  if (value == null) return null;
  if (typeof value !== "string" || !value || !origin && !value.startsWith("/")) throw new SorryReadError("invalid", "Sorry pagination has an invalid next page.");
  const base = origin ?? "https://saved-sorry.invalid";
  const next = new URL(value, base);
  if (next.origin !== new URL(base).origin || next.username || next.password || next.hash || next.pathname !== path && next.pathname !== path.replace("/api/v1/", "/v1/")) throw new SorryReadError("invalid", "Sorry pagination leaves its collection or origin.");
  const params = [...next.searchParams];
  if (params.length !== 1 || params[0][0] !== "page" || params[0][1] !== String(current + 1)) throw new SorryReadError("invalid", "Sorry pagination is incomplete, cyclic or filtered.");
  return `${path}?page=${current + 1}`;
}

/** A value-free accounting of every supplied JSON leaf (including empty
 * containers). Paths are RFC 6901 pointers within the named response file. */
export type SorryFieldOutcome = "mapped" | "changed" | "raw-only" | "deleted" | "refused";
export interface SorryField {
  file: string;
  path: string;
  kind: string;
  sourceId: string;
  outcome: SorryFieldOutcome;
  reason: string;
  action: string;
  target?: string;
}
