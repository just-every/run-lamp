import http from "node:http";
import https from "node:https";

import { r2ObjectPages, r2ObjectPath } from "@runeditrun/rer/internal/modules/deploy-kit/r2-objects.mjs";
import { managedApiBase } from "./checkout-wrangler.mjs";

const d1Operation = "POST /d1/database/{database_id}/query";
const r2ListOperation = "GET /r2/buckets/{bucket}/objects";
const r2ReadOperation = `${r2ListOperation}/{key}`;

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

  async function request(path, operation, { body, missingObject = false } = {}) {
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
      if (response.statusCode !== 200) {
        response.resume();
      } else {
        const chunks = [];
        for await (const chunk of response) chunks.push(chunk);
        bytes = Buffer.concat(chunks);
      }
    } catch {
      throw new Error(`Managed archive ${operation} could not complete the request.`);
    }
    if (missingObject && response.statusCode === 404) return null;
    if (response.statusCode !== 200) throw new Error(`Managed archive ${operation} failed (HTTP ${response.statusCode}).`);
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
        const api = { envelope: path => envelope(path, r2ListOperation) };
        for await (const page of r2ObjectPages(api, bucket)) {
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
        const response = await request(r2ObjectPath(bucket, key), r2ReadOperation, { missingObject: true });
        if (!response) return null;
        const object = listed.get(key);
        const etag = response.headers.etag?.replace(/^"|"$/g, "");
        if (object.etag && etag && object.etag !== etag) {
          throw new Error("An R2 object changed between listing and download. Retry the archive in a new empty directory.");
        }
        // GET headers describe the private proxy response. Only the listing
        // describes the object's stored HTTP and custom metadata.
        return { arrayBuffer: () => response.bytes, httpMetadata: object.http_metadata ?? {}, customMetadata: object.custom_metadata ?? {} };
      },
    },
  };
}
