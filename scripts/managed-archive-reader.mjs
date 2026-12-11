import http from "node:http";
import https from "node:https";

import { r2ObjectPages, r2ObjectPath } from "@runeditrun/rer/internal/modules/deploy-kit/r2-objects.mjs";
import { managedApiBase } from "./checkout-wrangler.mjs";
import { authorityUnavailable, managedObjectFailure } from "./managed-archive-failure.mjs";

const d1Operation = "POST /d1/database/{database_id}/query";
const r2ListOperation = "GET /r2/buckets/{bucket}/objects";
const r2ReadOperation = `${r2ListOperation}/{key}`;
const r2ReadAttempts = 3;
const strongEtag = /^"[\x21\x23-\x7e]{1,128}"$/;

class ManagedArchiveRequestError extends Error {
  constructor(operation, status, { diagnostics, retry } = {}) {
    super(status === undefined
      ? `Managed archive ${operation} could not complete the request.`
      : `Managed archive ${operation} failed (HTTP ${status}).`);
    this.reason = diagnostics?.code === authorityUnavailable
      ? `Managed hosting authority unavailable (HTTP ${status})`
      : status === undefined ? "request incomplete" : `HTTP ${status}`;
    this.diagnostics = diagnostics;
    this.retry = retry;
  }
}

