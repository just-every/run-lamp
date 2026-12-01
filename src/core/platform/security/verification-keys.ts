/** Key material that verifies an anonymous caller (the linked Auth provider's JWK set for backchannel logout
 * and the first-owner claim; an SNS signing certificate for SES events) is fetched before the caller is
 * authenticated. Keep the verified material per address, in this isolate and in the edge cache, and coalesce
 * concurrent loads, so repeated anonymous requests reuse one retrieval instead of each causing another. */
type Material = { body: string; contentType: string };
type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

const KEY_SET_TTL_MS = 60_000;
const CERTIFICATE_TTL_MS = 60 * 60_000;
const MAX_BYTES = 65_536;
const MAX_HELD = 32;
/** Certificate addresses vary per message; a miss costs an outbound fetch, so each isolate allows a few per minute. */
const COLD_CERTIFICATES_PER_MINUTE = 20;

const held = new Map<string, { expires: number; material: Material }>();
const loading = new Map<string, Promise<Material | null>>();
const cold = { windowStart: 0, count: 0 };
const defaultFetch: Fetcher = (input, init) => fetch(input, init);

async function edge() {
  return typeof caches === "undefined" ? null : caches.open("lamp-verification-keys").catch(() => null);
}

async function readHeld(url: string): Promise<Material | null> {
  const local = held.get(url);
  if (local && local.expires > Date.now()) return local.material;
  held.delete(url);
  const cached = await (await edge())?.match(url).catch(() => undefined);
  if (!cached) return null;
  const material = { body: await cached.text(), contentType: cached.headers.get("Content-Type") ?? "application/octet-stream" };
  remember(url, material, Number(cached.headers.get("X-Lamp-Held-Until")) - Date.now());
  return material;
}

function remember(url: string, material: Material, ttlMs: number) {
  if (!(ttlMs > 0)) return;
  if (held.size >= MAX_HELD) held.delete(held.keys().next().value!);
  held.set(url, { expires: Date.now() + ttlMs, material });
}

async function hold(url: string, material: Material, ttlMs: number) {
  remember(url, material, ttlMs);
  const headers = { "Content-Type": material.contentType, "Cache-Control": `max-age=${Math.ceil(ttlMs / 1000)}`, "X-Lamp-Held-Until": String(Date.now() + ttlMs) };
  await (await edge())?.put(url, new Response(material.body, { headers })).catch(() => undefined);
}

async function boundedText(response: Response) {
  const length = response.headers.get("Content-Length");
  if (length && Number(length) > MAX_BYTES) return null;
  const body = await response.text();
  return new TextEncoder().encode(body).length > MAX_BYTES ? null : body;
}

async function keySet(response: Response): Promise<Material | null> {
  const contentType = response.headers.get("Content-Type") ?? "";
  if (response.status !== 200 || response.redirected || !/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(contentType)) return null;
  const body = await boundedText(response);
  if (body === null) return null;
  try {
    const parsed = JSON.parse(body) as { keys?: unknown };
    return Array.isArray(parsed?.keys) ? { body, contentType } : null;
  } catch { return null; }
}

/** A fetch for the auth handlers. A plain GET that answers with a JWK set is kept for a minute and served
 * from there; every other request (token exchange, discovery, anything with credentials) passes through. */
export function keySetFetch(fetcher: Fetcher = defaultFetch) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    if (input instanceof Request || (init?.method ?? "GET").toUpperCase() !== "GET" || init?.body != null || new Headers(init?.headers).has("Authorization")) {
      return input instanceof Request ? fetch(input, init) : fetcher(String(input), init);
    }
    const url = String(input);
    const ready = await readHeld(url);
    if (ready) return new Response(ready.body, { status: 200, headers: { "Content-Type": ready.contentType } });
    const pending = loading.get(url);
    if (pending) {
      const shared = await pending;
      if (shared) return new Response(shared.body, { status: 200, headers: { "Content-Type": shared.contentType } });
      return fetcher(url, init);
    }
    let settle!: (material: Material | null) => void;
    loading.set(url, new Promise(resolve => { settle = resolve; }));
    try {
      const response = await fetcher(url, init);
      const material = await keySet(response.clone()).catch(() => null);
      if (material) await hold(url, material, KEY_SET_TTL_MS);
      settle(material);
      return response;
    } catch (cause) {
      settle(null);
      throw cause;
    } finally {
      loading.delete(url);
    }
  };
}

/** The PEM at an already-constrained SNS certificate address: what is held, or one bounded fetch.
 * `held` says whether it came from what was kept, so the caller keeps only a freshly fetched one. */
export async function signingCertificate(url: string, fetcher: Fetcher = defaultFetch): Promise<{ pem: string; held: boolean } | null> {
  const ready = await readHeld(url);
  if (ready) return { pem: ready.body, held: true };
  const pending = loading.get(url);
  if (pending) { const shared = await pending; return shared ? { pem: shared.body, held: true } : null; }
  const now = Date.now();
  if (now - cold.windowStart >= 60_000) { cold.windowStart = now; cold.count = 0; }
  if (cold.count >= COLD_CERTIFICATES_PER_MINUTE) return null;
  cold.count += 1;
  const load = (async () => {
    const response = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    const body = await boundedText(response);
    return body === null ? null : { body, contentType: "application/x-pem-file" };
  })().catch(() => null);
  loading.set(url, load);
  try {
    const material = await load;
    return material ? { pem: material.body, held: false } : null;
  } finally {
    loading.delete(url);
  }
}

/** Keep a certificate once it parsed as a currently valid certificate from the constrained AWS address. Its
 * authority is that HTTPS address, not any one message, so forged envelopes reuse it instead of refetching. */
export async function keepSigningCertificate(url: string, pem: string) {
  await hold(url, { body: pem, contentType: "application/x-pem-file" }, CERTIFICATE_TTL_MS);
}
