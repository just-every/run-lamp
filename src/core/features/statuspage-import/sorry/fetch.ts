import type { SavedFile } from "../source.ts";
import { SorryReadError } from "./errors.ts";
import { assertSorrySafe, parseSorryJson, retainedSorry } from "./json.ts";
import { managementPageSchema, nextPublicPage, object, publicPageSchema, publicUrl, recordId, sorryId, sorryLimits, noticeTemplateSchema, updateTemplateSchema, templatePagination } from "./schema.ts";
import { reflectedCredentialMatcher } from "../../../../../modules/import-kit/src/provenance/credentials.ts";
import { safeValue } from "../../../../../modules/import-kit/src/readers/records.ts";

/** Optional bounds on one keyless capture; Move in sets none. */
interface ReadBounds {
  /** Aborts the whole read, not one request. */
  signal?: AbortSignal;
  /** Stops reading once the responses exceed this many bytes (never above Sorry's own 8 MiB). */
  maxBytes?: number;
  /** Least time between two reads; answers already on disk need none. */
  paceMs?: number;
}

function reader(fetcher: typeof fetch, apiKey?: string, bounds: ReadBounds = {}) {
  const files: SavedFile[] = [];
  const budget = Math.min(sorryLimits.maxBytes, bounds.maxBytes ?? sorryLimits.maxBytes);
  let bytes = 0, records = 0, previousRequest = 0;
  /** A read cut short: the overall abort, or one request's own 20 s. */
  const timedOut = (cause: unknown) => bounds.signal?.aborted === true || cause instanceof DOMException && (cause.name === "TimeoutError" || cause.name === "AbortError");
  async function get(url: URL, name: string) {
    if (files.length >= sorryLimits.files) throw new SorryReadError("too_large", "Sorry exceeds 200 response files; nothing was truncated.");
    const wait = Math.max(0, previousRequest + (bounds.paceMs ?? 125) - Date.now());
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    previousRequest = Date.now();
    const unreadable = (cause?: unknown) => new SorryReadError(timedOut(cause) ? "timeout" : "unreachable", "Sorry could not be read; check connectivity and page access.");
    if (bounds.signal?.aborted) throw unreadable();
    const signal = bounds.signal ? AbortSignal.any([AbortSignal.timeout(20_000), bounds.signal]) : AbortSignal.timeout(20_000);
    let response: Response;
    try { response = await fetcher(url, { method: "GET", redirect: "manual", headers: { Accept: "application/json", ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) }, signal }); }
    catch (cause) { throw unreadable(cause); }
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* Preserve the refusal. */ }
      if (response.status >= 300 && response.status < 400) throw new SorryReadError("invalid", "Sorry redirected its read; no credential was forwarded.");
      if (response.status === 401 || response.status === 403) throw new SorryReadError("restricted", "Sorry refused page access or authentication.");
      // The page's own outage or throttle is retryable; any other answer (a 404 among them) is not Sorry's API.
      throw new SorryReadError(response.status >= 500 || response.status === 429 ? "unreachable" : "invalid", `Sorry answered HTTP ${response.status}; no import was created.`);
    }
    const stream = response.body?.getReader();
    if (!stream) throw new SorryReadError("invalid", "Sorry returned an empty response body.");
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const incomplete = "Sorry returned invalid, incomplete or oversized response bytes.";
    let text = "";
    try {
      for (;;) {
        let chunk: ReadableStreamReadResult<Uint8Array>;
        try { chunk = await stream.read(); }
        catch (cause) { throw new SorryReadError(timedOut(cause) ? "timeout" : "unreachable", incomplete); }
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > budget) throw new SorryReadError("too_large", incomplete);
        try { text += decoder.decode(chunk.value, { stream: true }); } catch { throw new SorryReadError("invalid", incomplete); }
      }
      try { text += decoder.decode(); } catch { throw new SorryReadError("invalid", incomplete); }
    } catch (cause) { try { await stream.cancel(); } catch { /* Preserve the read failure. */ } throw cause; }
    finally { stream.releaseLock(); }
    let value: ReturnType<typeof object>;
    try {
      if (apiKey && reflectedCredentialMatcher([apiKey])(text)) throw new SorryReadError("invalid", "Reflected credential.");
      value = object(parseSorryJson(text)); assertSorrySafe(value, apiKey, /^sorry-subscribers(?:-[1-9][0-9]*)?\.json$/u.test(name));
      safeValue(retainedSorry(value), apiKey ? [apiKey] : []);
    } catch { throw new SorryReadError("invalid", "Sorry returned invalid JSON, credential material or an access capability; nothing was retained."); }
    function count(row: unknown) {
      if (++records > sorryLimits.maxRecords || new TextEncoder().encode(JSON.stringify(row)).length > sorryLimits.maxRecordBytes) throw new SorryReadError("too_large", "Sorry source count or record size exceeds its limit; nothing was truncated.");
    }
    for (const key of ["components", "notices", "response"]) if (Array.isArray(value[key])) value[key].forEach((row: unknown) => { count(row); const updates = object(row).updates; if (Array.isArray(updates)) updates.forEach(count); });
    for (const key of ["page", "notice", "response"]) if (value[key] && !Array.isArray(value[key])) { count(value[key]); const updates = object(value[key]).updates; if (Array.isArray(updates)) updates.forEach(count); }
    files.push({ name, text });
    return value;
  }
  return { files, get };
}