export function openManagedArchiveReader({ accountId, record }) {
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const origin = managedApiBase(process.env);
  if (!origin) throw new Error("Managed archive export requires RER_MANAGED_CLOUDFLARE_ORIGIN for the deployment's scoped lease.");
  const base = new URL(origin);
  if (base.username || base.password || (base.protocol !== "https:" && !(base.protocol === "http:" && base.hostname === "127.0.0.1"))) {
    throw new Error("Managed archive export requires a secure Business origin.");
  }
  const { databaseId, bucket } = record.resources ?? {};
  if (!/^[a-f0-9]{32}$/i.test(accountId) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(databaseId ?? "")
    || !/^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(bucket ?? "")) {
    throw new Error("Managed archive export requires a valid account ID, D1 database ID, and R2 bucket in the deployment inputs and record.");
  }
  const accountPath = `${base.pathname}/accounts/${accountId}`;
  const client = base.protocol === "https:" ? https : http;
  // The export inspects table schemas concurrently. Reuse a bounded pool so
  // a large schema cannot open hundreds of connections to the scoped proxy.
  const agent = new client.Agent({ keepAlive: true, maxSockets: 8 });

  async function request(path, operation, { body } = {}) {
    const payload = body && JSON.stringify(body);
    const method = body ? "POST" : "GET";
    const headers = { Authorization: `Bearer ${token}`, "Accept-Encoding": "identity" };
    if (payload) Object.assign(headers, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) });
    let response, bytes;
    try {
      // Preserve opaque R2 paths and stored bytes. Fetch normalizes dot segments
      // and may decompress a body carrying the object's Content-Encoding.
      response = await new Promise((resolve, reject) => {
        const outgoing = client.request(base, { agent, path: accountPath + path, method, headers, signal: AbortSignal.timeout(120_000) }, resolve);
        outgoing.on("error", reject);
        outgoing.end(payload);
      });
      if (response.statusCode === 200) {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        bytes = Buffer.concat(chunks);
      }
    } catch {
      throw new ManagedArchiveRequestError(operation);
    }
    if (response.statusCode !== 200) {
      const failure = operation === r2ReadOperation ? await managedObjectFailure(response) : undefined;
      if (!failure) response.destroy();
      throw new ManagedArchiveRequestError(operation, response.statusCode, failure);
    }
    return { bytes, headers: response.headers };
  }

  async function envelope(path, operation, body) {
    const { bytes } = await request(path, operation, { body });
    let reply;
    try { reply = JSON.parse(bytes); } catch { /* Keep provider output out of diagnostics. */ }
    if (reply?.success !== true || !Array.isArray(reply.result) || reply.errors?.length) {
      throw new Error(`Managed archive ${operation} returned an invalid or unsuccessful response.`);
    }
    return reply;
  }

  async function query(body, count) {
    const { result } = await envelope(`/d1/database/${databaseId}/query`, d1Operation, body);
    if (result.length !== count || result.some(row => row?.success !== true || !Array.isArray(row.results))) {
      throw new Error(`Managed archive ${d1Operation} did not return all query results.`);
    }
    return result;
  }

  function statement(sql, params = []) {
    const body = { sql, ...(params.length ? { params } : {}) };
    return {
      body,
      bind: (...values) => statement(sql, values.map(String)),
      async all() { return (await query(body, 1))[0]; },
      async first() { return (await query(body, 1))[0].results[0] ?? null; },
    };
  }

  const listApi = { envelope: path => envelope(path, r2ListOperation) };

  async function refreshObject(key) {
    // Managed exposes cursor paging on this route. Stop as soon as the exact
    // key is found and keep the starting entries for all other objects.
    for await (const page of r2ObjectPages(listApi, bucket)) {
      const object = page.find(row => row.key === key);
      if (object) return object;
    }
  }

  let listed;
  return {
    dispose: () => agent.destroy(),
    DB: {
      prepare: statement,
      batch: statements => query({ batch: statements.map(({ body }) => body) }, statements.length),
    },
    SNAPSHOTS: {
      async list() {
        listed = new Map();
        for await (const page of r2ObjectPages(listApi, bucket)) {
          for (const object of page) {
            // The Managed route requires nonempty segments. A URL parser resolves
            // dot segments, and the route rejects encoded backslashes.
            if (object.key.includes("\\") || object.key.split("/").some(part => !part || part === "." || part === "..")) {
              throw new Error("Managed archive cannot address a listed R2 object key containing a backslash, an empty path segment, or a standalone '.' or '..'.");
            }
            listed.set(object.key, object);
          }
        }
        return { objects: [...listed.values()], truncated: false };
      },
      async get(key) {
        const path = r2ObjectPath(bucket, key);
        const label = `Managed R2 object ${JSON.stringify(key)}`;
        let object = listed.get(key);
        for (let attempt = 1; ; attempt++) {
          let response, reason, diagnostics;
          let retry = false;
          try {
            response = await request(path, r2ReadOperation);
          } catch (error) {
            reason = error.reason;
            diagnostics = error.diagnostics;
            retry = error.retry;
          }
          if (response) {
            const etag = response.headers.etag;
            const listedEtag = `"${object.etag ?? ""}"`;
            if (!strongEtag.test(etag ?? "") || typeof object.etag !== "string" || !strongEtag.test(listedEtag)) {
              reason = "missing or invalid ETag";
            } else if (etag !== listedEtag) {
              reason = "ETag mismatch";
              retry = true;
            } else if (response.bytes.length !== object.size) {
              reason = "size mismatch";
            } else {
              // The listing describes the object's stored HTTP and custom metadata.
              return { arrayBuffer: () => response.bytes, httpMetadata: object.http_metadata ?? {}, customMetadata: object.custom_metadata ?? {} };
            }
          }
          console.error(`Managed R2 GET failed ${JSON.stringify({ key, attempt, reason, ...diagnostics })}`);
          if (!retry) throw new Error(`${label}: ${reason} on GET attempt ${attempt}.`);
          if (attempt === r2ReadAttempts) throw new Error(`${label}: ${reason} after ${attempt} GET attempts.`);
          try {
            object = await refreshObject(key);
          } catch (error) {
            const detail = error instanceof ManagedArchiveRequestError ? ` (${error.reason})` : "";
            throw new Error(`${label}: ${reason} on GET attempt ${attempt}, then fresh listing failed${detail}.`);
          }
          if (!object) throw new Error(`${label}: ${reason} on GET attempt ${attempt}, then absent from a fresh listing.`);
        }
      },
    },
  };
}