/** Fixed management origin and page subtree; GET only, manual redirects,
 * ephemeral bearer credentials, complete original response bytes. */
export async function fetchSorryResponses(input: { pageId: string; apiKey: string; fetcher?: typeof fetch }): Promise<SavedFile[]> {
  if (!sorryId.safeParse(input.pageId).success) throw new SorryReadError("invalid", "Enter the Sorry page ID.");
  if (!/^[A-Za-z0-9._-]{16,512}$/u.test(input.apiKey)) throw new SorryReadError("invalid", "Enter a valid Sorry API key.");
  return collectSorryPage(reader(input.fetcher ?? fetch, input.apiKey), input.pageId, sorryLimits.subscribersPerPage);
}

/** Answers somebody else read, by URL. Same order, paging and content checks as
 * a direct read; there is no key here to hold or to compare with. */
export async function checkSorryResponses(input: { pageId: string; subscribersPerPage: number; answer: typeof fetch }): Promise<SavedFile[]> {
  return collectSorryPage(reader(input.answer, undefined, { paceMs: 0 }), input.pageId, input.subscribersPerPage);
}

async function collectSorryPage(transport: ReturnType<typeof reader>, pageId: string, subscribersPerPage: number): Promise<SavedFile[]> {
  const base = `https://api.sorryapp.com/v1/pages/${pageId}`;
  const page = await transport.get(new URL(base), "sorry-page.json");
  if (managementPageSchema.parse(page.response).id !== pageId) throw new SorryReadError("invalid", "Sorry answered for another page ID.");
  async function collection(resource: string, perPage?: number) {
    const all: ReturnType<typeof object>[] = [];
    let total: number | undefined;
    for (let number = 1; number <= sorryLimits.pages; number++) {
      const url = new URL(`${base}/${resource}`);
      if (resource === "notices") url.searchParams.set("include", "components,updates");
      if (resource === "subscribers") { url.searchParams.set("include", "components"); url.searchParams.set("per_page", String(perPage)); }
      if (perPage || number > 1) url.searchParams.set("page", String(number));
      const value = await transport.get(url, `sorry-${resource}${number === 1 ? "" : `-${number}`}.json`);
      if (!Array.isArray(value.response)) throw new SorryReadError("invalid", "Sorry returned an undocumented management list.");
      all.push(...value.response.map(object));
      let next = false;
      if (value.pagination != null) {
        const pagination = object(value.pagination);
        if (pagination.current !== number || !Number.isSafeInteger(pagination.pages) || Number(pagination.pages) < number || !Number.isSafeInteger(pagination.per_page) || Number(pagination.per_page) < value.response.length || !Number.isSafeInteger(pagination.count)) throw new SorryReadError("invalid", "Sorry authenticated pagination is inconsistent.");
        if (total !== undefined && total !== pagination.count) throw new SorryReadError("invalid", "Sorry changed during pagination; capture again.");
        total = Number(pagination.count); next = number < Number(pagination.pages);
        if (pagination.next !== (next ? number + 1 : null) || next && !value.response.length || !next && total !== all.length) throw new SorryReadError("invalid", "Sorry authenticated pagination is incomplete.");
      } else {
        // Without a total only a full documented page proves that more may follow.
        if (perPage && perPage < sorryLimits.subscribersPerPage) throw new SorryReadError("invalid", `Sorry gives no subscriber total here, so smaller pages cannot be proved complete; read ${sorryLimits.subscribersPerPage} per page.`);
        if (value.count !== value.response.length || perPage && value.response.length > perPage) throw new SorryReadError("invalid", "Sorry management count or page size is inconsistent.");
        next = Boolean(perPage && value.response.length === perPage);
      }
      if (!next) return all;
    }
    throw new SorryReadError("too_large", "Sorry authenticated collection exceeds 50 pages; nothing was truncated.");
  }
  const components = await collection("components");
  const notices = await collection("notices");
  await collection("subscribers", subscribersPerPage);
  for (const resource of ["notice_templates", "update_templates"] as const) {
    const stem = resource.replaceAll("_", "-");
    let before = 0, pagination: ReturnType<typeof templatePagination> | undefined;
    const seenTemplates = new Set<string>();
    for (let number = 1; number <= sorryLimits.pages; number++) {
      const url = new URL(`${base}/${resource}`);
      url.searchParams.set("page", String(number));
      url.searchParams.set("per_page", "25");
      const value = await transport.get(url, `sorry-${stem}${number === 1 ? "" : `-${number}`}.json`);
      pagination = templatePagination(value, number, before, pagination);
      for (const raw of value.response as unknown[]) {
        const row = (resource === "notice_templates" ? noticeTemplateSchema : updateTemplateSchema).parse(raw);
        if (seenTemplates.has(row.id)) throw new SorryReadError("invalid", "Sorry repeats a template across collection pages.");
        if (row.page_id !== undefined && row.page_id !== pageId) throw new SorryReadError("invalid", "A Sorry template belongs to another page.");
        if (row.component_id != null && !components.some(component => component.id === row.component_id)) throw new SorryReadError("invalid", `Sorry template ${row.name} has a collection-page scope outside the selected page; no scope was broadened.`);
        seenTemplates.add(row.id);
      }
      before += (value.response as unknown[]).length;
      if (!pagination.next) break;
      if (number === sorryLimits.pages) throw new SorryReadError("too_large", "Sorry template collection exceeds 50 pages; nothing was truncated.");
    }
  }
  const seen = new Set<string>();
  for (const notice of notices) {
    const id = recordId.parse(notice.id);
    if (seen.has(id)) throw new SorryReadError("invalid", "Sorry repeats a notice across collection pages.");
    seen.add(id);
    const detail = await transport.get(new URL(`${base}/notices/${id}?include=components,updates`), `sorry-notice-${id}.json`);
    const row = object(detail.response);
    if (row.id !== id || !Array.isArray(row.components) || !Array.isArray(row.updates)) throw new SorryReadError("invalid", "Sorry notice detail must include its affected components and full updates.");
  }
  return transport.files;
}

/** No key is accepted. API paths are fixed under the selected HTTPS public
 * origin; provider links cannot choose a host, filter or alternate endpoint. */
export async function fetchSorryPublicResponses(input: { publicUrl: string; fetcher?: typeof fetch } & ReadBounds): Promise<SavedFile[]> {
  const selected = publicUrl(input.publicUrl);
  const transport = reader(input.fetcher ?? fetch, undefined, input);
  const page = await transport.get(new URL("/api/v1/status", selected.origin), "sorry-status.json");
  publicPageSchema.parse(page.page);
  async function collection(resource: "components" | "notices") {
    const rows: ReturnType<typeof object>[] = [];
    const path = `/api/v1/${resource}`;
    let next: string | null = path, total: number | undefined;
    for (let number = 1; number <= sorryLimits.pages && next; number++) {
      const value = await transport.get(new URL(next, selected.origin), `sorry-${resource}${number === 1 ? "" : `-${number}`}.json`);
      const list = value[resource], meta = object(value.meta);
      if (!Array.isArray(list) || list.length > 25 || meta.count !== list.length || !Number.isSafeInteger(meta.total_count)) throw new SorryReadError("invalid", "Sorry public list has undocumented pagination or counts.");
      rows.push(...list.map(object));
      if (total !== undefined && total !== meta.total_count) throw new SorryReadError("invalid", "Sorry public collection changed during capture.");
      total = Number(meta.total_count);
      next = nextPublicPage(meta.next_page, path, number, selected.origin);
      if (total < rows.length || Boolean(next) !== (rows.length < total) || next && !list.length) throw new SorryReadError("invalid", "Sorry public pagination is incomplete or cyclic.");
      if (!next) return rows;
    }
    throw new SorryReadError("too_large", "Sorry public collection exceeds 50 pages; nothing was truncated.");
  }
  await collection("components");
  const notices = await collection("notices");
  const seen = new Set<string>();
  for (const notice of notices) {
    const id = recordId.parse(notice.id);
    if (seen.has(id)) throw new SorryReadError("invalid", "Sorry repeats a notice across public pages.");
    seen.add(id);
  }
  for (const notice of notices) {
    const id = recordId.parse(notice.id);
    const detail = await transport.get(new URL(`/api/v1/notices/${id}`, selected.origin), `sorry-notice-${id}.json`);
    const row = object(detail.notice);
    if (row.id !== id || !Array.isArray(row.components) || !Array.isArray(row.updates)) throw new SorryReadError("invalid", "Sorry public notice detail must include full components and updates.");
  }
  return transport.files;
}
